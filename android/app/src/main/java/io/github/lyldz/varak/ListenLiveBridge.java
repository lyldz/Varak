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
 * - AudioRecord(VOICE_COMMUNICATION) + donanım AEC/NS + AudioTrack(24 kHz) + <50 ms barge-in.
 * - 40 sn sessizlikte otomatik uyku ve her kapanışta kesin ses modu/odak temizliği.
 */
final class ListenLiveBridge {
    interface PermissionRequest { void launch(); }
    interface KeyProvider { String[] getKeys(); }

    private static final String LIVE_WS_ENDPOINT =
        "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
    private static final int MAX_MESSAGE_LEN = 128 * 1024;
    private static final int IN_SAMPLE_RATE = 16000;
    private static final int OUT_SAMPLE_RATE = 24000;
    private static final int IN_FRAME_SAMPLES = 320; // 20 ms
    private static final int SEND_CHUNK_FRAMES = 5;  // 100 ms = 3200 B PCM
    private static final long RMS_EMIT_INTERVAL_MS = 90L;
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
    private boolean retriedResume = false;
    private volatile String resumptionHandle = "";
    private volatile boolean goAwayPending = false;
    private volatile boolean setupCompleted = false;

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
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            mainHandler.post(() -> {
                if (session != 0) shutdownSession("focus-lost", false);
            });
        }
    };
    private AudioDeviceCallback deviceCallback;

    private final Runnable silenceWatchdog = new Runnable() {
        @Override public void run() {
            if (session == 0 || !setupCompleted) return;
            long now = SystemClock.uptimeMillis();
            if (!modelSpeaking.get() && playQueue.isEmpty()
                    && (now - lastActivityAt.get()) >= silenceSleepMs) {
                shutdownSession("silence", false);
                return;
            }
            mainHandler.postDelayed(this, 1000L);
        }
    };

    ListenLiveBridge(Context context, PermissionRequest permission, KeyProvider keyProvider, Runnable beforeLive) {
        this.context = context;
        this.permission = permission;
        this.keyProvider = keyProvider;
        this.beforeLive = beforeLive;
        this.audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
    }

    void receive(String raw, JavaScriptReplyProxy from) {
        if (raw == null || raw.length() > MAX_MESSAGE_LEN) return;
        try {
            JSONObject data = new JSONObject(raw);
            int id = data.optInt("id", 0);
            if (id <= 0) return;
            String op = data.optString("op");
            if ("connect".equals(op)) {
                JSONObject setup = data.optJSONObject("setup");
                String recap = data.optString("recap", "");
                String initialText = data.optString("initialText", "");
                boolean fallback = data.optBoolean("autoFallback", true);
                long rawSleepMs = data.optLong("silenceSleepMs", DEFAULT_SILENCE_SLEEP_MS);
                final long sleepMs = (rawSleepMs < 10000L || rawSleepMs > 180000L) ? DEFAULT_SILENCE_SLEEP_MS : rawSleepMs;
                mainHandler.post(() -> startConnect(id, setup, recap, initialText, fallback, sleepMs, from));
            } else if ("disconnect".equals(op)) {
                String reason = safeToken(data.optString("reason", "user"), "user");
                mainHandler.post(() -> {
                    if (id == session || session != 0) shutdownSession(reason, false);
                });
            } else if ("sendText".equals(op)) {
                String text = data.optString("text", "").trim();
                mainHandler.post(() -> {
                    if (id == session && !text.isEmpty()) sendClientText(text, true);
                });
            } else if ("interrupt".equals(op)) {
                mainHandler.post(() -> {
                    if (id == session) handleLocalInterrupt();
                });
            }
        } catch (JSONException ignored) {
            // Geçersiz girdi sessizce yoksayılır.
        }
    }

    void onPermissionResult(boolean granted) {
        if (!awaitingPermission) return;
        awaitingPermission = false;
        if (session == 0) return;
        if (granted) beginLiveConnection(session);
        else failAndClose(session, "mic-denied");
    }

    /** Arka plana geçiş: izin penceresi hariç canlı oturumu ve mikrofonu anında kapatır. */
    void onPause() {
        if (!awaitingPermission && session != 0) {
            shutdownSession("background", false);
        }
    }

    /** Dışarıdan (ör. Ekonomik mikrofon başlarken) canlı oturumu sessizce sonlandırır. */
    void stopExternal() {
        if (session != 0) shutdownSession("preempted", false);
    }

    void release() {
        awaitingPermission = false;
        shutdownSession("release", true);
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
        cleanupRuntime(false);
        session = id;
        reply = from;
        activeSetup = setup;
        pendingRecap = recap != null ? recap : "";
        pendingInitialText = initialText != null ? initialText : "";
        autoFallback = fallback;
        silenceSleepMs = sleepMs;
        retriedWithoutThinking = false;
        retriedResume = false;
        resumptionHandle = "";
        goAwayPending = false;
        setupCompleted = false;
        totalInputBytes.set(0L);
        totalOutputBytes.set(0L);
        turnSeq = 0;

        if (setup == null) {
            failAndClose(id, "no-config");
            return;
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED) {
            beginLiveConnection(id);
            return;
        }
        if (awaitingPermission) return;
        awaitingPermission = true;
        try {
            permission.launch();
        } catch (RuntimeException e) {
            awaitingPermission = false;
            failAndClose(id, "mic-denied");
        }
    }

    private void beginLiveConnection(int targetSession) {
        if (session != targetSession) return;
        if (beforeLive != null) {
            try { beforeLive.run(); } catch (RuntimeException ignored) {}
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
            failAndClose(targetSession, "no-config");
            return;
        }

        emitState(targetSession, retriedResume ? "reconnecting" : "connecting", "");
        emitKeySlot(targetSession, activeKeySlot, activeKeySlot == 2 && !key1.isEmpty());
        openSocket(targetSession, chosenKey);
    }

    private void openSocket(int targetSession, String apiKey) {
        LiteWebSocket old = webSocket;
        webSocket = null;
        if (old != null) old.close(1000, "replace");

        URI wsUri;
        try {
            String encoded = URLEncoder.encode(apiKey, StandardCharsets.UTF_8.name());
            wsUri = URI.create(LIVE_WS_ENDPOINT + "?key=" + encoded);
        } catch (Exception e) {
            failAndClose(targetSession, "no-config");
            return;
        }

        final LiteWebSocket[] holder = new LiteWebSocket[1];
        LiteWebSocket ws = new LiteWebSocket(wsUri, new LiteWebSocket.Listener() {
            @Override public void onOpen() {
                mainHandler.post(() -> {
                    if (session != targetSession || webSocket != holder[0]) return;
                    sendSetupPayload(targetSession);
                });
            }

            @Override public void onMessage(String text) {
                handleServerMessage(targetSession, holder[0], text);
            }

            @Override public void onClosed(int code, String reason) {
                mainHandler.post(() -> handleSocketEnded(targetSession, holder[0], code, reason, 0));
            }

            @Override public void onFailure(int httpStatus, String safeReason) {
                mainHandler.post(() -> handleSocketEnded(targetSession, holder[0], 1006, safeReason, httpStatus));
            }
        });
        holder[0] = ws;
        webSocket = ws;
        ws.connect();
    }

    private void sendSetupPayload(int targetSession) {
        LiteWebSocket ws = webSocket;
        if (ws == null || session != targetSession || activeSetup == null) return;
        try {
            JSONObject setupCopy = new JSONObject(activeSetup.toString());
            if (retriedWithoutThinking) {
                JSONObject gen = setupCopy.optJSONObject("generationConfig");
                if (gen != null) gen.remove("thinkingConfig");
            }
            if (!resumptionHandle.isEmpty()) {
                setupCopy.put("sessionResumption", new JSONObject().put("handle", resumptionHandle));
            }
            JSONObject envelope = new JSONObject().put("setup", setupCopy);
            if (!ws.sendText(envelope.toString())) {
                failAndClose(targetSession, "network");
            }
        } catch (JSONException e) {
            failAndClose(targetSession, "no-config");
        }
    }

    private void handleServerMessage(int targetSession, LiteWebSocket source, String raw) {
        if (session != targetSession || webSocket != source || raw == null) return;
        try {
            JSONObject msg = new JSONObject(raw);

            if (msg.has("setupComplete")) {
                mainHandler.post(() -> onSetupComplete(targetSession, source));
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
                mainHandler.post(() -> {
                    if (session == targetSession && !modelSpeaking.get() && !resumptionHandle.isEmpty()) {
                        performSeamlessReconnect(targetSession);
                    }
                });
            }

            JSONObject usage = msg.optJSONObject("usageMetadata");
            if (usage != null) {
                final int prompt = usage.optInt("promptTokenCount", 0);
                final int cached = usage.optInt("cachedContentTokenCount", 0);
                final int response = usage.optInt("responseTokenCount", 0);
                if (prompt > 0 || response > 0) {
                    mainHandler.post(() -> emitUsage(targetSession, prompt, cached, response));
                }
            }

            JSONObject sc = msg.optJSONObject("serverContent");
            if (sc == null) return;

            if (sc.optBoolean("interrupted", false)) {
                flushPlaybackImmediate();
                modelSpeaking.set(false);
                turnAudioStarted.set(false);
                touchActivity();
                mainHandler.post(() -> {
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
                    mainHandler.post(() -> emitTranscript(targetSession, "user", text, finished));
                }
            }

            JSONObject outTr = sc.optJSONObject("outputTranscription");
            if (outTr != null) {
                String text = outTr.optString("text", "");
                boolean finished = outTr.optBoolean("finished", false);
                if (!text.isEmpty() || finished) {
                    touchActivity();
                    mainHandler.post(() -> emitTranscript(targetSession, "model", text, finished));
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
                mainHandler.post(() -> {
                    if (session != targetSession) return;
                    emitTurnComplete(targetSession, false, inB, outB);
                    if (goAwayPending && !resumptionHandle.isEmpty()) {
                        performSeamlessReconnect(targetSession);
                    } else {
                        emitState(targetSession, "listening", "");
                    }
                });
            }
        } catch (JSONException | IllegalArgumentException ignored) {
            // Hatalı JSON çerçevesi oturumu çökertmez.
        }
    }

    private void onSetupComplete(int targetSession, LiteWebSocket source) {
        if (session != targetSession || webSocket != source) return;
        setupCompleted = true;
        retriedResume = false;
        goAwayPending = false;
        touchActivity();

        if (!audioRunning.get()) {
            if (!startAudioPipeline(targetSession)) {
                failAndClose(targetSession, "audio-unavailable");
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
    }

    private void handleSocketEnded(int targetSession, LiteWebSocket source, int closeCode, String reason, int httpStatus) {
        if (session != targetSession || webSocket != source) return;
        webSocket = null;

        // 1. thinkingConfig reddi güvenlik ağı (setup tamamlanmadan 1007/1008/400 gelirse 1 kez dene).
        String low = reason != null ? reason.toLowerCase(Locale.ROOT) : "";
        if (!setupCompleted && !retriedWithoutThinking
                && (closeCode == 1007 || closeCode == 1008 || httpStatus == 400)
                && (low.contains("thinking") || activeSetup != null && activeSetup.optJSONObject("generationConfig") != null
                    && activeSetup.optJSONObject("generationConfig").has("thinkingConfig"))) {
            retriedWithoutThinking = true;
            String[] keys = readKeyPair();
            String key = activeKeySlot == 2 ? keys[1] : keys[0];
            if (!key.isEmpty()) {
                openSocket(targetSession, key);
                return;
            }
        }

        // 2. 1 -> 2 AI Studio anahtar failover (auth/quota/rate limit).
        String errClass = classifyClose(httpStatus, closeCode, reason);
        boolean keyError = "quota".equals(errClass) || "auth".equals(errClass);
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

        // 3. goAway veya aktif oturum kopmasında sessionResumption ile 1 kez kesintisiz yeniden bağlan.
        if (setupCompleted && !retriedResume && !resumptionHandle.isEmpty() && !keyError && closeCode != 1000) {
            performSeamlessReconnect(targetSession);
            return;
        }

        if (closeCode == 1000 || closeCode == 1001) {
            shutdownSession("closed", false);
        } else {
            failAndClose(targetSession, errClass.isEmpty() ? "network" : errClass);
        }
    }

    private void performSeamlessReconnect(int targetSession) {
        if (session != targetSession) return;
        retriedResume = true;
        goAwayPending = false;
        setupCompleted = false;
        String[] keys = readKeyPair();
        String key = activeKeySlot == 2 ? keys[1] : keys[0];
        if (key.isEmpty()) {
            failAndClose(targetSession, "no-config");
            return;
        }
        emitState(targetSession, "reconnecting", "resuming");
        openSocket(targetSession, key);
    }

    private void sendClientText(String text, boolean turnComplete) {
        LiteWebSocket ws = webSocket;
        if (ws == null || !setupCompleted) return;
        try {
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
        } catch (JSONException ignored) {}
    }

    private void handleLocalInterrupt() {
        flushPlaybackImmediate();
        boolean wasSpeaking = modelSpeaking.getAndSet(false);
        turnAudioStarted.set(false);
        touchActivity();
        if (wasSpeaking) {
            emitSimple(session, "interrupted");
        }
        emitState(session, "listening", "manual-interrupt");
    }

    /* ---------- Native Ses Hattı: AudioRecord(AEC/NS) + AudioTrack(24 kHz) ---------- */

    private boolean startAudioPipeline(int targetSession) {
        if (!acquireCommunicationAudio()) return false;

        int minRecBuf = AudioRecord.getMinBufferSize(
            IN_SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int minPlayBuf = AudioTrack.getMinBufferSize(
            OUT_SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (minRecBuf <= 0 || minPlayBuf <= 0) {
            releaseCommunicationAudio();
            return false;
        }

        int recBufSize = Math.max(minRecBuf * 2, IN_FRAME_SAMPLES * 2 * 10);
        AudioRecord rec = createAudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, recBufSize);
        if (rec == null) rec = createAudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, recBufSize);
        if (rec == null) {
            releaseCommunicationAudio();
            return false;
        }

        int sessionId = rec.getAudioSessionId();
        AcousticEchoCanceler aec = null;
        NoiseSuppressor ns = null;
        try {
            if (AcousticEchoCanceler.isAvailable()) {
                aec = AcousticEchoCanceler.create(sessionId);
                if (aec != null) aec.setEnabled(true);
            }
        } catch (RuntimeException ignored) {}
        try {
            if (NoiseSuppressor.isAvailable()) {
                ns = NoiseSuppressor.create(sessionId);
                if (ns != null) ns.setEnabled(true);
            }
        } catch (RuntimeException ignored) {}

        AudioTrack track = createAudioTrack(Math.max(minPlayBuf * 2, OUT_SAMPLE_RATE * 2 / 5));
        if (track == null) {
            safeReleaseEffects(aec, ns);
            safeReleaseRecord(rec);
            releaseCommunicationAudio();
            return false;
        }

        try {
            rec.startRecording();
            if (rec.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                throw new IllegalStateException("record-failed");
            }
            track.play();
        } catch (RuntimeException e) {
            safeReleaseTrack(track);
            safeReleaseEffects(aec, ns);
            safeReleaseRecord(rec);
            releaseCommunicationAudio();
            return false;
        }

        audioRecord = rec;
        echoCanceler = aec;
        noiseSuppressor = ns;
        audioTrack = track;
        playQueue.clear();
        audioRunning.set(true);

        final AudioRecord activeRec = rec;
        Thread cap = new Thread(() -> runCaptureLoop(targetSession, activeRec), "varak-live-cap");
        Thread play = new Thread(() -> runPlaybackLoop(track), "varak-live-play");
        captureThread = cap;
        playbackThread = play;
        cap.start();
        play.start();
        return true;
    }

    private void runCaptureLoop(int targetSession, AudioRecord rec) {
        try { Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO); } catch (RuntimeException ignored) {}
        short[] samples = new short[IN_FRAME_SAMPLES];
        byte[] chunkBuf = new byte[IN_FRAME_SAMPLES * 2 * SEND_CHUNK_FRAMES];
        int chunkPos = 0;
        long lastRmsEmit = 0L;

        while (audioRunning.get() && session == targetSession) {
            int read;
            try {
                read = rec.read(samples, 0, IN_FRAME_SAMPLES);
            } catch (RuntimeException e) {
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
                mainHandler.post(() -> emitRms(targetSession, level));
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
    }

    private void sendPcmChunk(LiteWebSocket ws, byte[] pcm, int len) {
        String b64 = Base64.encodeToString(pcm, 0, len, Base64.NO_WRAP);
        // Kısa JSON: güncel realtimeInput.audio şeması (eski mediaChunks değil).
        String payload = "{\"realtimeInput\":{\"audio\":{\"mimeType\":\"audio/pcm;rate=16000\",\"data\":\""
            + b64 + "\"}}}";
        ws.sendText(payload);
    }

    private void enqueuePcmForPlayback(int targetSession, byte[] pcm) {
        if (!audioRunning.get() || session != targetSession) return;
        if (!turnAudioStarted.getAndSet(true)) {
            modelSpeaking.set(true);
            final int seq = ++turnSeq;
            mainHandler.post(() -> {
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
        try { Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO); } catch (RuntimeException ignored) {}
        while (audioRunning.get()) {
            byte[] pcm;
            try {
                pcm = playQueue.poll(60, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                break;
            }
            if (pcm == null || !audioRunning.get()) continue;
            try {
                if (track.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) {
                    track.play();
                }
                track.write(pcm, 0, pcm.length);
            } catch (RuntimeException ignored) {
                break;
            }
        }
    }

    private void flushPlaybackImmediate() {
        playQueue.clear();
        AudioTrack track = audioTrack;
        if (track == null) return;
        try {
            track.pause();
            track.flush();
            if (audioRunning.get()) track.play();
        } catch (RuntimeException ignored) {}
    }

    private boolean acquireCommunicationAudio() {
        if (audioManager == null) return true;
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

        try {
            audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            audioModeClaimed = true;
            routeSpeakerIfNoHeadset();
            registerAudioDeviceCallback();
        } catch (RuntimeException e) {
            releaseCommunicationAudio();
            return false;
        }
        return true;
    }

    /** Kulaklık veya Bluetooth bağlı değilse sesi üst ahize yerine hoparlöre yönlendirir. */
    private void routeSpeakerIfNoHeadset() {
        if (audioManager == null || !audioModeClaimed) return;
        if (hasExternalAudioOutput()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try { audioManager.clearCommunicationDevice(); } catch (RuntimeException ignored) {}
            } else {
                try { audioManager.setSpeakerphoneOn(false); } catch (RuntimeException ignored) {}
            }
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                List<AudioDeviceInfo> devices = audioManager.getAvailableCommunicationDevices();
                for (AudioDeviceInfo dev : devices) {
                    if (dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                        audioManager.setCommunicationDevice(dev);
                        return;
                    }
                }
            } catch (RuntimeException ignored) {}
        }
        try { audioManager.setSpeakerphoneOn(true); } catch (RuntimeException ignored) {}
    }

    private boolean hasExternalAudioOutput() {
        if (audioManager == null) return false;
        try {
            AudioDeviceInfo[] outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
            for (AudioDeviceInfo dev : outputs) {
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
        } catch (RuntimeException ignored) {}
        return false;
    }

    private void registerAudioDeviceCallback() {
        if (audioManager == null || deviceCallback != null) return;
        deviceCallback = new AudioDeviceCallback() {
            @Override public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                routeSpeakerIfNoHeadset();
            }
            @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                routeSpeakerIfNoHeadset();
            }
        };
        try {
            audioManager.registerAudioDeviceCallback(deviceCallback, mainHandler);
        } catch (RuntimeException ignored) {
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
        } catch (RuntimeException ignored) {}
        try {
            if (audioModeClaimed) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    try { audioManager.clearCommunicationDevice(); } catch (RuntimeException ignored) {}
                }
                try { audioManager.setSpeakerphoneOn(false); } catch (RuntimeException ignored) {}
                try { audioManager.setMode(AudioManager.MODE_NORMAL); } catch (RuntimeException ignored) {}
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
            } catch (RuntimeException ignored) {}
        }
    }

    private void stopAudioPipeline() {
        audioRunning.set(false);
        modelSpeaking.set(false);
        turnAudioStarted.set(false);
        playQueue.clear();

        AudioRecord rec = audioRecord;
        audioRecord = null;
        AudioTrack track = audioTrack;
        audioTrack = null;
        AcousticEchoCanceler aec = echoCanceler;
        echoCanceler = null;
        NoiseSuppressor ns = noiseSuppressor;
        noiseSuppressor = null;

        try {
            if (rec != null && rec.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                rec.stop();
            }
        } catch (RuntimeException ignored) {}
        if (captureThread != null) {
            captureThread.interrupt();
            captureThread = null;
        }
        if (playbackThread != null) {
            playbackThread.interrupt();
            playbackThread = null;
        }
        safeReleaseEffects(aec, ns);
        safeReleaseRecord(rec);
        safeReleaseTrack(track);
        releaseCommunicationAudio();
    }

    private void cleanupRuntime(boolean silent) {
        mainHandler.removeCallbacks(silenceWatchdog);
        setupCompleted = false;
        goAwayPending = false;
        LiteWebSocket ws = webSocket;
        webSocket = null;
        if (ws != null) {
            try { ws.close(1000, "done"); } catch (RuntimeException ignored) {}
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

    private void failAndClose(int targetSession, String code) {
        if (session != targetSession) return;
        JavaScriptReplyProxy target = reply;
        cleanupRuntime(false);
        session = 0;
        reply = null;
        if (target != null) {
            try {
                postTo(target, new JSONObject()
                    .put("id", targetSession)
                    .put("type", "error")
                    .put("code", safeToken(code, "network")));
            } catch (JSONException ignored) {}
        }
    }

    /* ---------- Yardımcılar ---------- */

    private String[] readKeyPair() {
        try {
            String[] pair = keyProvider != null ? keyProvider.getKeys() : null;
            String k1 = pair != null && pair.length > 0 && pair[0] != null ? pair[0].trim() : "";
            String k2 = pair != null && pair.length > 1 && pair[1] != null ? pair[1].trim() : "";
            return new String[] { k1, k2 };
        } catch (RuntimeException e) {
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
        } catch (RuntimeException e) {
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
        } catch (RuntimeException e) {
            safeReleaseTrack(track);
            return null;
        }
    }

    private static void safeReleaseRecord(AudioRecord rec) {
        if (rec == null) return;
        try { rec.release(); } catch (RuntimeException ignored) {}
    }

    private static void safeReleaseTrack(AudioTrack track) {
        if (track == null) return;
        try { track.stop(); } catch (RuntimeException ignored) {}
        try { track.release(); } catch (RuntimeException ignored) {}
    }

    private static void safeReleaseEffects(AcousticEchoCanceler aec, NoiseSuppressor ns) {
        if (aec != null) {
            try { aec.setEnabled(false); aec.release(); } catch (RuntimeException ignored) {}
        }
        if (ns != null) {
            try { ns.setEnabled(false); ns.release(); } catch (RuntimeException ignored) {}
        }
    }

    private static String classifyClose(int httpStatus, int closeCode, String reason) {
        String low = reason != null ? reason.toLowerCase(Locale.ROOT) : "";
        if (httpStatus == 401 || httpStatus == 403) return "auth";
        if (httpStatus == 429) return "quota";
        if (low.contains("api_key") || low.contains("unauthenticated") || low.contains("invalid") && low.contains("key")) {
            return "auth";
        }
        if (low.contains("resource_exhausted") || low.contains("quota") || low.contains("rate") || low.contains("billing")) {
            return "quota";
        }
        if (closeCode == 1007 || closeCode == 1008) {
            return low.contains("model") || low.contains("unsupported") ? "no-config" : "auth";
        }
        if (closeCode == 1011 || closeCode == 1013) return "quota";
        return "network";
    }

    private static String safeToken(String raw, String fallback) {
        if (raw == null) return fallback;
        String clean = raw.trim().toLowerCase(Locale.ROOT);
        return clean.matches("[a-z0-9_-]{1,24}") ? clean : fallback;
    }

    private JSONObject buildStateJson(int targetSession, String stateName, String reason) {
        try {
            JSONObject obj = new JSONObject()
                .put("id", targetSession)
                .put("type", "state")
                .put("state", stateName);
            if (reason != null && !reason.isEmpty()) obj.put("reason", safeToken(reason, "ok"));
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

    private void emitUsage(int targetSession, int prompt, int cached, int response) {
        if (session != targetSession || reply == null) return;
        try {
            postTo(reply, new JSONObject()
                .put("id", targetSession)
                .put("type", "usage")
                .put("promptTokens", prompt)
                .put("cachedTokens", cached)
                .put("responseTokens", response)
                .put("inputBytes", totalInputBytes.get())
                .put("outputBytes", totalOutputBytes.get()));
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

    private static void postTo(JavaScriptReplyProxy target, JSONObject payload) {
        if (target == null || payload == null) return;
        try { target.postMessage(payload.toString()); } catch (IllegalStateException ignored) {}
    }
}
