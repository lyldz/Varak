package io.github.lyldz.varak;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Base64;

import androidx.webkit.JavaScriptReplyProxy;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Kısa Gemini WAV'ı çalar (Atölye → Örnek Dinle ve Varak Dinle). Geçici ses odağı alır; ön plan servisi yoktur.
 * Bütün çağrılar ana iş parçacığındadır.
 */
final class TtsSamplePlayer {
    private static final int MAX_WAV = 8 * 1024 * 1024;
    private static final int MAX_BASE64 = ((MAX_WAV + 2) / 3) * 4;

    interface EventSink { void send(JSONObject event); }

    private final Context appContext;
    private final File directory;
    private final EventSink events;
    private static final int FOCUS_LINGER_MS = 2000; // parçalar arasında başka sesin araya girmesini önler
    private static final AudioAttributes ATTRIBUTES = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    private static final AudioAttributes HAPTIC_AUDIO_ATTRIBUTES = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();

    private final AudioManager audioManager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable abandonFocus = this::abandonFocus;
    private final AudioManager.OnAudioFocusChangeListener focusListener = change -> {
        if (change < 0) stop();
    };
    private AudioFocusRequest focusRequest;
    private MediaPlayer player;
    private int playingId;

    TtsSamplePlayer(Context context, EventSink events) {
        this.appContext = context.getApplicationContext();
        this.directory = new File(context.getCacheDir(), "tts");
        this.events = events;
        this.audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
    }

    void receive(String raw, JavaScriptReplyProxy reply) {
        if (raw == null || raw.length() > MAX_BASE64 + 256) return;
        try {
            JSONObject data = new JSONObject(raw);
            int id = data.optInt("id", 0);
            if (id <= 0) return;
            String op = data.optString("op");
            if ("play".equals(op)) play(id, data.optString("audio"), (float) data.optDouble("rate", 1), reply);
            else if ("haptic".equals(op)) respond(reply, id, triggerHaptic());
            else respond(reply, id, ("stop".equals(op) || "wipe".equals(op)) && release());
        } catch (JSONException ignored) {
            // Geçersiz girdinin yan etkisi yoktur; içeriği loglanmaz.
        }
    }

    /** Varak Dinle asıl cevap sesi başladığında (ve menü testinde) anlık, belirgin dokunsal geri bildirim. */
    @SuppressWarnings("deprecation")
    private boolean triggerHaptic() {
        try {
            Vibrator vibrator = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) appContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) {
                    Vibrator def = vm.getDefaultVibrator();
                    if (def != null && def.hasVibrator()) vibrator = def;
                }
            }
            if (vibrator == null) {
                Vibrator legacy = (Vibrator) appContext.getSystemService(Context.VIBRATOR_SERVICE);
                if (legacy != null && legacy.hasVibrator()) vibrator = legacy;
            }
            if (vibrator == null || !vibrator.hasVibrator()) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                int amp = vibrator.hasAmplitudeControl() ? 220 : VibrationEffect.DEFAULT_AMPLITUDE;
                VibrationEffect effect = VibrationEffect.createOneShot(45L, amp);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    VibrationAttributes attrs = new VibrationAttributes.Builder()
                        .setUsage(VibrationAttributes.USAGE_MEDIA)
                        .build();
                    try {
                        vibrator.vibrate(effect, attrs);
                    } catch (RuntimeException fallback) {
                        vibrator.vibrate(effect, HAPTIC_AUDIO_ATTRIBUTES);
                    }
                } else {
                    vibrator.vibrate(effect, HAPTIC_AUDIO_ATTRIBUTES);
                }
            } else {
                vibrator.vibrate(45L, HAPTIC_AUDIO_ATTRIBUTES);
            }
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private void play(int id, String encoded, float rate, JavaScriptReplyProxy reply) {
        dropClip();
        if (!(rate >= 0.5f && rate <= 2f) || encoded.length() > MAX_BASE64) { respond(reply, id, false); return; }
        try {
            byte[] wav = Base64.decode(encoded, Base64.NO_WRAP);
            if (!isWav(wav) || (!directory.isDirectory() && !directory.mkdirs()) || !requestFocus()) {
                release(); respond(reply, id, false); return;
            }
            File clip = new File(directory, "sample.wav");
            try (FileOutputStream out = new FileOutputStream(clip)) { out.write(wav); }
            MediaPlayer media = new MediaPlayer();
            player = media;
            playingId = id;
            media.setAudioAttributes(ATTRIBUTES);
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
        dropClip();
        handler.postDelayed(abandonFocus, FOCUS_LINGER_MS);
        try { events.send(new JSONObject().put("type", type).put("id", id)); }
        catch (JSONException ignored) {}
    }

    /** Arka plana geçiş ya da odak kaybı: çalmayı keser ve bekleyen tarafı haberdar eder. */
    void stop() {
        int interrupted = player == null ? 0 : playingId;
        release();
        if (interrupted == 0) return;
        try { events.send(new JSONObject().put("type", "ended").put("id", interrupted).put("interrupted", true)); }
        catch (JSONException ignored) {}
    }

    private boolean requestFocus() {
        handler.removeCallbacks(abandonFocus);
        if (audioManager == null) return true;
        int result;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (focusRequest == null) {
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(ATTRIBUTES).setOnAudioFocusChangeListener(focusListener, handler).build();
            }
            result = audioManager.requestAudioFocus(focusRequest);
        } else {
            result = audioManager.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
        }
        return result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void abandonFocus() {
        handler.removeCallbacks(abandonFocus);
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (focusRequest != null) audioManager.abandonAudioFocusRequest(focusRequest);
        } else {
            audioManager.abandonAudioFocus(focusListener);
        }
    }

    /** Çaları ve ses odağını bırakır, ses dosyalarını siler. */
    boolean release() {
        abandonFocus();
        return dropClip();
    }

    private boolean dropClip() {
        if (player != null) { player.release(); player = null; }
        playingId = 0;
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
