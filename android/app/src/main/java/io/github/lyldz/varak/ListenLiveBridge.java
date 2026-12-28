package io.github.lyldz.varak;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.NoiseSuppressor;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;
import android.util.Base64;

import androidx.core.content.ContextCompat;
import androidx.webkit.JavaScriptReplyProxy;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Varak Dinle Canlı Mod (Gemini Live API) native ses + RFC 6455 WebSocket köprüsü.
 * - API anahtarları doğrudan AndroidKeyStore'dan okunur; WebView'e/loglara asla çıkmaz.
 * - Tüm ağ I/O arka plan thread'lerindedir; Main Thread'de asla soket işlemi yapılmaz.
 * - Tüm giriş noktaları ve thread'ler geniş try/catch(Throwable) ile sarılıdır; hiçbir hata uygulamayı çökertmez.
 * - AudioRecord(VOICE_COMMUNICATION) + donanım AEC/NS + AudioTrack(24 kHz) + <50 ms barge-in.
 */
final class ListenLiveBridge {
    interface PermissionRequest { void launch(); }
    interface KeyProvider { String[] getKeys(); }

    private static final String LIVE_WS_ENDPOINT =
        "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
    private static final String[] LIVE_MODEL_FALLBACKS = new String[] {
        "models/gemini-live-1",
        "models/gemini-3.1-flash-live-preview",
        "models/gemini-2.5-flash-native-audio-preview-12-2025"
    };
    private static final int MAX_MESSAGE_LEN = 128 * 1024;
    private static final int IN_SAMPLE_RATE = 16000;
    private static final int OUT_SAMPLE_RATE = 24000;
    private static final int IN_FRAME_SAMPLES = 320; // 20 ms
    private static final int SEND_CHUNK_FRAMES = 5;  // 100 ms = 3200 B PCM
    private static final long RMS_EMIT_INTERVAL_MS = 90L;
    private static final long SETUP_TIMEOUT_MS = 12000L;
    private static final long DEFAULT_SILENCE_SLEEP_MS = 40000L;
    private static final long RATE_LIMIT_COOLDOWN_MS = 60000L;
    private static final long QUOTA_COOLDOWN_MS = 600000L;
    private static final double SPEECH_RMS_THRESHOLD = 0.022;
    private static final int PLAY_QUEUE_CAPACITY = 256;

    private final Context context;
    private final PermissionRequest permission;
    private final KeyProvider keyProvider;
    private final Runnable beforeLive;
    private final AudioManager audioManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object audioTrackLock = new Object();

    private JavaScriptReplyProxy reply;
    private int session = 0;
    private boolean awaitingPermission = false;

    // Bağlantı yapılandırması ve failover durumu
    private JSONObject activeSetup;
    private String pendingRecap = "";
    private String pendingInitialText = "";
    private boolean autoFallback = true;
    private long silenceSleepMs = DEFAULT_SILENCE_SLEEP_MS;
    private int activeKeySlot = 1;
    private String lastKeyPairSig = "";
    private long slot1CooldownUntil = 0L;
    private boolean retriedWithoutThinking = false;
    private boolean retriedWithoutLanguage = false;
    private boolean retriedResume = false;
    private int modelFallbackIndex = 0;
    private volatile String activeModel = "";
    private volatile String connectStage = "dns";
    private volatile String resumptionHandle = "";
    private volatile boolean goAwayPending = false;
    private volatile boolean setupCompleted = false;
    private Runnable activeSetupTimeout;

    // Ağ ve ses bileşenleri
    private volatile LiteWebSocket webSocket;
    private volatile AudioRecord audioRecord;
    private volatile AcousticEchoCanceler echoCanceler;
    private volatile NoiseSuppressor noiseSuppressor;
    private volatile AudioTrack audioTrack;
    private volatile Thread captureThread;
    private volatile Thread playbackThread;
    private final ArrayBlockingQueue<byte[]> playQueue = new ArrayBlockingQueue<>(PLAY_QUEUE_CAPACITY);
    private final AtomicBoolean audioRunning = new AtomicBoolean(false);
    private final AtomicBoolean modelSpeaking = new AtomicBoolean(false);
    private final AtomicBoolean turnAudioStarted = new AtomicBoolean(false);
    private final AtomicLong lastActivityAt = new AtomicLong(0L);
    private final AtomicLong totalInputBytes = new AtomicLong(0L);
    private final AtomicLong totalOutputBytes = new AtomicLong(0L);
    private int turnSeq = 0;

