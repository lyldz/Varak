package io.github.lyldz.varak;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;

import androidx.core.content.ContextCompat;
import androidx.webkit.JavaScriptReplyProxy;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;

/**
 * Varak Dinle mikrofonu: hibrit ses kaydı (AudioRecord 16 kHz WAV + uyarlanabilir RMS VAD) ve
 * güçlendirilmiş Android SpeechRecognizer (tr-TR) köprüsü. Duyulan metin veya ses loglanmaz.
 */
final class ListenMicBridge {
    interface PermissionRequest { void launch(); }

    private static final int MAX_MESSAGE_LEN = 8192;
    private static final int MAX_HINTS = 40;
    private static final int MAX_HINT_LEN = 60;
    private static final long RMS_EMIT_INTERVAL_MS = 90L;

    // AudioRecord (16 kHz, 16-bit mono PCM -> WAV) ve RMS VAD sabitleri
    private static final int SAMPLE_RATE = 16000;
    private static final int FRAME_SAMPLES = 320; // 20 ms
    private static final int FRAME_BYTES = FRAME_SAMPLES * 2;
    private static final int PRE_ROLL_FRAMES = 20; // 400 ms pre-roll halka tamponu
    private static final int CALIBRATION_FRAMES = 12; // ~240 ms ortam gürültü tabanı
    private static final long SILENCE_STOP_MS = 1300L; // ~1,3 sn kesintisiz sessizlikte dur
    private static final long NO_SPEECH_TIMEOUT_MS = 7000L; // ~7 sn konuşma yoksa no-speech
    private static final long MAX_RECORD_MS = 30000L; // 30 sn sert tavan (~960 KB PCM)
    private static final int MAX_PCM_BYTES = SAMPLE_RATE * 2 * 30;
    private static final int MIN_PCM_BYTES = (SAMPLE_RATE / 5) * 2; // 200 ms alt sınır
    private static final int MAX_FALLBACK_PCM_BYTES = SAMPLE_RATE * 2 * 7;

    private final Context context;
    private final PermissionRequest permission;
    private final Runnable beforeListen;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private SpeechRecognizer recognizer;
    private AudioCapture audioCapture;
    private JavaScriptReplyProxy reply;
    private int session; // 0: açık oturum yok
    private boolean awaitingPermission;
    private String pendingMode = "device";
    private ArrayList<String> pendingHints = new ArrayList<>();
    private long lastDeviceRmsAt;

    ListenMicBridge(Context context, PermissionRequest permission) {
        this(context, permission, null);
    }

    ListenMicBridge(Context context, PermissionRequest permission, Runnable beforeListen) {
        this.context = context;
        this.permission = permission;
        this.beforeListen = beforeListen;
    }

    void receive(String raw, JavaScriptReplyProxy from) {
        if (raw == null || raw.length() > MAX_MESSAGE_LEN) return;
        try {
            JSONObject data = new JSONObject(raw);
            int id = data.optInt("id", 0);
            if (id <= 0) return;
            String op = data.optString("op");
            if ("start".equals(op)) {
                String mode = "audio".equals(data.optString("mode")) ? "audio" : "device";
                ArrayList<String> hints = parseHints(data.optJSONArray("hints"));
                start(id, mode, hints, from);
            } else if (id != session) {
                return;
            } else if ("stop".equals(op)) {
                stop();
            } else if ("cancel".equals(op)) {
                cancel();
            }
        } catch (JSONException ignored) {
            // Geçersiz girdinin yan etkisi yoktur.
        }
    }

    private static ArrayList<String> parseHints(JSONArray arr) {
        ArrayList<String> out = new ArrayList<>();
        if (arr == null) return out;
        for (int i = 0; i < arr.length() && out.size() < MAX_HINTS; i++) {
            String raw = arr.optString(i, "").replaceAll("\\s+", " ").trim();
            if (raw.isEmpty()) continue;
            if (raw.length() > MAX_HINT_LEN) raw = raw.substring(0, MAX_HINT_LEN).trim();
            if (!raw.isEmpty()) out.add(raw);
        }
        return out;
    }

