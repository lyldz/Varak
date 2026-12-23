package io.github.lyldz.varak;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.util.Calendar;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/** Schedules a local reading reminder on selected weekdays and local time. */
public final class ReadingReminderWorker extends Worker {
    private static final String PREFS = "varak_reading_reminder";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_TIME = "time";
    private static final String KEY_DAYS = "days";
    private static final String UNIQUE_WORK = "varak_reading_reminder";

    public ReadingReminderWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (prefs.getBoolean(KEY_ENABLED, false) && VarakNotifications.canPost(ctx)) {
            VarakNotifications.showReadingReminder(ctx);
        }
        scheduleNext(ctx, ExistingWorkPolicy.APPEND_OR_REPLACE, true);
        return Result.success();
    }

    public static void configure(Context ctx, boolean enabled, String time, String days) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putString(KEY_TIME, time == null ? "20:00" : time)
            .putString(KEY_DAYS, days == null ? "1,2,3,4,5,6,7" : days)
            .apply();
        if (enabled) scheduleNext(ctx, ExistingWorkPolicy.REPLACE, false);
        else WorkManager.getInstance(ctx).cancelUniqueWork(UNIQUE_WORK);
    }

    public static void restoreSchedule(Context ctx) {
        scheduleNext(ctx, ExistingWorkPolicy.KEEP, false);
    }

    private static void scheduleNext(Context ctx, ExistingWorkPolicy policy, boolean skipJustShown) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, false)) {
            WorkManager.getInstance(ctx).cancelUniqueWork(UNIQUE_WORK);
            return;
        }
        long delay = nextDelayMillis(prefs.getString(KEY_TIME, "20:00"), prefs.getString(KEY_DAYS, "1,2,3,4,5,6,7"), skipJustShown);
        if (delay < 0) {
            WorkManager.getInstance(ctx).cancelUniqueWork(UNIQUE_WORK);
            return;
        }
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(ReadingReminderWorker.class)
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .build();
        WorkManager.getInstance(ctx).enqueueUniqueWork(UNIQUE_WORK, policy, request);
    }

    private static long nextDelayMillis(String time, String days, boolean skipJustShown) {
        int hour, minute;
        try {
            String[] parts = time.split(":");
            hour = Integer.parseInt(parts[0]);
            minute = Integer.parseInt(parts[1]);
            if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return -1;
        } catch (Exception e) { return -1; }

        Set<Integer> selected = new HashSet<>();
        try {
            for (String part : days.split(",")) {
                int day = Integer.parseInt(part.trim());
                if (day >= 1 && day <= 7) selected.add(day);
            }
        } catch (Exception ignored) {}
        if (selected.isEmpty()) return -1;

        Calendar now = Calendar.getInstance();
        long nowMs = now.getTimeInMillis();
        for (int offset = 0; offset <= 7; offset++) {
            Calendar target = (Calendar) now.clone();
            target.add(Calendar.DAY_OF_YEAR, offset);
            target.set(Calendar.HOUR_OF_DAY, hour);
            target.set(Calendar.MINUTE, minute);
            target.set(Calendar.SECOND, 0);
            target.set(Calendar.MILLISECOND, 0);
            int isoDay = (target.get(Calendar.DAY_OF_WEEK) + 5) % 7 + 1;
            long targetMs = target.getTimeInMillis();
            if (!selected.contains(isoDay)) continue;
            if (targetMs >= nowMs && (!skipJustShown || targetMs - nowMs > 60_000)) return Math.max(1000, targetMs - nowMs);
            if (!skipJustShown && offset == 0 && nowMs - targetMs < 60_000) return 10_000;
        }
        return -1;
    }
}
