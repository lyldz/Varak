package io.github.lyldz.varak;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.IBinder;
import android.speech.tts.TextToSpeech;

import androidx.core.content.ContextCompat;
import androidx.webkit.JavaScriptReplyProxy;

import org.json.JSONException;
import org.json.JSONObject;

final class TtsPlaybackBridge {
    private static final int MAX_BASE64 = ((TtsPlaybackService.MAX_WAV + 2) / 3) * 4;

    interface EventSink { void send(JSONObject event); }

    private final Context context;
    private final EventSink events;
    private TtsPlaybackService service;
    private ServiceConnection connection;
    private String owner;
    private long lastRequest;

    TtsPlaybackBridge(Context context, EventSink events) {
        this.context = context;
        this.events = events;
    }

    void receive(String raw, JavaScriptReplyProxy reply) {
        if (raw == null || raw.length() > MAX_BASE64 + 256) return;
        try {
            JSONObject data = new JSONObject(raw);
            int id = data.optInt("id", 0);
            if (id <= 0) return;
            String op = data.optString("op");
            if ("wipe".equals(op)) {
                close();
                respond(reply, id, TtsPlaybackService.clearCache(context));
                return;
            }
            String session = data.optString("session");
            if (!session.matches("[a-z0-9]{1,48}")) { respond(reply, id, false); return; }
            if ("open".equals(op)) { open(session, id, reply); return; }
            if (!session.equals(owner)) { respond(reply, id, false); return; }
            if ("close".equals(op)) {
                close();
                respond(reply, id, true);
                return;
            }
            if (service == null || id <= lastRequest) { respond(reply, id, false); return; }
            lastRequest = id;
            int track = data.optInt("track", 0);
            float rate = (float) data.optDouble("rate", 1);
            boolean validRate = rate >= 0.5f && rate <= 2f;
            boolean ok = true;
            switch (op) {
                case "wav":
                    String encoded = data.optString("audio");
                    ok = track > 0 && validRate && encoded.length() >= 60 && encoded.length() <= MAX_BASE64
                        && service.playWav(track, encoded, rate, data.optBoolean("wordProgress"),
                            data.optLong("chapterOffset", 0), data.optLong("chapterDuration", 0));
                    break;
                case "chapter":
                    service.updateChapter(track, data.optLong("chapterOffset", 0), data.optLong("chapterDuration", 0));
                    break;
                case "speak":
                    String text = data.optString("text");
                    ok = track > 0 && validRate && !text.trim().isEmpty() && text.length() <= TextToSpeech.getMaxSpeechInputLength()
                        && service.speak(track, text, rate);
                    break;
                case "meta":
                    ok = service.setMeta(data.optString("title"), data.optString("artist"),
                        data.has("cover") ? data.optString("cover") : null);
                    break;
                case "discard": service.discard(track); break;
                case "pause": service.pause(false); break;
                case "resume": service.resume(); break;
                case "rate": if (validRate) service.setRate(rate); else ok = false; break;
                default: ok = false;
            }
            respond(reply, id, ok);
        } catch (JSONException ignored) {
            // Invalid inputs have no side effects and their contents are never logged.
        }
    }

    private void open(String token, int id, JavaScriptReplyProxy reply) {
        if (owner != null) { respond(reply, id, false); return; }
        owner = token;
        lastRequest = id;
        Intent intent = new Intent(context, TtsPlaybackService.class).setAction(TtsPlaybackService.OPEN);
        ServiceConnection requested = new ServiceConnection() {
            @Override public void onServiceConnected(ComponentName name, IBinder binder) {
                if (connection != this || !token.equals(owner)) return;
                service = ((TtsPlaybackService.LocalBinder) binder).service();
                boolean ok = service.open((type, track, first, second, terminal) -> send(token, type, track, first, second, terminal));
                respond(reply, id, ok);
                if (!ok) close();
            }

            @Override public void onServiceDisconnected(ComponentName name) {
                if (connection != this) return;
                close();
                send(token, "closed", 0, 0L, 0L, false);
            }
        };
        try {
            ContextCompat.startForegroundService(context, intent);
            if (context.bindService(intent, requested, Context.BIND_AUTO_CREATE)) {
                connection = requested;
                return;
            }
        } catch (RuntimeException ignored) {}
        close();
        respond(reply, id, false);
    }

    private void send(String token, String type, int track, long first, long second, boolean terminal) {
        try {
            JSONObject event = new JSONObject().put("session", token).put("type", type).put("track", track);
            if ("listening".equals(type)) event.put("listenedMs", first).put("at", second).put("terminal", terminal);
            else if ("range".equals(type)) event.put("start", first).put("end", second);
            else if ("progress".equals(type)) event.put("position", first).put("duration", second);
            // Service shutdown emits synchronously, so release the binding after its stack unwinds.
            if ("closed".equals(type) && token.equals(owner)) {
                new android.os.Handler(context.getMainLooper()).post(() -> { if (token.equals(owner)) close(); });
            }
            events.send(event);
        } catch (JSONException ignored) {}
    }

    void close() {
        owner = null;
        if (service != null) { service.close(false); service = null; }
        if (connection != null) {
            context.unbindService(connection);
            connection = null;
        }
        context.stopService(new Intent(context, TtsPlaybackService.class));
    }

    private static void respond(JavaScriptReplyProxy reply, int id, boolean ok) {
        try { reply.postMessage(new JSONObject().put("id", id).put("ok", ok).toString()); }
        catch (JSONException | IllegalStateException ignored) {}
    }
}
