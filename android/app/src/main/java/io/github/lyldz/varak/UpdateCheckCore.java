package io.github.lyldz.varak;

import java.net.URI;
import java.util.regex.Pattern;

/**
 * Uygulama içi (update-core.js) ve arka plan (UpdateCheckWorker) için ortak
 * güncelleme sözleşmesi: manifest doğrulama, sayısal versionCode karşılaştırması
 * ve versionCode başına bildirim tekilleştirme. Tarih alanları karşılaştırmada
 * kullanılmaz.
 */
public final class UpdateCheckCore {
    public static final String UPD_URL = "https://raw.githubusercontent.com/lyldz/Varak/main/version.json";
    public static final String ALLOWED_APK_PREFIX = "https://github.com/lyldz/Varak/releases/download/";
    public static final int RESULT_SCHEMA = 1;

    public static final String OUTCOME_CURRENT = "current";
    public static final String OUTCOME_UPDATE = "update";
    public static final String OUTCOME_ERROR = "error";

    public static final String ERROR_OFFLINE = "offline";
    public static final String ERROR_HTTP = "http";
    public static final String ERROR_INVALID = "invalid";

    public static final String SOURCE_APP = "app";
    public static final String SOURCE_WORKER = "worker";

    // SharedPreferences: eski anahtarlar korunur, yeni alanlar geriye uyumlu eklenir.
    public static final String PREFS_NAME = "varak_update_prefs";
    public static final String KEY_ENABLED = "upd_notif_enabled";
    public static final String KEY_LAST_NOTIFIED = "last_notified_version";
    public static final String KEY_LAST_NOTIFIED_CODE = "last_notified_version_code";
    public static final String KEY_ETAG = "manifest_etag";
    public static final String KEY_CACHED_MANIFEST = "cached_manifest_json";
    public static final String KEY_LAST_RESULT = "last_result_json";

    private static final Pattern VERSION_NAME = Pattern.compile("(?i)^\\d+(?:\\.\\d+)+(?:-[a-z0-9][a-z0-9.-]*)?$");

    private UpdateCheckCore() {}

    public static final class Manifest {
        public final int versionCode;
        public final String versionName;
        public final String apkUrl;
        public final String releasedAt;

        private Manifest(int versionCode, String versionName, String apkUrl, String releasedAt) {
            this.versionCode = versionCode;
            this.versionName = versionName;
            this.apkUrl = apkUrl;
            this.releasedAt = releasedAt;
        }
    }

    public static String normalizeVersionName(String raw) {
        if (raw == null) return "";
        String clean = raw.trim();
        if (clean.startsWith("v") || clean.startsWith("V")) clean = clean.substring(1);
        return VERSION_NAME.matcher(clean).matches() ? clean : "";
    }

    public static int parseVersionCode(String raw) {
        if (raw == null) return 0;
        String clean = raw.trim();
        if (clean.isEmpty()) return 0;
        for (int i = 0; i < clean.length(); i++) {
            if (!Character.isDigit(clean.charAt(i))) return 0;
        }
        try {
            int value = Integer.parseInt(clean);
            return value > 0 ? value : 0;
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    public static boolean isAllowedApkUrl(String rawUrl, String versionName) {
        if (rawUrl == null) return false;
        String url = rawUrl.trim();
        if (!url.startsWith(ALLOWED_APK_PREFIX)) return false;
        try {
            URI uri = new URI(url);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (!"github.com".equalsIgnoreCase(uri.getHost())) return false;
            if (uri.getRawQuery() != null || uri.getRawFragment() != null) return false;
            String path = uri.getPath();
            if (path == null || !path.startsWith("/lyldz/Varak/releases/download/")) return false;
            String base = path.substring(path.lastIndexOf('/') + 1);
            if (!base.startsWith("Varak-v") || !base.endsWith(".apk")) return false;
            String version = normalizeVersionName(versionName);
            return version.isEmpty() || base.equals("Varak-v" + version + ".apk");
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Manifest alanlarını doğrular. Eksik/bozuk alanlarda null döner; böylece
     * istemci doğrulanmamış bir sürümü güncelleme olarak göstermez.
     */
    public static Manifest manifest(int versionCode, String rawVersionName, String rawApkUrl, String rawReleasedAt) {
        if (versionCode <= 0) return null;
        String versionName = normalizeVersionName(rawVersionName);
        if (versionName.isEmpty()) return null;
        String apkUrl = rawApkUrl == null ? "" : rawApkUrl.trim();
        if (!isAllowedApkUrl(apkUrl, versionName)) return null;
        String releasedAt = rawReleasedAt == null ? "" : rawReleasedAt.trim();
        return new Manifest(versionCode, versionName, apkUrl, releasedAt);
    }

    public static boolean isNewerVersion(int installedVersionCode, int remoteVersionCode) {
        return installedVersionCode > 0 && remoteVersionCode > installedVersionCode;
    }

    /**
     * versionCode başına tekilleştirme: yalnız kurulu sürümden yeni ve daha önce
     * bildirilmemiş sürüm için true. legacyNotifiedName eski (versionName tutan)
     * anahtardan gelen kaydı geriye uyumlu şekilde dikkate alır.
     */
    public static boolean shouldNotify(int installedVersionCode, int remoteVersionCode,
                                       int lastNotifiedCode, String remoteVersionName,
                                       String legacyNotifiedName) {
        if (!isNewerVersion(installedVersionCode, remoteVersionCode)) return false;
        if (remoteVersionCode <= lastNotifiedCode) return false;
        if (lastNotifiedCode <= 0 && legacyNotifiedName != null && !legacyNotifiedName.trim().isEmpty()) {
            return compareVersionNames(remoteVersionName, legacyNotifiedName) > 0;
        }
        return true;
    }

    public static int compareVersionNames(String a, String b) {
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
        String clean = version == null ? "" : version.trim();
        if (clean.startsWith("v") || clean.startsWith("V")) clean = clean.substring(1);
        int dash = clean.indexOf('-');
        if (dash >= 0) clean = clean.substring(0, dash);
        return clean.split("\\.");
    }

    private static int parseIntSafe(String s) {
        try {
            String digits = s.replaceAll("[^0-9]", "");
            return digits.isEmpty() ? 0 : Integer.parseInt(digits);
        } catch (Exception e) {
            return 0;
        }
    }
}
