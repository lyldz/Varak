package io.github.lyldz.varak;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import androidx.core.content.ContextCompat;
import androidx.webkit.JavaScriptReplyProxy;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;

/**
 * Varak Dinle mikrofonu: Android SpeechRecognizer (tr-TR). Bütün çağrılar ana iş parçacığındadır
 * (WebMessageListener, izin sonucu ve RecognitionListener oradan gelir). Duyulan metin loglanmaz.
 */
final class ListenMicBridge {
    interface PermissionRequest { void launch(); }

    private final Context context;
    private final PermissionRequest permission;
    private SpeechRecognizer recognizer;
    private JavaScriptReplyProxy reply;
    private int session; // 0: açık oturum yok
    private boolean awaitingPermission;

    ListenMicBridge(Context context, PermissionRequest permission) {
        this.context = context;
        this.permission = permission;
    }

    void receive(String raw, JavaScriptReplyProxy from) {
        if (raw == null || raw.length() > 256) return;
        try {
            JSONObject data = new JSONObject(raw);
            int id = data.optInt("id", 0);
            if (id <= 0) return;
            String op = data.optString("op");
            if ("start".equals(op)) start(id, from);
            else if (id != session) return;
            else if ("stop".equals(op)) stop();
            else if ("cancel".equals(op)) cancel();
        } catch (JSONException ignored) {
            // Geçersiz girdinin yan etkisi yoktur.
        }
    }

    private void start(int id, JavaScriptReplyProxy from) {
        cancel();
        session = id;
        reply = from;
        if (!SpeechRecognizer.isRecognitionAvailable(context)) { fail("mic-unsupported"); return; }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED) { listen(); return; }
        if (awaitingPermission) return; // açık pencerenin sonucu yeni oturuma uygulanır
        awaitingPermission = true;
        try { permission.launch(); }
        catch (RuntimeException e) { awaitingPermission = false; fail("mic-denied"); }
    }

    void onPermissionResult(boolean granted) {
        awaitingPermission = false;
        if (session == 0) return; // pencere açıkken iptal edildi: mikrofon açılmaz
        if (granted) listen();
        else fail("mic-denied");
    }

    private void listen() {
        try {
            SpeechRecognizer created = SpeechRecognizer.createSpeechRecognizer(context);
            recognizer = created;
            created.setRecognitionListener(new Listener(created));
            created.startListening(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "tr-TR")
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.getPackageName()));
        } catch (RuntimeException e) {
            fail("mic-busy");
        }
    }

    private void stop() {
        if (recognizer == null) { fail("cancelled"); return; } // henüz dinlemiyor (izin bekleniyor)
        try { recognizer.stopListening(); }
        catch (RuntimeException e) { fail("mic-busy"); }
    }

    /** Sessizce bırakır; isteyen taraf oturumu kendisi kapatmıştır. */
    private void cancel() {
        session = 0;
        reply = null;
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
            send("result", "text", firstResult(results));
            cancel();
        }

        @Override public void onError(int error) {
            if (owner == recognizer) fail(errorCode(error));
        }

        @Override public void onReadyForSpeech(Bundle params) {}
        @Override public void onBeginningOfSpeech() {}
        @Override public void onRmsChanged(float rms) {}
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onEvent(int type, Bundle params) {}
    }
}
