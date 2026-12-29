package io.github.lyldz.varak;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;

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
 * Arka planda periyodik olarak version.json manifestini doğrular.
 * - Karşılaştırma sayısal versionCode üzerinden yapılır; ekranda versionName kullanılır.
 * - ETag/If-None-Match ile koşullu istek atar; 304 yanıtı önbellekteki geçerli
 *   manifesti başarılı denetim sayar ve son başarılı denetim zamanını tazeler.
 * - Sistem bildirimi yalnızca doğrulanmış yeni sürüm için ve versionCode başına
 *   bir kez gösterilir.
 * - Kayıtlı sonuç yapısı update-core.js ile aynıdır (last_result_json).
 */
public class UpdateCheckWorker extends Worker {
    public static final String PREFS_NAME = UpdateCheckCore.PREFS_NAME;
    public static final String KEY_ENABLED = UpdateCheckCore.KEY_ENABLED;
    public static final String KEY_LAST_NOTIFIED = UpdateCheckCore.KEY_LAST_NOTIFIED;
    private static final String UPD_URL = UpdateCheckCore.UPD_URL;

    public UpdateCheckWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!sp.getBoolean(KEY_ENABLED, true)) return Result.success();

        int installedCode = getInstalledVersionCode(ctx);
        String installedName = getInstalledVersion(ctx);
        String rawJson = null;
        String etag = sp.getString(UpdateCheckCore.KEY_ETAG, "");
        HttpURLConnection conn = null;
        try {
            URL url = new URL(UPD_URL + "?t=" + System.currentTimeMillis());
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(15000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Accept", "application/json");
            if (etag != null && !etag.isEmpty()) conn.setRequestProperty("If-None-Match", etag);
            int responseCode = conn.getResponseCode();
            if (responseCode == HttpURLConnection.HTTP_NOT_MODIFIED) {
                rawJson = sp.getString(UpdateCheckCore.KEY_CACHED_MANIFEST, "");
                if (rawJson == null || rawJson.trim().isEmpty()) {
                    saveErrorResult(sp, UpdateCheckCore.ERROR_HTTP, installedCode, installedName);
                    return Result.success();
                }
            } else if (responseCode == HttpURLConnection.HTTP_OK) {
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(
                        new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                }
                rawJson = sb.toString();
                String newEtag = conn.getHeaderField("ETag");
                SharedPreferences.Editor editor = sp.edit()
                    .putString(UpdateCheckCore.KEY_CACHED_MANIFEST, rawJson);
                if (newEtag != null && !newEtag.trim().isEmpty()) {
                    editor.putString(UpdateCheckCore.KEY_ETAG, newEtag.trim());
                }
                editor.apply();
            } else {
                saveErrorResult(sp, UpdateCheckCore.ERROR_HTTP, installedCode, installedName);
                return Result.retry();
            }

            JSONObject obj = new JSONObject(rawJson);
            int remoteCode = readVersionCode(obj);
            String remoteName = firstNonEmpty(
                obj.optString("versionName", ""),
                obj.optString("version", "")
            );
            String apkUrl = obj.optString("apkUrl", "");
            String releasedAt = obj.optString("releasedAt", "");
            UpdateCheckCore.Manifest manifest = UpdateCheckCore.manifest(remoteCode, remoteName, apkUrl, releasedAt);
            if (manifest == null) {
                saveErrorResult(sp, UpdateCheckCore.ERROR_INVALID, installedCode, installedName);
                return Result.success();
            }

            JSONArray notes = cleanNotes(obj.optJSONArray("notes"));
            long now = System.currentTimeMillis();
            boolean hasUpdate = UpdateCheckCore.isNewerVersion(installedCode, manifest.versionCode);
            String outcome = hasUpdate ? UpdateCheckCore.OUTCOME_UPDATE : UpdateCheckCore.OUTCOME_CURRENT;
            JSONObject result = buildSuccessResult(
                outcome, installedCode, installedName, manifest.versionCode, manifest.versionName,
                manifest.apkUrl, notes, now, UpdateCheckCore.SOURCE_WORKER
            );
            saveLastResultJson(ctx, result.toString());

            if (!hasUpdate) {
                clearInstalledUpdateNotification(ctx);
                return Result.success();
            }

            int lastCode = sp.getInt(UpdateCheckCore.KEY_LAST_NOTIFIED_CODE, 0);
            String legacyName = sp.getString(KEY_LAST_NOTIFIED, "");
            boolean shouldNotify = UpdateCheckCore.shouldNotify(
                installedCode, manifest.versionCode, lastCode, manifest.versionName, legacyName
            );
            // Eski istemcinin versionName ile kaydettiği aynı sürümü tekrar bildirme;
            // kaydı versionCode anahtarına güvenli şekilde taşı.
            if (lastCode <= 0 && legacyName != null && !legacyName.trim().isEmpty()
                    && UpdateCheckCore.compareVersionNames(manifest.versionName, legacyName) == 0) {
                sp.edit()
                    .putInt(UpdateCheckCore.KEY_LAST_NOTIFIED_CODE, manifest.versionCode)
                    .putString(KEY_LAST_NOTIFIED, manifest.versionName)
                    .apply();
                shouldNotify = false;
            }
            if (shouldNotify && VarakNotifications.canPost(ctx)) {
                VarakNotifications.showUpdateAvailable(ctx, manifest.versionName, notesText(notes));
                sp.edit()
                    .putInt(UpdateCheckCore.KEY_LAST_NOTIFIED_CODE, manifest.versionCode)
                    .putString(KEY_LAST_NOTIFIED, manifest.versionName)
                    .apply();
            }
            return Result.success();
        } catch (java.io.IOException e) {
            saveErrorResult(sp, UpdateCheckCore.ERROR_OFFLINE, installedCode, installedName);
            return Result.retry();
        } catch (Exception e) {
            saveErrorResult(sp, UpdateCheckCore.ERROR_INVALID, installedCode, installedName);
            return Result.success();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    static int readVersionCode(JSONObject obj) {
        Object raw = obj.opt("versionCode");
        if (raw instanceof Number) {
            long value = ((Number) raw).longValue();
            return value > 0 && value <= Integer.MAX_VALUE ? (int) value : 0;
        }
        if (raw instanceof String) return UpdateCheckCore.parseVersionCode((String) raw);
        return 0;
    }

    private static String firstNonEmpty(String a, String b) {
        if (a != null && !a.trim().isEmpty()) return a.trim();
        return b != null ? b.trim() : "";
    }

    private static JSONArray cleanNotes(JSONArray arr) {
        JSONArray out = new JSONArray();
        if (arr == null) return out;
        int lim = Math.min(arr.length(), 8);
        for (int i = 0; i < lim; i++) {
            String item = arr.optString(i, "").trim();
            if (!item.isEmpty()) out.put(item);
        }
        return out;
    }

    private static String notesText(JSONArray notes) {
        StringBuilder sb = new StringBuilder();
        int lim = Math.min(notes.length(), 4);
        for (int i = 0; i < lim; i++) {
            String item = notes.optString(i, "").trim();
            if (!item.isEmpty()) {
                if (sb.length() > 0) sb.append("\n");
                sb.append("• ").append(item);
            }
        }
        return sb.toString();
    }

    private static JSONObject buildSuccessResult(String outcome, int installedCode, String installedName,
                                                 int remoteCode, String remoteName, String apkUrl,
                                                 JSONArray notes, long checkedAt, String source) throws Exception {
        JSONObject o = new JSONObject();
        o.put("schema", UpdateCheckCore.RESULT_SCHEMA);
        o.put("outcome", outcome);
        o.put("error", "");
        o.put("checkedAt", checkedAt);
        o.put("attemptedAt", checkedAt);
        o.put("installedVersionCode", nullableInt(installedCode));
        o.put("installedVersionName", installedName != null ? installedName : "");
        o.put("remoteVersionCode", nullableInt(remoteCode));
        o.put("remoteVersionName", remoteName != null ? remoteName : "");
        o.put("apkUrl", apkUrl != null ? apkUrl : "");
        o.put("notes", notes != null ? notes : new JSONArray());
        o.put("source", source);
        o.put("staleOutcome", "");
        return o;
    }

    private static Object nullableInt(int value) {
        return value > 0 ? Integer.valueOf(value) : JSONObject.NULL;
    }

    private static void saveErrorResult(SharedPreferences sp, String error, int installedCode, String installedName) {
        JSONObject prev = null;
        String rawPrev = sp.getString(UpdateCheckCore.KEY_LAST_RESULT, "");
        if (rawPrev != null && !rawPrev.trim().isEmpty()) {
            try { prev = new JSONObject(rawPrev); } catch (Exception ignored) {}
        }
        long checkedAt = 0;
        String staleOutcome = "";
        int remoteCode = 0;
        String remoteName = "";
        String apkUrl = "";
        JSONArray notes = new JSONArray();
        if (prev != null) {
            long prevChecked = prev.optLong("checkedAt", 0);
            String prevOutcome = prev.optString("outcome", "");
            staleOutcome = UpdateCheckCore.OUTCOME_ERROR.equals(prevOutcome)
                ? prev.optString("staleOutcome", "") : prevOutcome;
            int prevRemoteCode = prev.optInt("remoteVersionCode", 0);
            String prevRemoteName = prev.optString("remoteVersionName", "");
            boolean staleValid = prevChecked > 0 && !prevRemoteName.isEmpty()
                && (UpdateCheckCore.OUTCOME_UPDATE.equals(staleOutcome)
                    || UpdateCheckCore.OUTCOME_CURRENT.equals(staleOutcome));
            if (staleValid) {
                checkedAt = prevChecked;
                remoteCode = prevRemoteCode;
                remoteName = prevRemoteName;
                apkUrl = prev.optString("apkUrl", "");
                JSONArray prevNotes = prev.optJSONArray("notes");
                if (prevNotes != null) notes = prevNotes;
            } else {
                staleOutcome = "";
            }
        }
        try {
            JSONObject result = new JSONObject();
            result.put("schema", UpdateCheckCore.RESULT_SCHEMA);
            result.put("outcome", UpdateCheckCore.OUTCOME_ERROR);
            result.put("error", error);
            result.put("checkedAt", checkedAt);
            result.put("attemptedAt", System.currentTimeMillis());
            result.put("installedVersionCode", nullableInt(installedCode));
            result.put("installedVersionName", installedName != null ? installedName : "");
            result.put("remoteVersionCode", checkedAt > 0 ? nullableInt(remoteCode) : JSONObject.NULL);
            result.put("remoteVersionName", checkedAt > 0 ? remoteName : "");
            result.put("apkUrl", checkedAt > 0 ? apkUrl : "");
            result.put("notes", checkedAt > 0 ? notes : new JSONArray());
            result.put("source", UpdateCheckCore.SOURCE_WORKER);
            result.put("staleOutcome", checkedAt > 0 ? staleOutcome : "");
            sp.edit().putString(UpdateCheckCore.KEY_LAST_RESULT, result.toString()).apply();
        } catch (Exception ignored) {}
    }

    static String getLastResultJson(Context ctx) {
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(UpdateCheckCore.KEY_LAST_RESULT, "");
    }

    static boolean saveLastResultJson(Context ctx, String json) {
        if (json == null || json.trim().isEmpty()) return false;
        try {
            JSONObject obj = new JSONObject(json);
            String outcome = obj.optString("outcome", "");
            if (!UpdateCheckCore.OUTCOME_CURRENT.equals(outcome)
                    && !UpdateCheckCore.OUTCOME_UPDATE.equals(outcome)
                    && !UpdateCheckCore.OUTCOME_ERROR.equals(outcome)) return false;
            return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit().putString(UpdateCheckCore.KEY_LAST_RESULT, json).commit();
        } catch (Exception e) {
            return false;
        }
    }

    static void clearInstalledUpdateNotification(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        int installedCode = getInstalledVersionCode(ctx);
        int lastCode = sp.getInt(UpdateCheckCore.KEY_LAST_NOTIFIED_CODE, 0);
        if (lastCode > 0) {
            if (installedCode > 0 && lastCode <= installedCode) {
                VarakNotifications.cancelUpdateAvailable(ctx);
            }
            return;
        }
        String last = sp.getString(KEY_LAST_NOTIFIED, "");
        if (!last.isEmpty() && installedCode > 0
                && UpdateCheckCore.compareVersionNames(last, getInstalledVersion(ctx)) <= 0) {
            VarakNotifications.cancelUpdateAvailable(ctx);
        }
    }

    static int getInstalledVersionCode(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= 28) {
                long code = pi.getLongVersionCode();
                return code > 0 && code <= Integer.MAX_VALUE ? (int) code : 0;
            }
            return pi.versionCode;
        } catch (Exception e) {
            return 0;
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
        return UpdateCheckCore.compareVersionNames(a, b);
    }
}