    private void start(int id, String mode, ArrayList<String> hints, JavaScriptReplyProxy from) {
        cancel();
        session = id;
        reply = from;
        pendingMode = mode;
        pendingHints = hints != null ? hints : new ArrayList<>();
        if ("device".equals(pendingMode) && !SpeechRecognizer.isRecognitionAvailable(context)) {
            fail("mic-unsupported");
            return;
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED) {
            beginCapture();
            return;
        }
        if (awaitingPermission) return; // açık pencerenin sonucu yeni oturuma uygulanır
        awaitingPermission = true;
        try { permission.launch(); }
        catch (RuntimeException e) { awaitingPermission = false; fail("mic-denied"); }
    }

    void onPermissionResult(boolean granted) {
        awaitingPermission = false;
        if (session == 0) return; // pencere açıkken iptal edildi: mikrofon açılmaz
        if (granted) beginCapture();
        else fail("mic-denied");
    }

    private void beginCapture() {
        if (beforeListen != null) {
            try { beforeListen.run(); }
            catch (RuntimeException ignored) {}
        }
        if ("audio".equals(pendingMode)) startAudioCapture();
        else listenDevice(pendingHints);
    }

    private void listenDevice(ArrayList<String> hints) {
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            fail("mic-unsupported");
            return;
        }
        lastDeviceRmsAt = 0L;
        try {
            SpeechRecognizer created = SpeechRecognizer.createSpeechRecognizer(context);
            recognizer = created;
            created.setRecognitionListener(new Listener(created));
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "tr-TR")
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1200L)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 2000L)
                .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.getPackageName());
            if (Build.VERSION.SDK_INT >= 33 && hints != null && !hints.isEmpty()) {
                intent.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, new ArrayList<>(hints));
            }
            created.startListening(intent);
        } catch (RuntimeException e) {
            fail("mic-busy");
        }
    }

    private void startAudioCapture() {
        int minBuf = AudioRecord.getMinBufferSize(
            SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuf <= 0) {
            fail("audio-unavailable");
            return;
        }
        int bufSize = Math.max(minBuf * 2, FRAME_BYTES * 8);
        AudioRecord record = createAudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, bufSize);
        if (record == null) record = createAudioRecord(MediaRecorder.AudioSource.MIC, bufSize);
        if (record == null) {
            fail("audio-unavailable");
            return;
        }
        try {
            record.startRecording();
            if (record.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                safeReleaseRecord(record);
                fail("audio-unavailable");
                return;
            }
        } catch (RuntimeException e) {
            safeReleaseRecord(record);
            fail("audio-unavailable");
            return;
        }
        AudioCapture capture = new AudioCapture(session, record);
        audioCapture = capture;
        capture.start();
    }

    private static AudioRecord createAudioRecord(int source, int bufSize) {
        AudioRecord record = null;
        try {
            record = new AudioRecord(
                source, SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, bufSize);
            if (record.getState() == AudioRecord.STATE_INITIALIZED) return record;
            safeReleaseRecord(record);
            return null;
        } catch (RuntimeException e) {
            safeReleaseRecord(record);
            return null;
        }
    }

    private static void safeReleaseRecord(AudioRecord record) {
        if (record == null) return;
        try { record.release(); }
        catch (RuntimeException ignored) {}
    }

    private void stop() {
        if (audioCapture != null) {
            audioCapture.requestStop();
            return;
        }
        if (recognizer == null) { fail("cancelled"); return; } // henüz dinlemiyor (izin bekleniyor)
        try { recognizer.stopListening(); }
        catch (RuntimeException e) { fail("mic-busy"); }
    }

    /** Sessizce bırakır; isteyen taraf oturumu kendisi kapatmıştır. */
    private void cancel() {
        session = 0;
        reply = null;
        destroyAudioCapture();
        destroyRecognizer();
    }

    /** Arka plana geçiş. İzin penceresi de Activity'yi duraklatır; o bekleyiş korunur. */
    void onPause() {
        if (!awaitingPermission && session != 0) fail("cancelled");
    }

    void release() {
        awaitingPermission = false;
        cancel();
    }

    private void destroyAudioCapture() {
        AudioCapture old = audioCapture;
        audioCapture = null;
        if (old != null) old.requestCancel();
    }

    private void destroyRecognizer() {
        SpeechRecognizer old = recognizer;
        recognizer = null;
        if (old == null) return;
        try { old.cancel(); old.destroy(); }
        catch (RuntimeException ignored) {} // servis zaten ayrılmış olabilir
    }

    private void fail(String code) {
        send("error", "code", code);
        cancel();
    }

    private void send(String type, String key, String value) {
        if (reply == null) return;
        try { reply.postMessage(new JSONObject().put("id", session).put("type", type).put(key, value).toString()); }
        catch (JSONException | IllegalStateException ignored) {}
    }

    private void sendJson(JSONObject payload) {
        if (reply == null || payload == null) return;
        try { reply.postMessage(payload.toString()); }
        catch (IllegalStateException ignored) {}
    }

    private void sendRms(int targetSession, float level) {
        if (session != targetSession || reply == null) return;
        float clamped = Math.max(0f, Math.min(1f, level));
        try {
            sendJson(new JSONObject()
                .put("id", targetSession)
                .put("type", "rms")
                .put("level", Math.round(clamped * 1000.0) / 1000.0));
        } catch (JSONException ignored) {}
    }

    private static String firstResult(Bundle bundle) {
        ArrayList<String> list = bundle == null ? null : bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0);
    }

    private static String errorCode(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: return "mic-denied";
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: return "no-speech";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
            case SpeechRecognizer.ERROR_SERVER: return "network";
            case 12: // ERROR_LANGUAGE_NOT_SUPPORTED (API 31)
            case 13: return "mic-unsupported"; // ERROR_LANGUAGE_UNAVAILABLE
            default: return "mic-busy";
        }
    }

    private static byte[] wrapWav(byte[] pcm) {
        int len = pcm.length;
        byte[] wav = new byte[44 + len];
        int byteRate = SAMPLE_RATE * 2;
        int riffSize = 36 + len;
        wav[0] = 'R'; wav[1] = 'I'; wav[2] = 'F'; wav[3] = 'F';
        writeIntLE(wav, 4, riffSize);
        wav[8] = 'W'; wav[9] = 'A'; wav[10] = 'V'; wav[11] = 'E';
        wav[12] = 'f'; wav[13] = 'm'; wav[14] = 't'; wav[15] = ' ';
        writeIntLE(wav, 16, 16);
        writeShortLE(wav, 20, 1); // PCM
        writeShortLE(wav, 22, 1); // mono
        writeIntLE(wav, 24, SAMPLE_RATE);
        writeIntLE(wav, 28, byteRate);
        writeShortLE(wav, 32, 2); // block align
        writeShortLE(wav, 34, 16); // bits per sample
        wav[36] = 'd'; wav[37] = 'a'; wav[38] = 't'; wav[39] = 'a';
        writeIntLE(wav, 40, len);
        System.arraycopy(pcm, 0, wav, 44, len);
        return wav;
    }

    private static void writeIntLE(byte[] out, int off, int v) {
        out[off] = (byte) (v & 0xff);
        out[off + 1] = (byte) ((v >> 8) & 0xff);
        out[off + 2] = (byte) ((v >> 16) & 0xff);
        out[off + 3] = (byte) ((v >> 24) & 0xff);
    }

    private static void writeShortLE(byte[] out, int off, int v) {
        out[off] = (byte) (v & 0xff);
        out[off + 1] = (byte) ((v >> 8) & 0xff);
    }

    /** Arka plan AudioRecord + uyarlanabilir RMS VAD yakalayıcısı. */
    private final class AudioCapture implements Runnable {
        private final int captureSession;
        private final AudioRecord record;
        private final Thread worker;
        private volatile boolean stopRequested;
        private volatile boolean cancelRequested;

        AudioCapture(int captureSession, AudioRecord record) {
            this.captureSession = captureSession;
            this.record = record;
            this.worker = new Thread(this, "varak-listen-mic");
        }

        void start() { worker.start(); }

        void requestStop() { stopRequested = true; }

        void requestCancel() {
            cancelRequested = true;
            try { record.stop(); }
            catch (RuntimeException ignored) {}
        }

        @Override public void run() {
            try { Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO); }
            catch (RuntimeException ignored) {}

            short[] samples = new short[FRAME_SAMPLES];
            byte[][] preRoll = new byte[PRE_ROLL_FRAMES][];
            int prePos = 0;
            int preCount = 0;
            ByteArrayOutputStream pcmOut = new ByteArrayOutputStream(65536);
            ByteArrayOutputStream manualFallback = new ByteArrayOutputStream(32768);

            long startedAt = SystemClock.uptimeMillis();
            long lastRmsEmit = 0L;
            long lastVoiceAt = 0L;
            int frames = 0;
            int aboveCount = 0;
            double noiseSum = 0.0;
            double noiseFloor = 0.008;
            double peakRms = 0.0;
            boolean speechDetected = false;
            boolean timedOut = false;

            try {
                while (!cancelRequested && !stopRequested) {
                    int read = record.read(samples, 0, FRAME_SAMPLES);
                    if (read <= 0) {
                        if (read < 0) break;
                        continue;
                    }
                    long now = SystemClock.uptimeMillis();
                    double sumSq = 0.0;
                    byte[] frameBytes = new byte[read * 2];
                    for (int i = 0; i < read; i++) {
                        short s = samples[i];
                        sumSq += (double) s * (double) s;
                        frameBytes[i * 2] = (byte) (s & 0xff);
                        frameBytes[i * 2 + 1] = (byte) ((s >> 8) & 0xff);
                    }
                    double rms = Math.sqrt(sumSq / read) / 32768.0;
                    if (rms > peakRms) peakRms = rms;
                    frames++;

                    if (now - lastRmsEmit >= RMS_EMIT_INTERVAL_MS) {
                        lastRmsEmit = now;
                        final float level = (float) Math.min(1.0, Math.sqrt(Math.min(1.0, rms * 14.0)));
                        mainHandler.post(() -> sendRms(captureSession, level));
                    }

                    if (!speechDetected) {
                        if (frames <= CALIBRATION_FRAMES) {
                            noiseSum += rms;
                            noiseFloor = noiseSum / frames;
                        }
                        double startThreshold = Math.max(0.012, Math.min(0.18, noiseFloor * 2.4 + 0.006));
                        if (frames > CALIBRATION_FRAMES && rms < startThreshold) {
                            noiseFloor = noiseFloor * 0.95 + rms * 0.05;
                        }

                        if (frames > 3 && rms >= startThreshold) {
                            aboveCount++;
                        } else {
                            aboveCount = 0;
                        }

                        if (aboveCount >= 2 || (frames > 3 && rms >= startThreshold * 1.5)) {
                            speechDetected = true;
                            lastVoiceAt = now;
                            // 400 ms pre-roll halka tamponunu kronolojik sırayla başa ekle
                            int startIdx = preCount < PRE_ROLL_FRAMES ? 0 : prePos;
                            for (int i = 0; i < preCount; i++) {
                                byte[] prev = preRoll[(startIdx + i) % PRE_ROLL_FRAMES];
                                if (prev != null) pcmOut.write(prev, 0, prev.length);
                            }
                            pcmOut.write(frameBytes, 0, frameBytes.length);
                            manualFallback.reset();
                        } else {
                            preRoll[prePos] = frameBytes;
                            prePos = (prePos + 1) % PRE_ROLL_FRAMES;
                            if (preCount < PRE_ROLL_FRAMES) preCount++;
                            if (manualFallback.size() + frameBytes.length <= MAX_FALLBACK_PCM_BYTES) {
                                manualFallback.write(frameBytes, 0, frameBytes.length);
                            }
                            if (now - startedAt >= NO_SPEECH_TIMEOUT_MS) {
                                timedOut = true;
                                break;
                            }
                        }
                    } else {
                        if (pcmOut.size() + frameBytes.length <= MAX_PCM_BYTES) {
                            pcmOut.write(frameBytes, 0, frameBytes.length);
                        }
                        double keepThreshold = Math.max(0.008, Math.min(0.14, (noiseFloor * 2.4 + 0.006) * 0.65));
                        if (rms >= keepThreshold) {
                            lastVoiceAt = now;
                        } else if (now - lastVoiceAt >= SILENCE_STOP_MS) {
                            break;
                        }
                    }

                    if (now - startedAt >= MAX_RECORD_MS || pcmOut.size() >= MAX_PCM_BYTES) {
                        break;
                    }
                }
            } catch (RuntimeException ignored) {
                // İptal veya donanım hatasında finally bloğu temizler.
            } finally {
                try {
                    if (record.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) record.stop();
                } catch (RuntimeException ignored) {}
                safeReleaseRecord(record);
            }

            if (cancelRequested) return;

            byte[] pcm = speechDetected
                ? pcmOut.toByteArray()
                : (stopRequested && !timedOut && peakRms >= 0.004 ? manualFallback.toByteArray() : new byte[0]);

            if (pcm.length < MIN_PCM_BYTES) {
                mainHandler.post(() -> {
                    if (session == captureSession && audioCapture == AudioCapture.this) {
                        fail("no-speech");
                    }
                });
                return;
            }

            final String b64 = Base64.encodeToString(wrapWav(pcm), Base64.NO_WRAP);
            mainHandler.post(() -> {
                if (session != captureSession || audioCapture != AudioCapture.this) return;
                try {
                    sendJson(new JSONObject()
                        .put("id", captureSession)
                        .put("type", "audio")
                        .put("mimeType", "audio/wav")
                        .put("data", b64));
                } catch (JSONException ignored) {}
                cancel();
            });
        }
    }

    /** Yalnız kendi tanıyıcısı hâlâ etkinken konuşur; eski oturumun geç olayları yok sayılır. */
    private final class Listener implements RecognitionListener {
        private final SpeechRecognizer owner;

        Listener(SpeechRecognizer owner) { this.owner = owner; }

        @Override public void onPartialResults(Bundle partial) {
            String text = firstResult(partial);
            if (owner == recognizer && !text.isEmpty()) send("partial", "text", text);
        }

        @Override public void onResults(Bundle results) {
            if (owner != recognizer) return;
            ArrayList<String> list = results == null ? null
                : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            float[] scores = results == null ? null
                : results.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES);
            String first = list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0);
            try {
                JSONObject payload = new JSONObject()
                    .put("id", session)
                    .put("type", "result")
                    .put("text", first);
                if (list != null && !list.isEmpty()) {
                    JSONArray arr = new JSONArray();
                    for (int i = 0; i < list.size() && i < 5; i++) {
                        String item = list.get(i);
                        if (item != null && !item.trim().isEmpty()) arr.put(item);
                    }
                    payload.put("results", arr);
                }
                if (scores != null && scores.length > 0) {
                    JSONArray sc = new JSONArray();
                    for (int i = 0; i < scores.length && i < 5; i++) {
                        float v = scores[i];
                        sc.put(Float.isFinite(v) ? Math.round(v * 1000.0) / 1000.0 : -1);
                    }
                    payload.put("scores", sc);
                }
                sendJson(payload);
            } catch (JSONException ignored) {
                send("result", "text", first);
            }
            cancel();
        }

        @Override public void onError(int error) {
            if (owner == recognizer) fail(errorCode(error));
        }

        @Override public void onRmsChanged(float rms) {
            if (owner != recognizer) return;
            long now = SystemClock.uptimeMillis();
            if (now - lastDeviceRmsAt < RMS_EMIT_INTERVAL_MS) return;
            lastDeviceRmsAt = now;
            float level = Math.max(0f, Math.min(1f, (rms + 2f) / 12f));
            sendRms(session, level);
        }

        @Override public void onReadyForSpeech(Bundle params) {}
        @Override public void onBeginningOfSpeech() {}
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onEvent(int type, Bundle params) {}
    }
}