    // Ses odağı ve yönlendirme durumu
    private boolean audioModeClaimed = false;
    private AudioFocusRequest focusRequest;
    private final AudioManager.OnAudioFocusChangeListener focusListener = change -> {
        try {
            if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                runOnMainSafe(() -> {
                    if (session != 0) shutdownSession("focus-lost", false);
                });
            }
        } catch (Throwable ignored) {}
    };
    private AudioDeviceCallback deviceCallback;

    private final Runnable silenceWatchdog = new Runnable() {
        @Override public void run() {
            try {
                if (session == 0 || !setupCompleted) return;
                long now = SystemClock.uptimeMillis();
                if (!modelSpeaking.get() && playQueue.isEmpty()
                        && (now - lastActivityAt.get()) >= silenceSleepMs) {
                    shutdownSession("silence", false);
                    return;
                }
                mainHandler.postDelayed(this, 1000L);
            } catch (Throwable t) {
                failUnexpected(session, "watchdog", t);
            }
        }
    };

    ListenLiveBridge(Context context, PermissionRequest permission, KeyProvider keyProvider, Runnable beforeLive) {
        this.context = context;
        this.permission = permission;
        this.keyProvider = keyProvider;
        this.beforeLive = beforeLive;
        AudioManager am = null;
        try { am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE); } catch (Throwable ignored) {}
        this.audioManager = am;
    }

    void receive(String raw, JavaScriptReplyProxy from) {
        if (raw == null || raw.length() > MAX_MESSAGE_LEN || from == null) return;
        try {
            JSONObject data = new JSONObject(raw);
            final int id = data.optInt("id", 0);
            if (id <= 0) return;
            String op = data.optString("op");
            if ("connect".equals(op)) {
                final JSONObject setup = data.optJSONObject("setup");
                final String recap = data.optString("recap", "");
                final String initialText = data.optString("initialText", "");
                final boolean fallback = data.optBoolean("autoFallback", true);
                long rawSleepMs = data.optLong("silenceSleepMs", DEFAULT_SILENCE_SLEEP_MS);
                final long sleepMs = (rawSleepMs < 10000L || rawSleepMs > 180000L) ? DEFAULT_SILENCE_SLEEP_MS : rawSleepMs;
                runOnMainSafe(() -> startConnect(id, setup, recap, initialText, fallback, sleepMs, from));
            } else if ("disconnect".equals(op)) {
                final String reason = safeToken(data.optString("reason", "user"), "user");
                runOnMainSafe(() -> {
                    if (id == session || session != 0) shutdownSession(reason, false);
                });
            } else if ("sendText".equals(op)) {
                final String text = data.optString("text", "").trim();
                runOnMainSafe(() -> {
                    if (id == session && !text.isEmpty()) sendClientText(text, true);
                });
            } else if ("interrupt".equals(op)) {
                runOnMainSafe(() -> {
                    if (id == session) handleLocalInterrupt();
                });
            }
        } catch (Throwable t) {
            try {
                postTo(from, new JSONObject()
                    .put("id", session)
                    .put("type", "error")
                    .put("code", "network")
                    .put("detail", "recv:" + LiteWebSocket.safeThrowableTag(t)));
            } catch (Throwable ignored) {}
        }
    }

    void onPermissionResult(boolean granted) {
        try {
            if (!awaitingPermission) return;
            awaitingPermission = false;
            if (session == 0) return;
            if (granted) beginLiveConnection(session);
            else failAndClose(session, "mic-denied", "perm:denied");
        } catch (Throwable t) {
            failUnexpected(session, "perm", t);
        }
    }

    /** Arka plana geçiş: izin penceresi hariç canlı oturumu ve mikrofonu anında kapatır. */
    void onPause() {
        try {
            if (!awaitingPermission && session != 0) {
                shutdownSession("background", false);
            }
        } catch (Throwable ignored) {
            try { releaseCommunicationAudio(); } catch (Throwable ignored2) {}
        }
    }

    /** Dışarıdan (ör. Ekonomik mikrofon başlarken) canlı oturumu sessizce sonlandırır. */
    void stopExternal() {
        try {
            if (session != 0) shutdownSession("preempted", false);
        } catch (Throwable ignored) {}
    }

    void release() {
        try {
            awaitingPermission = false;
            shutdownSession("release", true);
        } catch (Throwable ignored) {
            try { releaseCommunicationAudio(); } catch (Throwable ignored2) {}
        }
    }

    private void startConnect(
        int id,
        JSONObject setup,
        String recap,
        String initialText,
        boolean fallback,
        long sleepMs,
        JavaScriptReplyProxy from
    ) {
        try {
            cleanupRuntime(false);
            session = id;
            reply = from;
            activeSetup = setup;
            pendingRecap = recap != null ? recap : "";
            pendingInitialText = initialText != null ? initialText : "";
            autoFallback = fallback;
            silenceSleepMs = sleepMs;
            retriedWithoutThinking = false;
            retriedWithoutLanguage = false;
            retriedResume = false;
            modelFallbackIndex = resolveInitialModelIndex(setup);
            activeModel = "";
            connectStage = "dns";
            resumptionHandle = "";
            goAwayPending = false;
            setupCompleted = false;
            totalInputBytes.set(0L);
            totalOutputBytes.set(0L);
            turnSeq = 0;

            if (setup == null) {
                failAndClose(id, "no-config", "no_key");
                return;
            }
            if (hasRecordAudioPermission()) {
                beginLiveConnection(id);
                return;
            }
            if (awaitingPermission) return;
            awaitingPermission = true;
            connectStage = "perm";
            emitState(id, "connecting", "perm");
            try {
                permission.launch();
            } catch (Throwable t) {
                awaitingPermission = false;
                failAndClose(id, "mic-denied", "perm:" + LiteWebSocket.safeThrowableTag(t));
            }
        } catch (Throwable t) {
            failUnexpected(id, "start", t);
        }
    }

    private boolean hasRecordAudioPermission() {
        try {
            return ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        } catch (Throwable t) {
            return false;
        }
    }

    private void beginLiveConnection(int targetSession) {
        try {
            if (session != targetSession) return;
            if (beforeLive != null) {
                try { beforeLive.run(); } catch (Throwable ignored) {}
            }
            String[] keys = readKeyPair();
            String key1 = keys[0];
            String key2 = keys[1];
            String sig = Integer.toHexString(key1.hashCode()) + ":" + Integer.toHexString(key2.hashCode());
            if (!sig.equals(lastKeyPairSig)) {
                lastKeyPairSig = sig;
                slot1CooldownUntil = 0L;
            }
            boolean canFallback = autoFallback && !key2.isEmpty() && !key2.equals(key1);
            long now = System.currentTimeMillis();
            String chosenKey;
            if (!key1.isEmpty() && (!canFallback || now >= slot1CooldownUntil)) {
                activeKeySlot = 1;
                chosenKey = key1;
            } else if (!key2.isEmpty()) {
                activeKeySlot = 2;
                chosenKey = key2;
            } else {
                failAndClose(targetSession, "no-config", "no_key");
                return;
            }

            connectStage = "dns";
            emitState(targetSession, retriedResume ? "reconnecting" : "connecting", "dns");
            emitKeySlot(targetSession, activeKeySlot, activeKeySlot == 2 && !key1.isEmpty());
            openSocket(targetSession, chosenKey);
        } catch (Throwable t) {
            failUnexpected(targetSession, "begin", t);
        }
    }

    private void openSocket(int targetSession, String apiKey) {
        try {
            LiteWebSocket old = webSocket;
            webSocket = null;
            if (old != null) old.close(1000, "replace");

            URI wsUri;
            try {
                String encoded = URLEncoder.encode(apiKey, StandardCharsets.UTF_8.name());
                wsUri = URI.create(LIVE_WS_ENDPOINT + "?key=" + encoded);
            } catch (Throwable t) {
                failAndClose(targetSession, "no-config", "uri:" + LiteWebSocket.safeThrowableTag(t));
                return;
            }

            final LiteWebSocket[] holder = new LiteWebSocket[1];
            LiteWebSocket ws = new LiteWebSocket(wsUri, new LiteWebSocket.Listener() {
                @Override public void onStage(String stage) {
                    runOnMainSafe(() -> {
                        if (session != targetSession || webSocket != holder[0] || setupCompleted) return;
                        connectStage = safeToken(stage, "dns");
                        emitState(targetSession, retriedResume ? "reconnecting" : "connecting", connectStage);
                    });
                }

                @Override public void onOpen() {
                    runOnMainSafe(() -> {
                        if (session != targetSession || webSocket != holder[0]) return;
                        connectStage = "setup";
                        emitState(targetSession, retriedResume ? "reconnecting" : "connecting", "setup");
                        sendSetupPayload(targetSession);
                    });
                }

                @Override public void onMessage(String text) {
                    handleServerMessage(targetSession, holder[0], text);
                }

                @Override public void onClosed(int code, String reason) {
                    runOnMainSafe(() -> handleSocketEnded(targetSession, holder[0], code, reason, 0));
                }

                @Override public void onFailure(int httpStatus, String safeReason) {
                    runOnMainSafe(() -> handleSocketEnded(targetSession, holder[0], 1006, safeReason, httpStatus));
                }
            });
            holder[0] = ws;
            webSocket = ws;
            armSetupTimeout(targetSession, ws);
            ws.connect();
        } catch (Throwable t) {
            failUnexpected(targetSession, "socket", t);
        }
    }

    private void armSetupTimeout(int targetSession, LiteWebSocket targetWs) {
        cancelSetupTimeout();
        Runnable task = () -> {
            try {
                if (session != targetSession || webSocket != targetWs || setupCompleted) return;
                String stage = connectStage != null && !connectStage.isEmpty() ? connectStage : "setup";
                String detail = "setup".equals(stage) ? "setup_timeout" : (safeToken(stage, "setup") + "_timeout");
                failAndClose(targetSession, "network", detail);
            } catch (Throwable t) {
                failUnexpected(targetSession, "timeout", t);
            }
        };
        activeSetupTimeout = task;
        mainHandler.postDelayed(task, SETUP_TIMEOUT_MS);
    }

    private void cancelSetupTimeout() {
        Runnable task = activeSetupTimeout;
        activeSetupTimeout = null;
        if (task != null) {
            try { mainHandler.removeCallbacks(task); } catch (Throwable ignored) {}
        }
    }

    private int resolveInitialModelIndex(JSONObject setup) {
        String requested = setup != null ? setup.optString("model", "").trim() : "";
        for (int i = 0; i < LIVE_MODEL_FALLBACKS.length; i++) {
            if (LIVE_MODEL_FALLBACKS[i].equals(requested)) return i;
        }
        return 0;
    }

    private String currentModelPath() {
        int idx = Math.max(0, Math.min(modelFallbackIndex, LIVE_MODEL_FALLBACKS.length - 1));
        return LIVE_MODEL_FALLBACKS[idx];
    }

    private void sendSetupPayload(int targetSession) {
        try {
            LiteWebSocket ws = webSocket;
            if (ws == null || session != targetSession || activeSetup == null) return;
            JSONObject setupCopy = new JSONObject(activeSetup.toString());
            String modelPath = currentModelPath();
            setupCopy.put("model", modelPath);
            if (retriedWithoutThinking || modelPath.contains("gemini-2.5-")) {
                JSONObject gen = setupCopy.optJSONObject("generationConfig");
                if (gen != null) gen.remove("thinkingConfig");
            }
            if (retriedWithoutLanguage) {
                JSONObject gen = setupCopy.optJSONObject("generationConfig");
                JSONObject speech = gen != null ? gen.optJSONObject("speechConfig") : null;
                if (speech != null) speech.remove("languageCode");
            }
            if (!resumptionHandle.isEmpty()) {
                setupCopy.put("sessionResumption", new JSONObject().put("handle", resumptionHandle));
            }
            JSONObject envelope = new JSONObject().put("setup", setupCopy);
            if (!ws.sendText(envelope.toString())) {
                failAndClose(targetSession, "network", "setup_send");
            }
        } catch (Throwable t) {
            failUnexpected(targetSession, "setup", t);
        }
    }

    private void handleServerMessage(int targetSession, LiteWebSocket source, String raw) {
        if (session != targetSession || webSocket != source || raw == null) return;
        try {
            JSONObject msg = new JSONObject(raw);

            if (msg.has("setupComplete")) {
                runOnMainSafe(() -> onSetupComplete(targetSession, source));
                return;
            }

            JSONObject resumption = msg.optJSONObject("sessionResumptionUpdate");
            if (resumption != null) {
                String handle = resumption.optString("newHandle", "");
                boolean resumable = resumption.optBoolean("resumable", true);
                if (resumable && !handle.isEmpty()) {
                    resumptionHandle = handle;
                }
            }

            if (msg.has("goAway")) {
                goAwayPending = true;
                runOnMainSafe(() -> {
                    if (session == targetSession && !modelSpeaking.get() && !resumptionHandle.isEmpty()) {
                        performSeamlessReconnect(targetSession);
                    }
                });
            }

            JSONObject usage = msg.optJSONObject("usageMetadata");
            if (usage != null) {
                final int prompt = usage.optInt("promptTokenCount", 0);
                final int cached = usage.optInt("cachedContentTokenCount", 0);
                final int response = Math.max(
                    usage.optInt("responseTokenCount", 0),
                    usage.optInt("candidatesTokenCount", 0));
                final int audioIn = modalityTokenCount(usage.optJSONArray("promptTokensDetails"), "AUDIO");
                final int audioOut = modalityTokenCount(usage.optJSONArray("responseTokensDetails"), "AUDIO");
                if (prompt > 0 || response > 0) {
                    runOnMainSafe(() -> emitUsage(targetSession, prompt, cached, response, audioIn, audioOut));
                }
            }

            JSONObject sc = msg.optJSONObject("serverContent");
            if (sc == null) return;

            if (sc.optBoolean("interrupted", false)) {
                flushPlaybackImmediate();
                modelSpeaking.set(false);
                turnAudioStarted.set(false);
                touchActivity();
                runOnMainSafe(() -> {
                    if (session != targetSession) return;
                    emitSimple(targetSession, "interrupted");
                    emitState(targetSession, "listening", "interrupted");
                });
            }

            JSONObject inTr = sc.optJSONObject("inputTranscription");
            if (inTr != null) {
                String text = inTr.optString("text", "");
                boolean finished = inTr.optBoolean("finished", false);
                if (!text.isEmpty() || finished) {
                    touchActivity();
                    runOnMainSafe(() -> emitTranscript(targetSession, "user", text, finished));
                }
            }

            JSONObject outTr = sc.optJSONObject("outputTranscription");
            if (outTr != null) {
                String text = outTr.optString("text", "");
                boolean finished = outTr.optBoolean("finished", false);
                if (!text.isEmpty() || finished) {
                    touchActivity();
                    runOnMainSafe(() -> emitTranscript(targetSession, "model", text, finished));
                }
            }

            JSONObject modelTurn = sc.optJSONObject("modelTurn");
            if (modelTurn != null) {
                JSONArray parts = modelTurn.optJSONArray("parts");
                if (parts != null) {
                    for (int i = 0; i < parts.length(); i++) {
                        JSONObject part = parts.optJSONObject(i);
                        if (part == null) continue;
                        JSONObject inline = part.optJSONObject("inlineData");
                        if (inline != null) {
                            String mime = inline.optString("mimeType", "").toLowerCase(Locale.ROOT);
                            String b64 = inline.optString("data", "");
                            if (mime.startsWith("audio/") && !b64.isEmpty()) {
                                byte[] pcm = Base64.decode(b64, Base64.DEFAULT);
                                if (pcm.length > 0) {
                                    totalOutputBytes.addAndGet(pcm.length);
                                    touchActivity();
                                    enqueuePcmForPlayback(targetSession, pcm);
                                }
                            }
                        }
                    }
                }
            }

            if (sc.optBoolean("turnComplete", false)) {
                modelSpeaking.set(false);
                turnAudioStarted.set(false);
                touchActivity();
                final long inB = totalInputBytes.get();
                final long outB = totalOutputBytes.get();
                runOnMainSafe(() -> {
                    if (session != targetSession) return;
                    emitTurnComplete(targetSession, false, inB, outB);
                    if (goAwayPending && !resumptionHandle.isEmpty()) {
                        performSeamlessReconnect(targetSession);
                    } else {
                        emitState(targetSession, "listening", "");
                    }
                });
            }
        } catch (Throwable ignored) {
            // Hatalı sunucu çerçevesi oturumu veya uygulamayı çökertmez.
        }
    }

    private void onSetupComplete(int targetSession, LiteWebSocket source) {
        try {
            if (session != targetSession || webSocket != source) return;
            cancelSetupTimeout();
            setupCompleted = true;
            activeModel = currentModelPath();
            retriedResume = false;
            goAwayPending = false;
            touchActivity();

            if (!audioRunning.get()) {
                if (!hasRecordAudioPermission()) {
                    failAndClose(targetSession, "mic-denied", "audio:no-perm");
                    return;
                }
                String audioErr = startAudioPipeline(targetSession);
                if (audioErr != null) {
                    failAndClose(targetSession, "audio-unavailable", audioErr);
                    return;
                }
            }

            if (!pendingRecap.isEmpty()) {
                String recap = pendingRecap;
                pendingRecap = "";
                sendClientText(recap, false);
            }
            if (!pendingInitialText.isEmpty()) {
                String initial = pendingInitialText;
                pendingInitialText = "";
                sendClientText(initial, true);
            }

            emitState(targetSession, "listening", "");
            mainHandler.removeCallbacks(silenceWatchdog);
            mainHandler.postDelayed(silenceWatchdog, 1000L);
        } catch (Throwable t) {
            failUnexpected(targetSession, "ready", t);
        }
    }

    private void handleSocketEnded(int targetSession, LiteWebSocket source, int closeCode, String reason, int httpStatus) {
        try {
            if (session != targetSession || webSocket != source) return;
            cancelSetupTimeout();
            webSocket = null;

            String low = reason != null ? reason.toLowerCase(Locale.ROOT) : "";
            String errClass = classifyClose(httpStatus, closeCode, reason);
            boolean keyError = "quota".equals(errClass) || "auth".equals(errClass);

            // 1. thinkingConfig reddi güvenlik ağı (setup tamamlanmadan 1007/1008/400 gelirse ve auth değilse 1 kez dene).
            if (!setupCompleted && !keyError && !retriedWithoutThinking
                    && (closeCode == 1007 || closeCode == 1008 || httpStatus == 400)
                    && activeSetup != null && activeSetup.optJSONObject("generationConfig") != null
                    && activeSetup.optJSONObject("generationConfig").has("thinkingConfig")
                    && !currentModelPath().contains("gemini-2.5-")) {
                retriedWithoutThinking = true;
                String[] keys = readKeyPair();
                String key = activeKeySlot == 2 ? keys[1] : keys[0];
                if (!key.isEmpty()) {
                    emitState(targetSession, "connecting", "setup");
                    openSocket(targetSession, key);
                    return;
                }
            }

            // 1b. speechConfig.languageCode reddi güvenlik ağı (1007/1008/400 invalid argument): 1 kez dil kodu olmadan dene.
            if (shouldRetryWithoutLanguage(setupCompleted, keyError, retriedWithoutLanguage, closeCode, httpStatus)
                    && activeSetup != null && activeSetup.optJSONObject("generationConfig") != null
                    && activeSetup.optJSONObject("generationConfig").optJSONObject("speechConfig") != null
                    && !activeSetup.optJSONObject("generationConfig").optJSONObject("speechConfig").optString("languageCode", "").isEmpty()) {
                retriedWithoutLanguage = true;
                String[] keys = readKeyPair();
                String key = activeKeySlot == 2 ? keys[1] : keys[0];
                if (!key.isEmpty()) {
                    emitState(targetSession, "connecting", "setup");
                    openSocket(targetSession, key);
                    return;
                }
            }

            // 2. Model erişim/bulunamadı/desteklenmiyor (1007/1008/404) durumunda sıradaki resmi Live modeline geç.
            if (!setupCompleted && !keyError
                    && (closeCode == 1007 || closeCode == 1008 || httpStatus == 400 || httpStatus == 404)
                    && modelFallbackIndex + 1 < LIVE_MODEL_FALLBACKS.length) {
                modelFallbackIndex++;
                retriedWithoutThinking = false;
                String[] keys = readKeyPair();
                String key = activeKeySlot == 2 ? keys[1] : keys[0];
                if (!key.isEmpty()) {
                    emitState(targetSession, "connecting", "model_fallback");
                    openSocket(targetSession, key);
                    return;
                }
            }

            // 3. 1 -> 2 AI Studio anahtar failover (auth/quota/rate limit).
            if (keyError && activeKeySlot == 1) {
                String[] keys = readKeyPair();
                if (autoFallback && !keys[1].isEmpty() && !keys[1].equals(keys[0])) {
                    long cooldown = "quota".equals(errClass)
                        ? (low.contains("minute") || httpStatus == 429 ? RATE_LIMIT_COOLDOWN_MS : QUOTA_COOLDOWN_MS)
                        : RATE_LIMIT_COOLDOWN_MS;
                    slot1CooldownUntil = Math.max(slot1CooldownUntil, System.currentTimeMillis() + cooldown);
                    activeKeySlot = 2;
                    emitKeySlot(targetSession, 2, true);
                    emitState(targetSession, "connecting", "fallback");
                    openSocket(targetSession, keys[1]);
                    return;
                }
            }

            // 4. goAway veya aktif oturum kopmasında sessionResumption ile 1 kez kesintisiz yeniden bağlan.
            if (setupCompleted && !retriedResume && !resumptionHandle.isEmpty() && !keyError && closeCode != 1000) {
                performSeamlessReconnect(targetSession);
                return;
            }

            if (closeCode == 1000 || closeCode == 1001) {
                shutdownSession("closed", false);
            } else {
                String detail = buildSafeErrorDetail(httpStatus, closeCode, errClass, reason);
                failAndClose(targetSession, errClass.isEmpty() ? "network" : errClass, detail);
            }
        } catch (Throwable t) {
            failUnexpected(targetSession, "closed", t);
        }
    }

    private void performSeamlessReconnect(int targetSession) {
        try {
            if (session != targetSession) return;
            retriedResume = true;
            goAwayPending = false;
            setupCompleted = false;
            String[] keys = readKeyPair();
            String key = activeKeySlot == 2 ? keys[1] : keys[0];
            if (key.isEmpty()) {
                failAndClose(targetSession, "no-config", "resume:no-key");
                return;
            }
            emitState(targetSession, "reconnecting", "resuming");
            openSocket(targetSession, key);
        } catch (Throwable t) {
            failUnexpected(targetSession, "resume", t);
        }
    }

    private void sendClientText(String text, boolean turnComplete) {
        try {
            LiteWebSocket ws = webSocket;
            if (ws == null || !setupCompleted) return;
            JSONObject part = new JSONObject().put("text", text);
            JSONObject turn = new JSONObject()
                .put("role", "user")
                .put("parts", new JSONArray().put(part));
            JSONObject clientContent = new JSONObject()
                .put("turns", new JSONArray().put(turn))
                .put("turnComplete", turnComplete);
            JSONObject envelope = new JSONObject().put("clientContent", clientContent);
            touchActivity();
            ws.sendText(envelope.toString());
        } catch (Throwable ignored) {}
    }

    private void handleLocalInterrupt() {
        try {
            flushPlaybackImmediate();
            boolean wasSpeaking = modelSpeaking.getAndSet(false);
            turnAudioStarted.set(false);
            touchActivity();
            if (wasSpeaking) {
                emitSimple(session, "interrupted");
            }
            emitState(session, "listening", "manual-interrupt");
        } catch (Throwable t) {
            failUnexpected(session, "interrupt", t);
        }
    }

    /* ---------- Native Ses Hattı: AudioRecord(AEC/NS) + AudioTrack(24 kHz) ---------- */

    /** Başarılıysa null, başarısızsa güvenli kısa ASCII tanı döndürür. */
    private String startAudioPipeline(int targetSession) {
        if (!acquireCommunicationAudio()) return "audio:focus-denied";

        int minRecBuf;
        int minPlayBuf;
        try {
            minRecBuf = AudioRecord.getMinBufferSize(
                IN_SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            minPlayBuf = AudioTrack.getMinBufferSize(
                OUT_SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        } catch (Throwable t) {
            releaseCommunicationAudio();
            return "audio:" + LiteWebSocket.safeThrowableTag(t);
        }
        if (minRecBuf <= 0 || minPlayBuf <= 0) {
            releaseCommunicationAudio();
            return "audio:bad-bufsize";
        }

        int recBufSize = Math.max(minRecBuf * 2, IN_FRAME_SAMPLES * 2 * 10);
        AudioRecord rec = createAudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, recBufSize);
        if (rec == null) rec = createAudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, recBufSize);
        if (rec == null) rec = createAudioRecord(MediaRecorder.AudioSource.MIC, recBufSize);
        if (rec == null) {
            releaseCommunicationAudio();
            return "audio:record-init";
        }

        int sessionId = 0;
        try { sessionId = rec.getAudioSessionId(); } catch (Throwable ignored) {}
        AcousticEchoCanceler aec = null;
        NoiseSuppressor ns = null;
        if (sessionId != AudioManager.ERROR) {
            try {
                if (AcousticEchoCanceler.isAvailable()) {
                    aec = AcousticEchoCanceler.create(sessionId);
                    if (aec != null) aec.setEnabled(true);
                }
            } catch (Throwable ignored) { aec = null; }
            try {
                if (NoiseSuppressor.isAvailable()) {
                    ns = NoiseSuppressor.create(sessionId);
                    if (ns != null) ns.setEnabled(true);
                }
            } catch (Throwable ignored) { ns = null; }
        }

        AudioTrack track = createAudioTrack(Math.max(minPlayBuf * 2, OUT_SAMPLE_RATE * 2 / 5));
        if (track == null) {
            safeReleaseEffects(aec, ns);
            safeReleaseRecord(rec);
            releaseCommunicationAudio();
            return "audio:track-init";
        }

        try {
            rec.startRecording();
            if (rec.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                throw new IllegalStateException("record-not-started");
            }
            track.play();
        } catch (Throwable t) {
            safeReleaseTrack(track);
            safeReleaseEffects(aec, ns);
            safeReleaseRecord(rec);
            releaseCommunicationAudio();
            return "audio:" + LiteWebSocket.safeThrowableTag(t);
        }

        audioRecord = rec;
        echoCanceler = aec;
        noiseSuppressor = ns;
        synchronized (audioTrackLock) {
            audioTrack = track;
        }
        playQueue.clear();
        audioRunning.set(true);

        final AudioRecord activeRec = rec;
        final AudioTrack activeTrack = track;
        Thread cap = new Thread(() -> runCaptureLoop(targetSession, activeRec), "varak-live-cap");
        Thread play = new Thread(() -> runPlaybackLoop(activeTrack), "varak-live-play");
        captureThread = cap;
        playbackThread = play;
        cap.start();
        play.start();
        return null;
    }

    private void runCaptureLoop(int targetSession, AudioRecord rec) {
        try {
            try { Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO); } catch (Throwable ignored) {}
            short[] samples = new short[IN_FRAME_SAMPLES];
            byte[] chunkBuf = new byte[IN_FRAME_SAMPLES * 2 * SEND_CHUNK_FRAMES];
            int chunkPos = 0;
            long lastRmsEmit = 0L;

            while (audioRunning.get() && session == targetSession) {
                int read;
                try {
                    if (rec.getState() != AudioRecord.STATE_INITIALIZED
                            || rec.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                        break;
                    }
                    read = rec.read(samples, 0, IN_FRAME_SAMPLES);
                } catch (Throwable t) {
                    break;
                }
                if (read <= 0) {
                    if (read < 0) break;
                    continue;
                }

                double sumSq = 0.0;
                for (int i = 0; i < read; i++) {
                    short s = samples[i];
                    sumSq += (double) s * (double) s;
                    if (chunkPos + 1 < chunkBuf.length) {
                        chunkBuf[chunkPos++] = (byte) (s & 0xFF);
                        chunkBuf[chunkPos++] = (byte) ((s >> 8) & 0xFF);
                    }
                }
                double rms = Math.sqrt(sumSq / read) / 32768.0;
                if (rms >= SPEECH_RMS_THRESHOLD) {
                    touchActivity();
                }

                long now = SystemClock.uptimeMillis();
                if (now - lastRmsEmit >= RMS_EMIT_INTERVAL_MS) {
                    lastRmsEmit = now;
                    final float level = (float) Math.min(1.0, Math.sqrt(Math.min(1.0, rms * 14.0)));
                    runOnMainSafe(() -> emitRms(targetSession, level));
                }

                if (chunkPos >= chunkBuf.length) {
                    LiteWebSocket ws = webSocket;
                    if (ws != null && setupCompleted && !ws.isClosed()) {
                        sendPcmChunk(ws, chunkBuf, chunkPos);
                        totalInputBytes.addAndGet(chunkPos);
                    }
                    chunkPos = 0;
                }
            }
        } catch (Throwable t) {
            if (audioRunning.get() && session == targetSession) {
                runOnMainSafe(() -> failUnexpected(targetSession, "cap", t));
            }
        }
    }

    private void sendPcmChunk(LiteWebSocket ws, byte[] pcm, int len) {
        try {
            String b64 = Base64.encodeToString(pcm, 0, len, Base64.NO_WRAP);
            String payload = "{\"realtimeInput\":{\"audio\":{\"mimeType\":\"audio/pcm;rate=16000\",\"data\":\""
                + b64 + "\"}}}";
            ws.sendText(payload);
        } catch (Throwable ignored) {}
    }

    private void enqueuePcmForPlayback(int targetSession, byte[] pcm) {
        if (!audioRunning.get() || session != targetSession) return;
        if (!turnAudioStarted.getAndSet(true)) {
            modelSpeaking.set(true);
            final int seq = ++turnSeq;
            runOnMainSafe(() -> {
                if (session != targetSession) return;
                emitSpeakingStart(targetSession, seq);
                emitState(targetSession, "speaking", "");
            });
        }
        if (!playQueue.offer(pcm)) {
            playQueue.poll();
            playQueue.offer(pcm);
        }
    }

    private void runPlaybackLoop(AudioTrack track) {
        try {
            try { Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO); } catch (Throwable ignored) {}
            while (audioRunning.get()) {
                byte[] pcm;
                try {
                    pcm = playQueue.poll(60, TimeUnit.MILLISECONDS);
                } catch (InterruptedException e) {
                    break;
                }
                if (pcm == null || !audioRunning.get()) continue;
                try {
                    synchronized (audioTrackLock) {
                        if (!audioRunning.get() || audioTrack != track || track.getState() != AudioTrack.STATE_INITIALIZED) {
                            break;
                        }
                        if (track.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) {
                            track.play();
                        }
                        track.write(pcm, 0, pcm.length);
                    }
                } catch (Throwable t) {
                    break;
                }
            }
        } catch (Throwable ignored) {}
    }

    private void flushPlaybackImmediate() {
        playQueue.clear();
        synchronized (audioTrackLock) {
            AudioTrack track = audioTrack;
            if (track == null || track.getState() != AudioTrack.STATE_INITIALIZED) return;
            try {
                track.pause();
                track.flush();
                if (audioRunning.get()) track.play();
            } catch (Throwable ignored) {}
        }
    }

    private boolean acquireCommunicationAudio() {
        if (audioManager == null) return true;
        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            int res;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(focusListener, mainHandler)
                    .build();
                res = audioManager.requestAudioFocus(focusRequest);
            } else {
                res = audioManager.requestAudioFocus(
                    focusListener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE);
            }
            if (res != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return false;

            audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            audioModeClaimed = true;
            routeSpeakerIfNoHeadset();
            registerAudioDeviceCallback();
            return true;
        } catch (Throwable t) {
            releaseCommunicationAudio();
            return false;
        }
    }

    /** Kulaklık veya Bluetooth bağlı değilse sesi üst ahize yerine hoparlöre yönlendirir. */
    private void routeSpeakerIfNoHeadset() {
        if (audioManager == null || !audioModeClaimed) return;
        try {
            if (hasExternalAudioOutput()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    try { audioManager.clearCommunicationDevice(); } catch (Throwable ignored) {}
                } else {
                    try { audioManager.setSpeakerphoneOn(false); } catch (Throwable ignored) {}
                }
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try {
                    List<AudioDeviceInfo> devices = audioManager.getAvailableCommunicationDevices();
                    if (devices != null) {
                        for (AudioDeviceInfo dev : devices) {
                            if (dev != null && dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                                audioManager.setCommunicationDevice(dev);
                                return;
                            }
                        }
                    }
                } catch (Throwable ignored) {}
            }
            try { audioManager.setSpeakerphoneOn(true); } catch (Throwable ignored) {}
        } catch (Throwable ignored) {}
    }

    private boolean hasExternalAudioOutput() {
        if (audioManager == null) return false;
        try {
            AudioDeviceInfo[] outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
            if (outputs == null) return false;
            for (AudioDeviceInfo dev : outputs) {
                if (dev == null) continue;
                int t = dev.getType();
                if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                        || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                        || t == AudioDeviceInfo.TYPE_USB_HEADSET
                        || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                        || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                        || t == 26 /* TYPE_BLE_HEADSET */) {
                    return true;
                }
            }
        } catch (Throwable ignored) {}
        return false;
    }

    private void registerAudioDeviceCallback() {
        if (audioManager == null || deviceCallback != null) return;
        deviceCallback = new AudioDeviceCallback() {
            @Override public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                try { routeSpeakerIfNoHeadset(); } catch (Throwable ignored) {}
            }
            @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                try { routeSpeakerIfNoHeadset(); } catch (Throwable ignored) {}
            }
        };
        try {
            audioManager.registerAudioDeviceCallback(deviceCallback, mainHandler);
        } catch (Throwable ignored) {
            deviceCallback = null;
        }
    }

    private void releaseCommunicationAudio() {
        if (audioManager == null) return;
        try {
            if (deviceCallback != null) {
                audioManager.unregisterAudioDeviceCallback(deviceCallback);
                deviceCallback = null;
            }
        } catch (Throwable ignored) {}
        try {
            if (audioModeClaimed) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    try { audioManager.clearCommunicationDevice(); } catch (Throwable ignored) {}
                }
                try { audioManager.setSpeakerphoneOn(false); } catch (Throwable ignored) {}
                try { audioManager.setMode(AudioManager.MODE_NORMAL); } catch (Throwable ignored) {}
                audioModeClaimed = false;
            }
        } finally {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    if (focusRequest != null) {
                        audioManager.abandonAudioFocusRequest(focusRequest);
                        focusRequest = null;
                    }
                } else {
                    audioManager.abandonAudioFocus(focusListener);
                }
            } catch (Throwable ignored) {}
        }
    }

    private void stopAudioPipeline() {
        audioRunning.set(false);
        modelSpeaking.set(false);
        turnAudioStarted.set(false);
        playQueue.clear();

        final AudioRecord rec = audioRecord;
        audioRecord = null;
        final AudioTrack track;
        synchronized (audioTrackLock) {
            track = audioTrack;
            audioTrack = null;
            if (track != null) {
                try {
                    if (track.getState() == AudioTrack.STATE_INITIALIZED) {
                        track.pause();
                        track.flush();
                        track.stop();
                    }
                } catch (Throwable ignored) {}
            }
        }
        final AcousticEchoCanceler aec = echoCanceler;
        echoCanceler = null;
        final NoiseSuppressor ns = noiseSuppressor;
        noiseSuppressor = null;
        final Thread cap = captureThread;
        captureThread = null;
        final Thread play = playbackThread;
        playbackThread = null;

        try {
            if (rec != null && rec.getState() == AudioRecord.STATE_INITIALIZED
                    && rec.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                rec.stop();
            }
        } catch (Throwable ignored) {}
        if (cap != null) cap.interrupt();
        if (play != null) play.interrupt();

        // Native AudioRecord/AudioTrack release çağrılarını read/write thread'lerinin bitişini bekleyerek yap
        // (Xiaomi/Android 14+ üzerinde native release yarışı crash'ini önler, Main Thread'i bloklamaz).
        if (rec != null || track != null || aec != null || ns != null) {
            new Thread(() -> {
                try { if (cap != null) cap.join(300); } catch (Throwable ignored) {}
                try { if (play != null) play.join(300); } catch (Throwable ignored) {}
                safeReleaseEffects(aec, ns);
                safeReleaseRecord(rec);
                synchronized (audioTrackLock) {
                    safeReleaseTrack(track);
                }
            }, "varak-live-audio-rel").start();
        }
        releaseCommunicationAudio();
    }

    private void cleanupRuntime(boolean silent) {
        cancelSetupTimeout();
        try { mainHandler.removeCallbacks(silenceWatchdog); } catch (Throwable ignored) {}
        setupCompleted = false;
        goAwayPending = false;
        LiteWebSocket ws = webSocket;
        webSocket = null;
        if (ws != null) {
            try { ws.close(1000, "done"); } catch (Throwable ignored) {}
        }
        stopAudioPipeline();
        if (silent) {
            session = 0;
            reply = null;
        }
    }

    private void shutdownSession(String reason, boolean silent) {
        int current = session;
        JavaScriptReplyProxy target = reply;
        cleanupRuntime(false);
        session = 0;
        reply = null;
        if (!silent && current != 0 && target != null) {
            postTo(target, buildStateJson(current, "idle", reason));
        }
    }

    private void failUnexpected(int targetSession, String stage, Throwable t) {
        String detail = safeToken(stage, "err") + ":" + LiteWebSocket.safeThrowableTag(t);
        if (targetSession != 0 && session == targetSession) {
            failAndClose(targetSession, "network", detail);
        } else {
            try { cleanupRuntime(true); } catch (Throwable ignored) {}
        }
    }

    private void failAndClose(int targetSession, String code, String detail) {
        if (session != targetSession) return;
        JavaScriptReplyProxy target = reply;
        cleanupRuntime(false);
        session = 0;
        reply = null;
        if (target != null) {
            try {
                JSONObject obj = new JSONObject()
                    .put("id", targetSession)
                    .put("type", "error")
                    .put("code", safeToken(code, "network"));
                String safeD = safeDetail(detail);
                if (!safeD.isEmpty()) obj.put("detail", safeD);
                postTo(target, obj);
            } catch (Throwable ignored) {}
        }
    }

    /* ---------- Yardımcılar ---------- */

    private void runOnMainSafe(Runnable action) {
        if (action == null) return;
        Runnable wrapped = () -> {
            try {
                action.run();
            } catch (Throwable t) {
                failUnexpected(session, "main", t);
            }
        };
        if (Looper.myLooper() == Looper.getMainLooper()) wrapped.run();
        else mainHandler.post(wrapped);
    }

    private String[] readKeyPair() {
        try {
            String[] pair = keyProvider != null ? keyProvider.getKeys() : null;
            String k1 = pair != null && pair.length > 0 && pair[0] != null ? pair[0].trim() : "";
            String k2 = pair != null && pair.length > 1 && pair[1] != null ? pair[1].trim() : "";
            return new String[] { k1, k2 };
        } catch (Throwable t) {
            return new String[] { "", "" };
        }
    }

    private void touchActivity() {
        lastActivityAt.set(SystemClock.uptimeMillis());
    }

    private static AudioRecord createAudioRecord(int source, int bufSize) {
        AudioRecord record = null;
        try {
            record = new AudioRecord(
                source, IN_SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, bufSize);
            if (record.getState() == AudioRecord.STATE_INITIALIZED) return record;
            safeReleaseRecord(record);
            return null;
        } catch (Throwable t) {
            safeReleaseRecord(record);
            return null;
        }
    }

    private static AudioTrack createAudioTrack(int bufSize) {
        AudioTrack track = null;
        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            AudioFormat format = new AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(OUT_SAMPLE_RATE)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                track = new AudioTrack.Builder()
                    .setAudioAttributes(attrs)
                    .setAudioFormat(format)
                    .setBufferSizeInBytes(bufSize)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build();
            } else {
                track = new AudioTrack(attrs, format, bufSize, AudioTrack.MODE_STREAM, AudioManager.AUDIO_SESSION_ID_GENERATE);
            }
            if (track.getState() == AudioTrack.STATE_INITIALIZED) return track;
            safeReleaseTrack(track);
            return null;
        } catch (Throwable t) {
            safeReleaseTrack(track);
            return null;
        }
    }

    private static void safeReleaseRecord(AudioRecord rec) {
        if (rec == null) return;
        try { rec.release(); } catch (Throwable ignored) {}
    }

    private static void safeReleaseTrack(AudioTrack track) {
        if (track == null) return;
        try {
            if (track.getState() == AudioTrack.STATE_INITIALIZED) track.stop();
        } catch (Throwable ignored) {}
        try { track.release(); } catch (Throwable ignored) {}
    }

    private static void safeReleaseEffects(AcousticEchoCanceler aec, NoiseSuppressor ns) {
        if (aec != null) {
            try { aec.setEnabled(false); aec.release(); } catch (Throwable ignored) {}
        }
        if (ns != null) {
            try { ns.setEnabled(false); ns.release(); } catch (Throwable ignored) {}
        }
    }

    static String classifyClose(int httpStatus, int closeCode, String reason) {
        String low = reason != null ? reason.toLowerCase(Locale.ROOT) : "";
        if (httpStatus == 401 || httpStatus == 403) return "auth";
        if (httpStatus == 429) return "quota";
        if (low.contains("api_key") || low.contains("api_key_invalid") || low.contains("api key")
                || low.contains("not valid") || low.contains("expired") || low.contains("key expired")
                || low.contains("unauthenticated") || low.contains("unauthorized")
                || low.contains("permission") || (low.contains("invalid") && low.contains("key"))) {
            return "auth";
        }
        if (low.contains("resource_exhausted") || low.contains("quota") || low.contains("rate") || low.contains("billing")) {
            return "quota";
        }
        if (closeCode == 1007 || closeCode == 1008) {
            if (low.contains("model") || low.contains("not found") || low.contains("unsupported")
                    || low.contains("thinking") || low.contains("invalid")) {
                return "no-config";
            }
            return "network";
        }
        if (closeCode == 1011 || closeCode == 1013) return "quota";
        return "network";
    }

    static boolean shouldRetryWithoutLanguage(boolean setupDone, boolean keyErr, boolean alreadyRetried, int closeCode, int httpStatus) {
        return !setupDone && !keyErr && !alreadyRetried
            && (closeCode == 1007 || closeCode == 1008 || httpStatus == 400);
    }

    static int modalityTokenCount(JSONArray details, String modality) {
        if (details == null || modality == null) return 0;
        int total = 0;
        for (int i = 0; i < details.length(); i++) {
            try {
                JSONObject d = details.optJSONObject(i);
                if (d == null) continue;
                String m = d.optString("modality", "").trim().toUpperCase(Locale.ROOT);
                if (modality.equals(m)) total += Math.max(0, d.optInt("tokenCount", 0));
            } catch (Throwable ignored) {}
        }
        return total;
    }

    /** Sunucu kapanış/taşıma hatalarını asla URL/anahtar/serbest metin sızdırmadan kısa koda dönüştürür. */
    static String buildSafeErrorDetail(int httpStatus, int closeCode, String errClass, String safeReason) {
        if ("auth".equals(errClass)) {
            if (httpStatus > 0) return "auth_http_" + httpStatus;
            if (closeCode == 1007 || closeCode == 1008) return "ws_" + closeCode;
            return "auth";
        }
        if ("quota".equals(errClass)) {
            if (httpStatus == 429) return "quota";
            if (closeCode == 1011 || closeCode == 1013) return "ws_" + closeCode;
            return "quota";
        }
        if (httpStatus > 0) return "http_" + httpStatus;
        if (closeCode >= 1002 && closeCode != 1006) return "ws_" + closeCode;
        String clean = safeDetail(safeReason);
        return clean.isEmpty() ? ("ws_" + closeCode) : clean;
    }

    private static String safeToken(String raw, String fallback) {
        if (raw == null) return fallback;
        String clean = raw.trim().toLowerCase(Locale.ROOT);
        return clean.matches("[a-z0-9_-]{1,24}") ? clean : fallback;
    }

    private static String safeDetail(String raw) {
        if (raw == null) return "";
        String clean = raw.replaceAll("[^A-Za-z0-9_.:@-]", "");
        return clean.length() > 64 ? clean.substring(0, 64) : clean;
    }

    private JSONObject buildStateJson(int targetSession, String stateName, String reason) {
        try {
            JSONObject obj = new JSONObject()
                .put("id", targetSession)
                .put("type", "state")
                .put("state", stateName);
            if (reason != null && !reason.isEmpty()) obj.put("reason", safeToken(reason, "ok"));
            if (activeModel != null && !activeModel.isEmpty()) obj.put("activeModel", activeModel);
            return obj;
        } catch (JSONException e) {
            return null;
        }
    }

    private void emitState(int targetSession, String stateName, String reason) {
        if (session != targetSession || reply == null) return;
        postTo(reply, buildStateJson(targetSession, stateName, reason));
    }

    private void emitSimple(int targetSession, String type) {
        if (session != targetSession || reply == null) return;
        try {
            postTo(reply, new JSONObject().put("id", targetSession).put("type", type));
        } catch (JSONException ignored) {}
    }

    private void emitSpeakingStart(int targetSession, int seq) {
        if (session != targetSession || reply == null) return;
        try {
            postTo(reply, new JSONObject()
                .put("id", targetSession)
                .put("type", "speakingStart")
                .put("turnSeq", seq));
        } catch (JSONException ignored) {}
    }

    private void emitRms(int targetSession, float level) {
        if (session != targetSession || reply == null) return;
        float clamped = Math.max(0f, Math.min(1f, level));
        try {
            postTo(reply, new JSONObject()
                .put("id", targetSession)
                .put("type", "rms")
                .put("level", Math.round(clamped * 1000.0) / 1000.0));
        } catch (JSONException ignored) {}
    }

    private void emitTranscript(int targetSession, String role, String text, boolean finished) {
        if (session != targetSession || reply == null) return;
        try {
            postTo(reply, new JSONObject()
                .put("id", targetSession)
                .put("type", "transcript")
                .put("role", role)
                .put("text", text)
                .put("finished", finished));
        } catch (JSONException ignored) {}
    }

    private void emitTurnComplete(int targetSession, boolean interrupted, long inBytes, long outBytes) {
        if (session != targetSession || reply == null) return;
        try {
            postTo(reply, new JSONObject()
                .put("id", targetSession)
                .put("type", "turnComplete")
                .put("interrupted", interrupted)
                .put("inputBytes", inBytes)
                .put("outputBytes", outBytes));
        } catch (JSONException ignored) {}
    }

    private void emitUsage(int targetSession, int prompt, int cached, int response, int audioIn, int audioOut) {
        if (session != targetSession || reply == null) return;
        try {
            JSONObject payload = new JSONObject()
                .put("id", targetSession)
                .put("type", "usage")
                .put("promptTokens", prompt)
                .put("cachedTokens", cached)
                .put("responseTokens", response)
                .put("audioInputTokens", Math.max(0, audioIn))
                .put("audioOutputTokens", Math.max(0, audioOut))
                .put("inputBytes", totalInputBytes.get())
                .put("outputBytes", totalOutputBytes.get());
            if (activeModel != null && !activeModel.isEmpty()) payload.put("activeModel", activeModel);
            postTo(reply, payload);
        } catch (JSONException ignored) {}
    }

    private void emitKeySlot(int targetSession, int slot, boolean fallbackUsed) {
        if (session != targetSession || reply == null) return;
        try {
            postTo(reply, new JSONObject()
                .put("id", targetSession)
                .put("type", "keySlot")
                .put("slot", slot)
                .put("fallbackUsed", fallbackUsed));
        } catch (JSONException ignored) {}
    }

    /** JavaScriptReplyProxy.postMessage her zaman Main Thread üzerinde ve try/catch ile çağrılır. */
    private void postTo(JavaScriptReplyProxy target, JSONObject payload) {
        if (target == null || payload == null) return;
        final String json = payload.toString();
        Runnable send = () -> {
            try { target.postMessage(json); } catch (Throwable ignored) {}
        };
        if (Looper.myLooper() == Looper.getMainLooper()) send.run();
        else mainHandler.post(send);
    }
}
