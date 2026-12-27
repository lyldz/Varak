package io.github.lyldz.varak;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.util.Base64;

import androidx.webkit.JavaScriptReplyProxy;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/** Gemini örnek sesi (Atölye → Örnek Dinle) için kısa WAV çalar. */
final class TtsSamplePlayer {
    private static final int MAX_WAV = 8 * 1024 * 1024;
    private static final int MAX_BASE64 = ((MAX_WAV + 2) / 3) * 4;

    interface EventSink { void send(JSONObject event); }

    private final File directory;
    private final EventSink events;
    private MediaPlayer player;

    TtsSamplePlayer(Context context, EventSink events) {
        this.directory = new File(context.getCacheDir(), "tts");
        this.events = events;
    }

    void receive(String raw, JavaScriptReplyProxy reply) {
        if (raw == null || raw.length() > MAX_BASE64 + 256) return;
        try {
            JSONObject data = new JSONObject(raw);
            int id = data.optInt("id", 0);
            if (id <= 0) return;
            String op = data.optString("op");
            if ("play".equals(op)) play(id, data.optString("audio"), (float) data.optDouble("rate", 1), reply);
            else respond(reply, id, ("stop".equals(op) || "wipe".equals(op)) && release());
        } catch (JSONException ignored) {
            // Geçersiz girdinin yan etkisi yoktur; içeriği loglanmaz.
        }
    }

    private void play(int id, String encoded, float rate, JavaScriptReplyProxy reply) {
        release();
        if (!(rate >= 0.5f && rate <= 2f) || encoded.length() > MAX_BASE64) { respond(reply, id, false); return; }
        try {
            byte[] wav = Base64.decode(encoded, Base64.NO_WRAP);
            if (!isWav(wav) || (!directory.isDirectory() && !directory.mkdirs())) { respond(reply, id, false); return; }
            File clip = new File(directory, "sample.wav");
            try (FileOutputStream out = new FileOutputStream(clip)) { out.write(wav); }
            MediaPlayer media = new MediaPlayer();
            player = media;
            media.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
            media.setDataSource(clip.getPath());
            media.setOnPreparedListener(ready -> {
                if (player != ready) return;
                try {
                    ready.setPlaybackParams(new PlaybackParams().setSpeed(rate).setPitch(1f));
                    ready.start();
                    respond(reply, id, true);
                } catch (RuntimeException e) {
                    release();
                    respond(reply, id, false);
                }
            });
            media.setOnCompletionListener(done -> finish(done, "ended", id));
            media.setOnErrorListener((failed, what, extra) -> { finish(failed, "error", id); return true; });
            media.prepareAsync();
        } catch (IOException | RuntimeException e) {
            release();
            respond(reply, id, false);
        }
    }

    private static boolean isWav(byte[] bytes) {
        return bytes.length > 44 && bytes.length <= MAX_WAV
            && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
            && bytes[8] == 'W' && bytes[9] == 'A' && bytes[10] == 'V' && bytes[11] == 'E';
    }

    private void finish(MediaPlayer media, String type, int id) {
        if (player != media) return;
        release();
        try { events.send(new JSONObject().put("type", type).put("id", id)); }
        catch (JSONException ignored) {}
    }

    /** Çaları bırakır ve ses dosyalarını siler. */
    boolean release() {
        if (player != null) { player.release(); player = null; }
        if (!directory.exists()) return true;
        File[] clips = directory.listFiles();
        if (clips == null) return false;
        boolean removed = true;
        for (File clip : clips) removed &= clip.delete();
        return removed && directory.delete();
    }

    private static void respond(JavaScriptReplyProxy reply, int id, boolean ok) {
        try { reply.postMessage(new JSONObject().put("id", id).put("ok", ok).toString()); }
        catch (JSONException | IllegalStateException ignored) {}
    }
}
