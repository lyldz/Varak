package io.github.lyldz.varak;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.os.Binder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import android.util.Base64;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.media.session.MediaButtonReceiver;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Locale;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

public final class TtsPlaybackService extends Service {
    static final String OPEN = "varak.tts.OPEN";
    private static final String PREVIOUS = "varak.tts.PREVIOUS", NEXT = "varak.tts.NEXT",
        TOGGLE = "varak.tts.TOGGLE", CLOSE = "varak.tts.CLOSE";
    private static final int NOTICE = 4401;
    static final int MAX_WAV = 8 * 1024 * 1024;
    private static final int MAX_COVER_BASE64 = 256 * 1024;
    // Keep both MediaMetadata artwork keys within the Binder transaction budget.
    private static final int MAX_COVER_SIZE = 320;
    private static final long WAIT_MS = 45_000;
    private static final Object CACHE_LOCK = new Object();
    private static TtsPlaybackService live;

    interface Events { void send(String type, int track, long first, long second, boolean terminal); }
    final class LocalBinder extends Binder {
        TtsPlaybackService service() { return TtsPlaybackService.this; }
    }

    // MediaSession's explicit, private receiver never starts playback on its own.
    public static final class ButtonReceiver extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction()) && live != null && live.foreground) {
                MediaButtonReceiver.handleIntent(live.session, intent);
            }
        }
    }

    private static final class Track {
        final int id;
        final String text;
        boolean wordProgress;
        volatile boolean cancelled;
        int offset;
        long listeningSince = -1;
        long listenedMs;
        int lastPosition;
        Track(int id, String text) { this.id = id; this.text = text; }
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ThreadPoolExecutor wavWriter = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(1));
    private final Runnable timeout = () -> close(true);
    private final Runnable listeningTick = new Runnable() {
        @Override public void run() {
            if (track == null || track.listeningSince < 0) return;
            reportListening(false);
            publishPlaybackState();
            main.postDelayed(this, 1000);
        }
    };
    private final Runnable wordTick = new Runnable() {
        @Override public void run() {
            if (track == null || !track.wordProgress || !playing || player == null || events == null) return;
            events.send("progress", track.id, trackPositionMs(), trackDurationMs(), false);
            main.postDelayed(this, 125);
        }
    };
    private final AudioAttributes speechAudio = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    private final AudioManager.OnAudioFocusChangeListener focusListener = this::focusChanged;
    private final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) pause(false);
        }
    };

    private MediaSessionCompat session;
    private AudioManager audio;
    private AudioFocusRequest focusRequest;
    private PowerManager.WakeLock wake;
    private Events events;
    private Track track;
    private MediaPlayer player;
    private File file;
    private TextToSpeech voice;
    private boolean voiceReady, foreground, focus, paused, playing, prepared, resumeOnFocus;
    private String utterance;
    private long utteranceSequence;
    private float rate = 1f, volume = 1f;
    private String metaTitle = "", metaArtist = "";
    private Bitmap metaCover, fallbackCover;
    private long chapterOffset, chapterDuration, chapterPosition;

    @Override public void onCreate() {
        super.onCreate();
        live = this;
        clearCache(this);
        Drawable logo = ContextCompat.getDrawable(this, R.drawable.ic_stat_varak);
        if (logo != null) {
            fallbackCover = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888);
            logo.setBounds(0, 0, 96, 96);
            logo.draw(new Canvas(fallbackCover));
        }
        audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
        if (power != null) {
            wake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":tts");
            wake.setReferenceCounted(false);
        }
        if (Build.VERSION.SDK_INT >= 26) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(speechAudio).setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener(focusListener, main).build();
        }
        VarakNotifications.ensureChannels(this);
        ComponentName receiver = new ComponentName(this, ButtonReceiver.class);
        session = new MediaSessionCompat(this, "VarakTts", receiver, null);
        session.setMetadata(new MediaMetadataCompat.Builder().putString(MediaMetadataCompat.METADATA_KEY_TITLE, "Varak · Sesli Okuma").build());
        session.setCallback(new MediaSessionCompat.Callback() {
            @Override public void onPlay() { resume(); }
            @Override public void onPause() { pause(false); }
            @Override public void onSkipToPrevious() { emit("previous", 0); }
            @Override public void onSkipToNext() { emit("next", 0); }
            @Override public void onStop() { close(true); }
        });
        ContextCompat.registerReceiver(this, noisy, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override public IBinder onBind(Intent intent) { return new LocalBinder(); }

    boolean open(Events listener) {
        events = listener;
        if (foreground) return true;
        try {
            paused = false;
            session.setActive(true);
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTICE, notification());
            foreground = true;
            holdWake();
            waitForTrack();
            publish();
            return true;
        } catch (RuntimeException e) {
            close(false);
            return false;
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (OPEN.equals(action)) {
            // Binding and delivery of the start command may happen in either order.
            if (!foreground) open(events);
        } else if (!foreground) stopSelf();
        else if (PREVIOUS.equals(action)) emit("previous", 0);
        else if (NEXT.equals(action)) emit("next", 0);
        else if (TOGGLE.equals(action)) { if (paused) resume(); else pause(false); }
        else if (CLOSE.equals(action)) close(true);
        return START_NOT_STICKY;
    }

    boolean setMeta(String title, String artist, String cover) {
        metaTitle = boundedMetadata(title);
        metaArtist = boundedMetadata(artist);
        if (cover != null) metaCover = decodeCover(cover);
        publish();
        return true;
    }

    private static String boundedMetadata(String value) {
        String label = value == null ? "" : value.trim();
        return label.substring(0, Math.min(label.length(), 512));
    }

    private static Bitmap decodeCover(String encoded) {
        if (encoded.isEmpty() || encoded.length() > MAX_COVER_BASE64) return null;
        try {
            byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
            int maxDimension = Math.max(options.outWidth, options.outHeight);
            if (!"image/jpeg".equals(options.outMimeType) || options.outWidth < 1 || options.outHeight < 1
                    || maxDimension > 4096) return null;
            options.inSampleSize = 1;
            while (maxDimension > options.inSampleSize * MAX_COVER_SIZE) options.inSampleSize *= 2;
            options.inJustDecodeBounds = false;
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        } catch (IllegalArgumentException ignored) { return null; }
    }

    private Bitmap artwork() { return metaCover != null ? metaCover : fallbackCover; }

    private long trackDurationMs() {
        if (track != null && track.text != null) {
            double charsPerSecond = 14.0 * Math.max(0.5f, rate);
            return Math.max(1000L, (long) Math.ceil(track.text.length() / charsPerSecond * 1000.0));
        }
        if (player != null && prepared) {
            try {
                int duration = player.getDuration();
                if (duration > 0) return duration;
            } catch (IllegalStateException ignored) {}
        }
        return 0L;
    }

    private long trackPositionMs() {
        if (track == null) return 0L;
        long position;
        if (track.text != null) {
            position = track.listenedMs + (track.listeningSince >= 0
                ? Math.max(0L, SystemClock.uptimeMillis() - track.listeningSince) : 0L);
        } else if (player != null && prepared) {
            try { position = Math.max(0L, player.getCurrentPosition()); }
            catch (IllegalStateException ignored) { position = track.listenedMs; }
        } else position = track.listenedMs;
        long duration = trackDurationMs();
        return duration > 0 ? Math.min(Math.max(0L, position), duration) : Math.max(0L, position);
    }

    boolean playWav(int id, String encoded, float speed, boolean wordProgress, long offset, long duration) {
        if (!foreground) return false;
        Track next = replaceTrack(id, null, speed, offset, duration);
        next.wordProgress = wordProgress;
        if (paused) emit("paused", id);
        wavWriter.execute(() -> {
            File staged = null;
            try {
                byte[] data = Base64.decode(encoded, Base64.NO_WRAP);
                if (!isWav(data)) throw new IOException("wav");
                synchronized (CACHE_LOCK) {
                    if (next.cancelled) return;
                    File dir = cacheDirectory(this);
                    if (!dir.isDirectory() && !dir.mkdir()) throw new IOException("directory");
                    staged = File.createTempFile("clip-", ".wav", dir);
                    try (FileOutputStream out = new FileOutputStream(staged)) { out.write(data); }
                }
            } catch (IOException | IllegalArgumentException e) {
                if (staged != null) staged.delete();
                main.post(() -> complete(next, false));
                return;
            }
            File ready = staged;
            main.post(() -> preparePlayer(next, ready));
        });
        return true;
    }

    private static boolean isWav(byte[] bytes) {
        return bytes.length > 44 && bytes.length <= MAX_WAV
            && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
            && bytes[8] == 'W' && bytes[9] == 'A' && bytes[10] == 'V' && bytes[11] == 'E';
    }

    private void preparePlayer(Track next, File ready) {
        if (track != next) { ready.delete(); return; }
        file = ready;
        try {
            MediaPlayer media = new MediaPlayer();
            player = media;
            media.setAudioAttributes(speechAudio);
            media.setDataSource(ready.getPath());
            media.setOnPreparedListener(ignored -> {
                if (track != next) return;
                prepared = true;
                if (!paused) startTrack();
            });
            media.setOnCompletionListener(ignored -> complete(next, true));
            media.setOnErrorListener((ignored, what, extra) -> { complete(next, false); return true; });
            media.prepareAsync();
        } catch (IOException | RuntimeException e) { complete(next, false); }
    }

    boolean speak(int id, String text, float speed) {
        if (!foreground) return false;
        Track next = replaceTrack(id, text, speed, 0, 0);
        if (paused) emit("paused", id);
        if (voice == null) {
            voice = new TextToSpeech(this, status -> main.post(() -> {
                if (voice == null) return;
                voiceReady = status == TextToSpeech.SUCCESS;
                if (voiceReady) {
                    int language = voice.setLanguage(Locale.forLanguageTag("tr-TR"));
                    if (language < TextToSpeech.LANG_AVAILABLE) language = voice.setLanguage(Locale.getDefault());
                    if (language < TextToSpeech.LANG_AVAILABLE) language = voice.setLanguage(Locale.ENGLISH);
                    voiceReady = language >= TextToSpeech.LANG_AVAILABLE;
                }
                if (voiceReady) {
                    voice.setAudioAttributes(speechAudio);
                    voice.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String id) { main.post(() -> {
                            if (id.equals(utterance) && track != null) started();
                        }); }
                        @Override public void onDone(String id) { finishUtterance(id, true); }
                        @Override public void onError(String id) { finishUtterance(id, false); }
                        @Override public void onStop(String id, boolean interrupted) { finishUtterance(id, false); }
                        @Override public void onRangeStart(String id, int start, int end, int frame) {
                            main.post(() -> {
                                if (!id.equals(utterance) || track == null) return;
                                track.offset = utteranceOffset + start;
                                if (playing && events != null) {
                                    events.send("range", track.id, track.offset, utteranceOffset + end, false);
                                }
                            });
                        }
                    });
                } else {
                    voice.shutdown();
                    voice = null;
                }
                if (track != null && track.text != null) {
                    if (!voiceReady) complete(track, false);
                    else if (!paused) startTrack();
                }
            }));
        } else if (voiceReady && track == next && !paused) startTrack();
        return true;
    }

    private int utteranceOffset;

    private void finishUtterance(String id, boolean ok) {
        main.post(() -> { if (id.equals(utterance) && track != null) complete(track, ok); });
    }

    private Track replaceTrack(int id, String text, float speed, long offset, long duration) {
        clearTrack();
        track = new Track(id, text);
        chapterDuration = validChapter(offset, duration) ? duration : 0;
        chapterOffset = chapterPosition = chapterDuration > 0 ? offset : 0;
        rate = speed;
        if (!paused) holdWake();
        waitForTrack();
        publish();
        return track;
    }

    private static boolean validChapter(long offset, long duration) {
        return offset >= 0 && duration > offset && duration <= Integer.MAX_VALUE;
    }

    void updateChapter(int trackId, long offset, long duration) {
        if (track == null || track.id != trackId || chapterDuration == 0
                || !validChapter(offset, duration)
                || (chapterDuration == duration && chapterOffset == offset)) return;
        chapterOffset = offset;
        chapterDuration = duration;
        publish();
    }

    private void startTrack() {
        Track current = track;
        if (current == null || paused || (!prepared && !(current.text != null && voiceReady))) return;
        if (!claimFocus()) { complete(current, false); return; }
        try {
            if (current.text != null) {
                utteranceOffset = Math.min(current.offset, current.text.length() - 1);
                utterance = Long.toString(++utteranceSequence);
                voice.setSpeechRate(rate);
                if (voice.speak(current.text.substring(utteranceOffset), TextToSpeech.QUEUE_FLUSH, null, utterance) == TextToSpeech.ERROR) {
                    complete(current, false);
                }
            } else {
                player.setVolume(volume, volume);
                player.setPlaybackParams(new PlaybackParams().setSpeed(rate).setPitch(1f));
                player.start();
                started();
            }
        } catch (RuntimeException e) { complete(current, false); }
    }

    private boolean claimFocus() {
        if (focus) return true;
        if (audio == null) return false;
        int result = Build.VERSION.SDK_INT >= 26 ? audio.requestAudioFocus(focusRequest)
            : audio.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        focus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        return focus;
    }

    private void releaseFocus() {
        if (!focus || audio == null) return;
        focus = false;
        if (Build.VERSION.SDK_INT >= 26) audio.abandonAudioFocusRequest(focusRequest);
        else audio.abandonAudioFocus(focusListener);
    }

    private void focusChanged(int change) {
        if (!foreground || !focus) return;
        if (change == AudioManager.AUDIOFOCUS_LOSS) pause(false);
        else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) pause(true);
        else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            if (player != null && playing) setVolume(0.2f);
            else pause(true);
        } else if (change == AudioManager.AUDIOFOCUS_GAIN) {
            setVolume(1f);
            if (resumeOnFocus) resume();
        }
    }

    private void setVolume(float value) {
        volume = value;
        if (player != null && prepared) {
            try { player.setVolume(value, value); }
            catch (IllegalStateException ignored) {}
        }
    }

    private void started() {
        if (track == null || paused) return;
        main.removeCallbacks(timeout);
        playing = true;
        if (track.listeningSince < 0) {
            track.listeningSince = SystemClock.uptimeMillis();
            if (player != null) track.lastPosition = player.getCurrentPosition();
            main.postDelayed(listeningTick, 1000);
        }
        emit("playing", track.id);
        if (track.wordProgress) {
            main.removeCallbacks(wordTick);
            wordTick.run();
        }
        publish();
    }

    void pause(boolean transientLoss) {
        if (!foreground) return;
        resumeOnFocus = transientLoss && (!paused || resumeOnFocus);
        paused = true;
        playing = false;
        main.removeCallbacks(wordTick);
        stopListening(false);
        if (player != null && prepared) {
            try { player.pause(); }
            catch (IllegalStateException ignored) {}
        }
        stopUtterance();
        if (!transientLoss) releaseFocus();
        releaseWake();
        main.removeCallbacks(timeout);
        if (track != null) emit("paused", track.id);
        publish();
    }

    void resume() {
        if (!foreground || !paused) return;
        paused = false;
        resumeOnFocus = false;
        volume = 1f;
        holdWake();
        waitForTrack();
        startTrack();
        publish();
    }

    void setRate(float speed) {
        if (rate == speed) return;
        if (track != null && track.listeningSince >= 0) {
            if (track.text != null) stopListening(false);
            else reportListening(false);
        }
        rate = speed;
        if (!playing || track == null) return;
        if (track.text != null) {
            stopUtterance();
            waitForTrack();
            startTrack();
        } else if (player != null && prepared) {
            try { player.setPlaybackParams(new PlaybackParams().setSpeed(rate).setPitch(1f)); }
            catch (RuntimeException e) { complete(track, false); }
            publishPlaybackState();
        }
    }

    void discard(int trackId) {
        if (track == null || track.id != trackId) return;
        clearTrack();
        waitForTrack();
        publish();
    }

    private void stopUtterance() {
        if (utterance == null) return;
        utterance = null;
        if (voice != null) voice.stop();
    }

    private void clearTrack() {
        main.removeCallbacks(wordTick);
        if (chapterDuration > 0 && track != null) chapterPosition = chapterOffset + trackPositionMs();
        stopListening(true);
        if (track != null) track.cancelled = true;
        track = null;
        wavWriter.getQueue().clear();
        stopUtterance();
        if (player != null) { player.release(); player = null; }
        if (file != null) { file.delete(); file = null; }
        playing = prepared = false;
        volume = 1f;
    }

    private void complete(Track done, boolean ok) {
        if (track != done) return;
        clearTrack();
        waitForTrack();
        publish();
        emit(ok ? "ended" : "error", done.id);
    }

    private void emit(String type, int id) {
        if (events != null) events.send(type, id, 0L, 0L, false);
    }

    private void stopListening(boolean terminal) {
        main.removeCallbacks(listeningTick);
        if (track == null) return;
        if (terminal || track.listeningSince >= 0) reportListening(terminal);
        track.listeningSince = -1;
    }

    private void reportListening(boolean terminal) {
        long now = SystemClock.uptimeMillis();
        if (track.listeningSince >= 0) {
            long elapsed = Math.max(0L, now - track.listeningSince);
            if (player != null) {
                try {
                    int position = player.getCurrentPosition();
                    long progressed = (long) ((position - track.lastPosition) / (double) rate);
                    track.lastPosition = position;
                    elapsed = Math.max(0L, Math.min(elapsed, progressed));
                } catch (IllegalStateException ignored) { elapsed = 0L; }
            }
            track.listenedMs += elapsed;
            track.listeningSince = now;
        }
        if (events != null) events.send("listening", track.id, track.listenedMs, System.currentTimeMillis(), terminal);
    }

    private void waitForTrack() {
        main.removeCallbacks(timeout);
        if (!paused) main.postDelayed(timeout, WAIT_MS);
    }

    private void holdWake() { if (wake != null) wake.acquire(10 * 60_000L); }
    private void releaseWake() { if (wake != null && wake.isHeld()) wake.release(); }

    private PendingIntent action(String action, int id) {
        return PendingIntent.getService(this, id, new Intent(this, TtsPlaybackService.class).setAction(action), PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification notification() {
        PendingIntent app = PendingIntent.getActivity(this, NOTICE, new Intent(this, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE);
        String stateText = paused ? "Duraklatıldı" : playing ? "Oynatılıyor" : "Hazırlanıyor";
        String title = metaTitle.isEmpty() ? "Varak · Sesli Okuma" : metaTitle;
        String text = metaArtist.isEmpty() ? stateText : metaArtist + " · " + stateText;
        return new NotificationCompat.Builder(this, VarakNotifications.CH_TTS_PLAYBACK)
            .setSmallIcon(R.drawable.ic_stat_varak).setColor(VarakNotifications.ACCENT_COLOR)
            .setContentTitle(title).setContentText(text).setLargeIcon(artwork())
            .setContentIntent(app).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setSilent(true).setOngoing(true)
            .setStyle(new androidx.media.app.NotificationCompat.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2))
            .addAction(R.drawable.ic_tts_prev, "Önceki", action(PREVIOUS, 1))
            .addAction(paused ? R.drawable.ic_tts_play : R.drawable.ic_tts_pause, paused ? "Oynat" : "Duraklat", action(TOGGLE, 2))
            .addAction(R.drawable.ic_tts_next, "Sonraki", action(NEXT, 3))
            .addAction(R.drawable.ic_tts_close, "Kapat", action(CLOSE, 4)).build();
    }

    private void publish() {
        if (!foreground) return;
        String title = metaTitle.isEmpty() ? "Varak · Sesli Okuma" : metaTitle;
        long duration = chapterDuration > 0
            ? Math.max(chapterDuration, track == null ? chapterPosition : chapterOffset + trackDurationMs())
            : trackDurationMs();
        session.setMetadata(new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, metaArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, metaArtist)
            .putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, artwork())
            .putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, artwork())
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, duration)
            .build());
        publishPlaybackState();
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null) {
            try { manager.notify(NOTICE, notification()); } catch (SecurityException ignored) {}
        }
    }

    private void publishPlaybackState() {
        int state = paused ? PlaybackStateCompat.STATE_PAUSED : playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_BUFFERING;
        long position = chapterDuration > 0
            ? (track == null ? chapterPosition : chapterOffset + trackPositionMs())
            : trackPositionMs();
        session.setPlaybackState(new PlaybackStateCompat.Builder().setState(state, position, playing ? rate : 0f)
            .setActions(PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE | PlaybackStateCompat.ACTION_PLAY_PAUSE
                | PlaybackStateCompat.ACTION_SKIP_TO_NEXT | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS | PlaybackStateCompat.ACTION_STOP).build());
    }

    void close(boolean notify) {
        clearTrack();
        if (notify) emit("closed", 0);
        events = null;
        chapterOffset = chapterDuration = chapterPosition = 0;
        metaCover = null;
        metaTitle = metaArtist = "";
        session.setMetadata(null);
        main.removeCallbacks(timeout);
        releaseFocus();
        releaseWake();
        session.setActive(false);
        if (foreground) stopForeground(STOP_FOREGROUND_REMOVE);
        foreground = false;
        clearCache(this);
        stopSelf();
    }

    private static File cacheDirectory(Context ctx) { return new File(ctx.getCacheDir(), "tts"); }

    static boolean clearCache(Context ctx) {
        synchronized (CACHE_LOCK) {
            File dir = cacheDirectory(ctx);
            if (!dir.exists()) return true;
            File[] clips = dir.listFiles();
            if (clips == null) return false;
            boolean removed = true;
            for (File clip : clips) removed &= clip.delete();
            return removed && dir.delete();
        }
    }

    @Override public void onTaskRemoved(Intent rootIntent) { close(true); }

    @Override public void onDestroy() {
        close(false);
        wavWriter.shutdownNow();
        unregisterReceiver(noisy);
        if (voice != null) { voice.shutdown(); voice = null; }
        session.release();
        if (live == this) live = null;
        super.onDestroy();
    }
}
