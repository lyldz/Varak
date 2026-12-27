package io.github.lyldz.varak;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Arka planda periyodik olarak version.json dosyasını kontrol eder;
 * yeni sürüm varsa ve daha önce bildirilmediyse Varak güncelleme bildirimi gösterir.
 */
public class UpdateCheckWorker extends Worker {
    public static final String PREFS_NAME = "varak_update_prefs";
    public static final String KEY_ENABLED = "upd_notif_enabled";
    public static final String KEY_LAST_NOTIFIED = "last_notified_version";
    private static final String UPD_URL = "https://raw.githubusercontent.com/lyldz/Varak/main/version.json";

    public UpdateCheckWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!sp.getBoolean(KEY_ENABLED, true)) return Result.success();
        if (!VarakNotifications.canPost(ctx)) return Result.success();

        HttpURLConnection conn = null;
        try {
            URL url = new URL(UPD_URL + "?t=" + System.currentTimeMillis());
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(15000);
            conn.setUseCaches(false);
            if (conn.getResponseCode() != 200) return Result.retry();

            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }
            JSONObject obj = new JSONObject(sb.toString());
            String remoteVer = obj.optString("version", "").trim();
            if (remoteVer.isEmpty()) return Result.success();

            String currentVer = getInstalledVersion(ctx);
            if (cmpVer(remoteVer, currentVer) <= 0) {
                clearInstalledUpdateNotification(ctx);
                return Result.success();
            }

            String lastNotified = sp.getString(KEY_LAST_NOTIFIED, "");
            if (cmpVer(remoteVer, lastNotified) <= 0) return Result.success();

            StringBuilder notes = new StringBuilder();
            JSONArray arr = obj.optJSONArray("notes");
            if (arr != null) {
                int lim = Math.min(arr.length(), 4);
                for (int i = 0; i < lim; i++) {
                    String item = arr.optString(i, "").trim();
                    if (!item.isEmpty()) {
                        if (notes.length() > 0) notes.append("\n");
                        notes.append("• ").append(item);
                    }
                }
            }

            VarakNotifications.showUpdateAvailable(ctx, remoteVer, notes.toString());
            sp.edit().putString(KEY_LAST_NOTIFIED, remoteVer).apply();
            return Result.success();
        } catch (Exception e) {
            return Result.retry();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    static void clearInstalledUpdateNotification(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String last = sp.getString(KEY_LAST_NOTIFIED, "");
        if (!last.isEmpty() && cmpVer(last, getInstalledVersion(ctx)) <= 0) {
            VarakNotifications.cancelUpdateAvailable(ctx);
        }
    }

    static String getInstalledVersion(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return pi.versionName != null ? pi.versionName : "";
        } catch (Exception e) {
            return "";
        }
    }

    static int cmpVer(String a, String b) {
        String[] pa = versionParts(a);
        String[] pb = versionParts(b);
        int len = Math.max(pa.length, pb.length);
        for (int i = 0; i < len; i++) {
            int va = i < pa.length ? parseIntSafe(pa[i]) : 0;
            int vb = i < pb.length ? parseIntSafe(pb[i]) : 0;
            if (va != vb) return va - vb;
        }
        return 0;
    }

    private static String[] versionParts(String version) {
        return (version == null ? "" : version.trim().replaceFirst("^[vV]", "")).split("-", 2)[0].split("\\.");
    }

    private static int parseIntSafe(String s) {
        try { return Integer.parseInt(s.replaceAll("[^0-9]", "")); }
        catch (Exception e) { return 0; }
    }
}
