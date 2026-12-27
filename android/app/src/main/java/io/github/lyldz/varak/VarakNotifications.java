package io.github.lyldz.varak;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

/**
 * Varak native bildirim yardımcısı: güncelleme duyuruları, APK indirme ilerlemesi ve kütüphane bildirimleri.
 */
public final class VarakNotifications {
    public static final String CH_UPDATES = "varak_updates";
    public static final String CH_LIBRARY = "varak_library";
    public static final String CH_REMINDERS = "varak_reading_reminders";
    public static final String CH_TTS_PLAYBACK = "varak_tts_playback";
    public static final String EXTRA_ACTION = "varak_action";
    public static final String ACTION_OPEN_UPDATE = "open_update";

    public static final int ID_UPDATE_AVAILABLE = 4101;
    public static final int ID_UPDATE_DOWNLOAD = 4102;
    public static final int ID_LIBRARY_BASE = 4200;
    public static final int ID_READING_REMINDER = 4301;

    static final int ACCENT_COLOR = 0xFFC45B35; // Konsept C bakır-terakota

    private VarakNotifications() {}

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel upd = new NotificationChannel(
            CH_UPDATES,
            "Uygulama Güncellemeleri",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        upd.setDescription("Varak için yeni sürüm yayınlandığında ve APK indirilirken bildirim gösterir.");
        nm.createNotificationChannel(upd);

        NotificationChannel lib = new NotificationChannel(
            CH_LIBRARY,
            "Kütüphane",
            NotificationManager.IMPORTANCE_LOW
        );
        lib.setDescription("Kütüphaneye yeni kitap eklendiğinde bildirim gösterir.");
        nm.createNotificationChannel(lib);

        NotificationChannel reminders = new NotificationChannel(
            CH_REMINDERS,
            "Okuma Hatırlatmaları",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        reminders.setDescription("Seçtiğin gün ve saatte okuma zamanı bildirimi gösterir.");
        nm.createNotificationChannel(reminders);

        NotificationChannel playback = new NotificationChannel(
            CH_TTS_PLAYBACK, "Sesli Okuma", NotificationManager.IMPORTANCE_LOW
        );
        playback.setShowBadge(false);
        playback.setSound(null, null);
        playback.enableVibration(false);
        nm.createNotificationChannel(playback);
    }

    public static boolean canPost(Context ctx) {
        if (Build.VERSION.SDK_INT >= 33) {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        }
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }

    public static void showUpdateAvailable(Context ctx, String version, String notesText) {
        ensureChannels(ctx);
        if (!canPost(ctx)) return;
        String cleanVer = version == null ? "" : version.replaceFirst("^[vV]", "").trim();
        String title = "Varak v" + cleanVer + " hazır";
        String body = (notesText != null && !notesText.trim().isEmpty())
            ? notesText.trim()
            : "Yeni sürüm indirilebilir durumda. Yenilikleri görmek için dokun.";

        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra(EXTRA_ACTION, ACTION_OPEN_UPDATE);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(ctx, ID_UPDATE_AVAILABLE, open, piFlags);

        Bitmap largeIcon = BitmapFactory.decodeResource(ctx.getResources(), R.mipmap.ic_launcher);

        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_UPDATES)
            .setSmallIcon(R.drawable.ic_stat_varak)
            .setLargeIcon(largeIcon)
            .setColor(ACCENT_COLOR)
            .setContentTitle(title)
            .setContentText(body.split("\n")[0])
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .addAction(R.drawable.ic_stat_varak, "Güncelle", pi);

        try {
            NotificationManagerCompat.from(ctx).notify(ID_UPDATE_AVAILABLE, b.build());
        } catch (SecurityException ignored) {}
    }

    public static void showDownloadProgress(Context ctx, int pct, String msg) {
        ensureChannels(ctx);
        if (!canPost(ctx)) return;
        int p = Math.max(0, Math.min(100, pct));
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_UPDATES)
            .setSmallIcon(R.drawable.ic_stat_varak)
            .setColor(ACCENT_COLOR)
            .setContentTitle("Varak güncelleniyor")
            .setContentText(msg != null && !msg.isEmpty() ? msg : ("İndiriliyor… %" + p))
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setSilent(true)
            .setProgress(100, p, p == 0);
        try {
            NotificationManagerCompat.from(ctx).notify(ID_UPDATE_DOWNLOAD, b.build());
        } catch (SecurityException ignored) {}
    }

    public static void cancelUpdateAvailable(Context ctx) {
        try {
            NotificationManagerCompat.from(ctx).cancel(ID_UPDATE_AVAILABLE);
        } catch (SecurityException ignored) {}
    }

    public static void cancelDownloadProgress(Context ctx) {
        try {
            NotificationManagerCompat.from(ctx).cancel(ID_UPDATE_DOWNLOAD);
        } catch (Exception ignored) {}
    }

    public static void showLibraryNotice(Context ctx, String title, String body) {
        ensureChannels(ctx);
        if (!canPost(ctx)) return;
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(ctx, ID_LIBRARY_BASE, open, piFlags);

        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_LIBRARY)
            .setSmallIcon(R.drawable.ic_stat_varak)
            .setColor(ACCENT_COLOR)
            .setContentTitle(title != null && !title.isEmpty() ? title : "Varak")
            .setContentText(body != null ? body : "")
            .setAutoCancel(true)
            .setContentIntent(pi);
        try {
            NotificationManagerCompat.from(ctx).notify(ID_LIBRARY_BASE, b.build());
        } catch (SecurityException ignored) {}
    }

    public static void showReadingReminder(Context ctx) {
        ensureChannels(ctx);
        if (!canPost(ctx)) return;
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(ctx, ID_READING_REMINDER, open, piFlags);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_REMINDERS)
            .setSmallIcon(R.drawable.ic_stat_varak)
            .setColor(ACCENT_COLOR)
            .setContentTitle("Okuma zamanı")
            .setContentText("Varak'ta birkaç sayfa okumaya ne dersin?")
            .setAutoCancel(true)
            .setContentIntent(pi);
        try {
            NotificationManagerCompat.from(ctx).notify(ID_READING_REMINDER, b.build());
        } catch (SecurityException ignored) {}
    }
}
