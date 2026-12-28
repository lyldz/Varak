package io.github.lyldz.varak;

import android.Manifest;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;

import org.json.JSONObject;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Tam ekran (immersive sticky), ses tuşuyla sayfa çevirme, geri tuşu yönetimi,
 * ekran parlaklığı ayarı, yerel paylaşım ve .epub/.pdf "Varak ile Aç" köprüsü.
 */
public class MainActivity extends BridgeActivity {
    // WebView'e CSS px cinsinden iletilen görünür gezinme çubuğu + çentik güvenli payı (yaprak konumu için).
    private volatile float nativeSafeBottom = 0f;
    private volatile float nativeSafeRight = 0f;
    private boolean imeWasVisible = false;
    private final ConcurrentLinkedQueue<String> pendingFiles = new ConcurrentLinkedQueue<>();
    private final Object secretsLock = new Object();
    private volatile Set<String> trustedOrigins = Collections.singleton("https://localhost");
    private volatile boolean webMessageSecretsActive = false;
    private TtsSamplePlayer ttsSample;
    private ListenMicBridge listenMic;
    private ListenLiveBridge listenLive;
    private WebView bridgedWebView = null;
    private final ActivityResultLauncher<String> micPermissionLauncher =
        registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
            // Sonuç onResume'dan önce gelir; tanıyıcı öne geçtikten sonra başlatılır.
            new Handler(Looper.getMainLooper()).post(() -> {
                boolean ok = Boolean.TRUE.equals(granted);
                try { if (listenMic != null) listenMic.onPermissionResult(ok); } catch (Throwable ignored) {}
                try { if (listenLive != null) listenLive.onPermissionResult(ok); } catch (Throwable ignored) {}
            });
        });
    private final AtomicBoolean legacySecretsClaimed = new AtomicBoolean(false);
    private volatile String pendingAction = null;
    private static final int REQ_POST_NOTIF = 7001;
    private static final long MAX_INCOMING_BYTES = 300L * 1024L * 1024L;
    private static final int MAX_CAPTURE_DIM = 4096;
    private static final String SUBFRAME_GUARD_JS =
        "(function(){if(window!==window.top){"
        + "try{delete window.VarakNative;}catch(e){}"
        + "try{Object.defineProperty(window,'VarakNative',{value:undefined,configurable:false,writable:false});}catch(e){}"
        + "try{delete window.VarakSecrets;}catch(e){}"
        + "try{Object.defineProperty(window,'VarakSecrets',{value:undefined,configurable:false,writable:false});}catch(e){}"
        + "try{Object.defineProperty(window,'VarakTtsNative',{value:undefined,configurable:false,writable:false});}catch(e){}"
        + "try{Object.defineProperty(window,'VarakListenMic',{value:undefined,configurable:false,writable:false});}catch(e){}"
        + "try{Object.defineProperty(window,'VarakListenLive',{value:undefined,configurable:false,writable:false});}catch(e){}"
        + "}})();";
    private volatile byte[] pendingExportBytes = null;
    private final ActivityResultLauncher<Intent> createDocLauncher =
        registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            byte[] bytes = pendingExportBytes;
            pendingExportBytes = null;
            if (result.getResultCode() != RESULT_OK || result.getData() == null || result.getData().getData() == null) {
                notifyFileSaved(false, "cancelled");
                return;
            }
            if (bytes == null) {
                notifyFileSaved(false, "err:empty");
                return;
            }
            Uri uri = result.getData().getData();
            new Thread(() -> {
                try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                    if (os == null) throw new Exception("stream");
                    os.write(bytes);
                    notifyFileSaved(true, "ok");
                } catch (Exception e) {
                    notifyFileSaved(false, "err:" + e.getMessage());
                }
            }).start();
        });

    private class Native {
        // Eski sayfalar bu metodu çağırabilir. Ses tuşları her zaman Android'e bırakılır.
        @JavascriptInterface public void setVolKeys(String mode) {}

        @JavascriptInterface public String getSafeAreaInsets() {
            if (!isMainFrameTrusted()) return "{\"bottom\":0.00,\"right\":0.00}";
            return String.format(java.util.Locale.US, "{\"bottom\":%.2f,\"right\":%.2f}", nativeSafeBottom, nativeSafeRight);
        }

        @JavascriptInterface public void setBrightness(float val) {
            runOnUiThread(() -> {
                if (!isTrustedUrl(getCurrentWebViewUrlOnMain())) return;
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = val < 0f ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : Math.max(0.02f, Math.min(1f, val));
                getWindow().setAttributes(lp);
            });
        }

        // Kitap kıvrımı: WebView'in verilen bölgesini (fiziksel piksel) PixelCopy ile pencereden kopyalar,
        // JPEG/base64 olarak window.varakCaptured(id, dataUrl, ms) ile geri verir. API 26 altı: boş döner.
        @JavascriptInterface public boolean isDeneme() {
            if (!isMainFrameTrusted()) return false;
            return getPackageName().endsWith(".deneme");
        }

        @JavascriptInterface public boolean canCapture() {
            if (!isMainFrameTrusted()) return false;
            return Build.VERSION.SDK_INT >= 26;
        }

        @JavascriptInterface public void capturePage(int id, float x, float y, float w, float h) {
            runOnUiThread(() -> {
                if (!isTrustedUrl(getCurrentWebViewUrlOnMain())) { sendCapture(id, null, 0); return; }
                capture(id, x, y, w, h);
            });
        }

        @JavascriptInterface public void shareText(String title, String text) {
            if (!isMainFrameTrusted()) return;
            runOnUiThread(() -> {
                if (!isTrustedUrl(getCurrentWebViewUrlOnMain())) return;
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                if (title != null && !title.isEmpty()) i.putExtra(Intent.EXTRA_SUBJECT, title);
                i.putExtra(Intent.EXTRA_TEXT, text != null ? text : "");
                startActivity(Intent.createChooser(i, title != null && !title.isEmpty() ? title : "Paylaş"));
            });
        }

        @JavascriptInterface public void openUrl(String url) {
            if (!isMainFrameTrusted()) return;
            if (url == null || url.trim().isEmpty()) return;
            final Uri uri;
            try { uri = Uri.parse(url.trim()); } catch (Exception e) { return; }
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(java.util.Locale.ROOT) : "";
            if (!"https".equals(scheme) && !"http".equals(scheme) && !"mailto".equals(scheme)) return;
            runOnUiThread(() -> {
                if (!isTrustedUrl(getCurrentWebViewUrlOnMain())) return;
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, uri);
                    startActivity(i);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface public void downloadAndInstallApk(String urlStr) {
            if (!isMainFrameTrusted()) return;
            if (urlStr == null || urlStr.trim().isEmpty()) return;
            final String initialUrl = urlStr.trim();
            if (!isAllowedUpdateUrl(initialUrl, true)) {
                notifyUpdate(-1, "error", "Geçersiz güncelleme adresi");
                return;
            }
            VarakNotifications.cancelUpdateAvailable(MainActivity.this);
            new Thread(() -> {
                HttpURLConnection conn = null;
                File out = new File(new File(getCacheDir(), "updates"), "varak-update.apk");
                try {
                    File updDir = out.getParentFile();
                    if (updDir != null && !updDir.exists()) updDir.mkdirs();
                    notifyUpdate(0, "downloading", "İndiriliyor…");
                    VarakNotifications.showDownloadProgress(MainActivity.this, 0, "Güncelleme indiriliyor…");
                    String target = initialUrl;
                    boolean ok200 = false;
                    for (int hop = 0; hop < 5; hop++) {
                        if (!isAllowedUpdateUrl(target, false)) throw new Exception("İzin verilmeyen güncelleme adresi");
                        URL u = new URL(target);
                        conn = (HttpURLConnection) u.openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(30000);
                        int code = conn.getResponseCode();
                        if (code >= 300 && code < 400) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            conn = null;
                            if (loc == null || loc.isEmpty()) throw new Exception("Yönlendirme hatası");
                            target = new URL(u, loc).toString();
                            continue;
                        }
                        if (code != 200) throw new Exception("HTTP " + code);
                        ok200 = true;
                        break;
                    }
                    if (!ok200 || conn == null) throw new Exception("Çok fazla yönlendirme");
                    long total = conn.getContentLengthLong();
                    if (out.exists()) out.delete();
                    try (InputStream in = conn.getInputStream();
                         FileOutputStream fos = new FileOutputStream(out)) {
                        byte[] buf = new byte[16384];
                        long read = 0;
                        int n, lastPct = -1;
                        while ((n = in.read(buf)) > 0) {
                            fos.write(buf, 0, n);
                            read += n;
                            if (total > 0) {
                                int pct = (int) Math.min(99, (read * 100L) / total);
                                if (pct != lastPct) {
                                    lastPct = pct;
                                    notifyUpdate(pct, "downloading", "İndiriliyor… %" + pct);
                                    if (pct % 5 == 0 || pct == 99) {
                                        VarakNotifications.showDownloadProgress(MainActivity.this, pct, "İndiriliyor… %" + pct);
                                    }
                                }
                            }
                        }
                    }
                    VarakNotifications.cancelDownloadProgress(MainActivity.this);
                    notifyUpdate(100, "installing", "Kurulum açılıyor…");
                    runOnUiThread(() -> {
                        try {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                                Intent perm = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                                perm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                startActivity(perm);
                                notifyUpdate(100, "perm", "İzni açtıktan sonra tekrar Güncelle'ye dokun");
                                return;
                            }
                            Uri apkUri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", out);
                            Intent install = new Intent(Intent.ACTION_VIEW);
                            install.setDataAndType(apkUri, "application/vnd.android.package-archive");
                            install.setClipData(ClipData.newRawUri("Varak APK", apkUri));
                            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                            VarakNotifications.cancelUpdateAvailable(MainActivity.this);
                            startActivity(install);
                            notifyUpdate(100, "done", "");
                        } catch (Exception e) {
                            notifyUpdate(-1, "error", "Kurulum başlatılamadı: " + e.getMessage());
                        }
                    });
                } catch (Exception e) {
                    if (out.exists()) out.delete();
                    VarakNotifications.cancelDownloadProgress(MainActivity.this);
                    notifyUpdate(-1, "error", "İndirme başarısız: " + e.getMessage());
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }).start();
        }

        @JavascriptInterface public String pollPendingFile() {
            if (!isMainFrameTrusted()) return "";
            String out = pendingFiles.poll();
            return out != null ? out : "";
        }

        @JavascriptInterface public String pollPendingAction() {
            if (!isMainFrameTrusted()) return "";
            String out = pendingAction;
            pendingAction = null;
            return out != null ? out : "";
        }

        @JavascriptInterface public boolean hasNotificationPermission() {
            if (!isMainFrameTrusted()) return false;
            return VarakNotifications.canPost(MainActivity.this);
        }

        @JavascriptInterface public void requestNotificationPermission() {
            if (!isMainFrameTrusted()) return;
            if (Build.VERSION.SDK_INT >= 33 && !VarakNotifications.canPost(MainActivity.this)) {
                runOnUiThread(() -> ActivityCompat.requestPermissions(
                    MainActivity.this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_POST_NOTIF
                ));
            }
        }

        @JavascriptInterface public void setReadingReminder(boolean enabled, String time, String days) {
            if (!isMainFrameTrusted()) return;
            ReadingReminderWorker.configure(MainActivity.this, enabled, time, days);
        }

        @JavascriptInterface public String getVersionName() {
            if (!isMainFrameTrusted()) return "";
            return UpdateCheckWorker.getInstalledVersion(MainActivity.this);
        }

        @JavascriptInterface public void clearInstalledUpdateNotification() {
            if (!isMainFrameTrusted()) return;
            UpdateCheckWorker.clearInstalledUpdateNotification(MainActivity.this);
        }

        @JavascriptInterface public void notifyUpdateAvailable(String version, String notesText) {
            if (!isMainFrameTrusted()) return;
            if (version == null || version.trim().isEmpty()) return;
            String installed = UpdateCheckWorker.getInstalledVersion(MainActivity.this);
            if (UpdateCheckWorker.cmpVer(version, installed) <= 0) {
                UpdateCheckWorker.clearInstalledUpdateNotification(MainActivity.this);
                return;
            }
            SharedPreferences sp = getSharedPreferences(UpdateCheckWorker.PREFS_NAME, MODE_PRIVATE);
            if (!sp.getBoolean(UpdateCheckWorker.KEY_ENABLED, true)) return;
            String last = sp.getString(UpdateCheckWorker.KEY_LAST_NOTIFIED, "");
            if (UpdateCheckWorker.cmpVer(version, last) <= 0) return;
            VarakNotifications.showUpdateAvailable(MainActivity.this, version, notesText);
            sp.edit().putString(UpdateCheckWorker.KEY_LAST_NOTIFIED, version.trim()).apply();
        }

        @JavascriptInterface public void notifyLibrary(String title, String body) {
            if (!isMainFrameTrusted()) return;
            VarakNotifications.showLibraryNotice(MainActivity.this, title, body);
        }

        @JavascriptInterface public boolean getUpdateNotifEnabled() {
            if (!isMainFrameTrusted()) return false;
            return getSharedPreferences(UpdateCheckWorker.PREFS_NAME, MODE_PRIVATE)
                .getBoolean(UpdateCheckWorker.KEY_ENABLED, true);
        }

        @JavascriptInterface public void setUpdateNotifEnabled(boolean enabled) {
            if (!isMainFrameTrusted()) return;
            getSharedPreferences(UpdateCheckWorker.PREFS_NAME, MODE_PRIVATE)
                .edit().putBoolean(UpdateCheckWorker.KEY_ENABLED, enabled).apply();
            if (enabled) scheduleUpdateCheck();
            else WorkManager.getInstance(MainActivity.this).cancelUniqueWork("varak_update_check");
        }

        // Bağlantı şifreleri: modern WebView'lerde yalnızca ana çerçeve + köken doğrulamalı
        // WebViewCompat.addWebMessageListener ("VarakSecrets") kanalıyla erişilir.
        // Eski WebView yedek yolunda köken doğrulaması + tek seferlik okuma uygulanır.
        @JavascriptInterface public String getSecrets() {
            if (webMessageSecretsActive) return null;
            if (!isMainFrameTrusted()) return null;
            if (!legacySecretsClaimed.compareAndSet(false, true)) return null;
            return readSecretsInternal();
        }

        @JavascriptInterface public boolean setSecrets(String json) {
            if (webMessageSecretsActive) return false;
            if (!isMainFrameTrusted()) return false;
            return writeSecretsInternal(json);
        }

        @JavascriptInterface public String saveDownload(String base64, String filename, String mime) {
            if (!isMainFrameTrusted()) return "err:origin";
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String safe = (filename == null || filename.trim().isEmpty()) ? "kitap.bin"
                        : filename.replaceAll("[/\\\\\\x00]+", "_").trim();
                String mt = (mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    cv.put(MediaStore.Downloads.MIME_TYPE, mt);
                    cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Varak");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) return "err:insert";
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                        if (os == null) return "err:stream";
                        os.write(data);
                    }
                    return "ok:Downloads/Varak/" + safe;
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir != null && !dir.exists()) dir.mkdirs();
                    File out = new File(dir, safe);
                    try (FileOutputStream fos = new FileOutputStream(out)) { fos.write(data); }
                    return "ok:" + out.getAbsolutePath();
                }
            } catch (Exception e) {
                return "err:" + e.getMessage();
            }
        }

        @JavascriptInterface public boolean saveDocument(String filename, String mime, String text) {
            if (!isMainFrameTrusted()) return false;
            if (text == null) return false;
            final byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
            final String safe = (filename == null || filename.trim().isEmpty()) ? "dosya.txt"
                    : filename.replaceAll("[/\\\\\\x00]+", "_").trim();
            final String mt = (mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime;
            runOnUiThread(() -> {
                if (!isTrustedUrl(getCurrentWebViewUrlOnMain())) {
                    notifyFileSaved(false, "err:origin");
                    return;
                }
                try {
                    pendingExportBytes = bytes;
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType(mt);
                    intent.putExtra(Intent.EXTRA_TITLE, safe);
                    createDocLauncher.launch(intent);
                } catch (Exception e) {
                    pendingExportBytes = null;
                    notifyFileSaved(false, "err:" + e.getMessage());
                }
            });
            return true;
        }
    }

    private View getHapticHostView() {
        if (getBridge() != null && getBridge().getWebView() != null) return getBridge().getWebView();
        return bridgedWebView;
    }

    @Override
    protected void load() {
        // WebViewCompat.addWebMessageListener yalnız kayıt sonrası navigasyonlarda JS nesnesini enjekte eder;
        // super.load() içindeki Bridge.<init> -> loadWebView() -> webView.loadUrl(appUrl) öncesinde kaydet.
        WebView preBridgeWebView = findViewById(com.getcapacitor.android.R.id.webview);
        installNativeBridge(preBridgeWebView);
        super.load();
        if (getBridge() != null && getBridge().getWebView() != null) {
            trustedOrigins = buildTrustedOrigins();
            if (bridgedWebView != getBridge().getWebView()) {
                installNativeBridge(getBridge().getWebView());
            }
        }
    }

    private void installNativeBridge() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        installNativeBridge(getBridge().getWebView());
    }

    private void installNativeBridge(WebView wv) {
        if (wv == null || wv == bridgedWebView) return;
        bridgedWebView = wv;
        trustedOrigins = buildTrustedOrigins();
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                WebViewCompat.addWebMessageListener(
                    wv,
                    "VarakSecrets",
                    trustedOrigins,
                    (view, message, sourceOrigin, isMainFrame, replyProxy) ->
                        handleSecretsMessage(message, sourceOrigin, isMainFrame, replyProxy)
                );
                webMessageSecretsActive = true;
            }
        } catch (Throwable ignored) {
            webMessageSecretsActive = false;
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            try {
                if (ttsSample != null) { ttsSample.release(); ttsSample = null; }
                ttsSample = new TtsSamplePlayer(this, this::getHapticHostView, event -> {
                    if (isTrustedUrl(wv.getUrl())) {
                        wv.evaluateJavascript("window.VarakTts?.onNativeEvent(" + event.toString() + ");"
                            + "window.VarakListenNet?.onNativeEvent(" + event.toString() + ")", null);
                    }
                });
                WebViewCompat.addWebMessageListener(wv, "VarakTtsNative", trustedOrigins,
                    (view, message, sourceOrigin, isMainFrame, reply) -> {
                        String origin = normalizeOrigin(sourceOrigin != null ? sourceOrigin.toString() : null);
                        if (!isMainFrame || reply == null || origin == null || !trustedOrigins.contains(origin)
                                || !isTrustedUrl(view.getUrl())) return;
                        if (ttsSample != null) ttsSample.receive(message.getData(), reply);
                    });
            } catch (RuntimeException ignored) { ttsSample = null; }
            try {
                if (listenMic != null) { listenMic.release(); listenMic = null; }
                listenMic = new ListenMicBridge(this,
                    () -> micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO),
                    () -> {
                        if (ttsSample != null) ttsSample.stop();
                        if (listenLive != null) listenLive.stopExternal();
                    });
                WebViewCompat.addWebMessageListener(wv, "VarakListenMic", trustedOrigins,
                    (view, message, sourceOrigin, isMainFrame, reply) -> {
                        String origin = normalizeOrigin(sourceOrigin != null ? sourceOrigin.toString() : null);
                        if (!isMainFrame || reply == null || origin == null || !trustedOrigins.contains(origin)
                                || !isTrustedUrl(view.getUrl())) return;
                        if (listenMic != null) listenMic.receive(message.getData(), reply);
                    });
            } catch (RuntimeException ignored) { listenMic = null; }
            try {
                if (listenLive != null) { listenLive.release(); listenLive = null; }
                listenLive = new ListenLiveBridge(this,
                    () -> micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO),
                    this::readGeminiTtsKeysInternal,
                    () -> {
                        try { if (ttsSample != null) ttsSample.stop(); } catch (Throwable ignored) {}
                        try { if (listenMic != null) listenMic.onPause(); } catch (Throwable ignored) {}
                    });
                WebViewCompat.addWebMessageListener(wv, "VarakListenLive", trustedOrigins,
                    (view, message, sourceOrigin, isMainFrame, reply) -> {
                        try {
                            String origin = normalizeOrigin(sourceOrigin != null ? sourceOrigin.toString() : null);
                            if (!isMainFrame || reply == null || origin == null || !trustedOrigins.contains(origin)
                                    || !isTrustedUrl(view.getUrl())) return;
                            String payload = message != null ? message.getData() : null;
                            if (listenLive != null && payload != null) listenLive.receive(payload, reply);
                        } catch (Throwable ignored) {}
                    });
            } catch (Throwable ignored) { listenLive = null; }
        }
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                WebViewCompat.addDocumentStartJavaScript(wv, SUBFRAME_GUARD_JS, trustedOrigins);
            }
        } catch (Throwable ignored) {}
        wv.addJavascriptInterface(new Native(), "VarakNative");
    }

    @Override public void onPause() {
        if (ttsSample != null) ttsSample.stop();
        if (listenMic != null) listenMic.onPause();
        try { if (listenLive != null) listenLive.onPause(); } catch (Throwable ignored) {}
        super.onPause();
    }

    @Override public void onDestroy() {
        try { if (listenLive != null) { listenLive.release(); listenLive = null; } } catch (Throwable ignored) { listenLive = null; }
        if (listenMic != null) { listenMic.release(); listenMic = null; }
        if (ttsSample != null) { ttsSample.release(); ttsSample = null; }
        bridgedWebView = null;
        super.onDestroy();
    }

    /** Canlı Mod için AI Studio anahtarlarını doğrudan AndroidKeyStore'dan okur (WebView'e geçirmez). */
    private String[] readGeminiTtsKeysInternal() {
        try {
            String raw = readSecretsInternal();
            if (raw == null || raw.isEmpty()) return new String[] { "", "" };
            JSONObject obj = new JSONObject(raw);
            String k1 = obj.optString("geminiTtsKey1", "").trim();
            String k2 = obj.optString("geminiTtsKey2", "").trim();
            return new String[] { k1, k2 };
        } catch (Throwable t) {
            return new String[] { "", "" };
        }
    }

    private void handleSecretsMessage(
        WebMessageCompat message,
        Uri sourceOrigin,
        boolean isMainFrame,
        JavaScriptReplyProxy replyProxy
    ) {
        if (!isMainFrame || replyProxy == null) return;
        String origin = normalizeOrigin(sourceOrigin != null ? sourceOrigin.toString() : null);
        if (origin == null || !trustedOrigins.contains(origin)) return;
        if (!isTrustedUrl(getCurrentWebViewUrlOnMain())) return;
        String raw = message != null ? message.getData() : null;
        if (raw == null || raw.isEmpty()) return;
        try {
            JSONObject req = new JSONObject(raw);
            String id = req.optString("id", "");
            String op = req.optString("op", "");
            JSONObject resp = new JSONObject();
            resp.put("id", id);
            if ("get".equals(op)) {
                String secrets = readSecretsInternal();
                resp.put("ok", secrets != null);
                if (secrets != null) resp.put("data", secrets);
            } else if ("set".equals(op)) {
                String payload = req.optString("data", "{}");
                resp.put("ok", writeSecretsInternal(payload));
            } else {
                resp.put("ok", false);
            }
            replyProxy.postMessage(resp.toString());
        } catch (Exception ignored) {}
    }

    private String readSecretsInternal() {
        synchronized (secretsLock) {
            try {
                SharedPreferences sp = getSharedPreferences("varak_secrets", MODE_PRIVATE);
                String raw = sp.getString("conn_secrets", null);
                if (raw == null || raw.isEmpty()) return "{}";
                byte[] blob = Base64.decode(raw, Base64.NO_WRAP);
                if (blob.length <= 12) return null;
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), new GCMParameterSpec(128, blob, 0, 12));
                byte[] plain = c.doFinal(blob, 12, blob.length - 12);
                return new String(plain, StandardCharsets.UTF_8);
            } catch (Exception e) {
                return null;
            }
        }
    }

    private boolean writeSecretsInternal(String json) {
        synchronized (secretsLock) {
            try {
                byte[] data = (json != null ? json : "{}").getBytes(StandardCharsets.UTF_8);
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey());
                byte[] iv = c.getIV();
                byte[] ct = c.doFinal(data);
                byte[] blob = new byte[iv.length + ct.length];
                System.arraycopy(iv, 0, blob, 0, iv.length);
                System.arraycopy(ct, 0, blob, iv.length, ct.length);
                // commit: true dönerse yazıldığı kesin; JS ancak o zaman düz metni siler
                return getSharedPreferences("varak_secrets", MODE_PRIVATE)
                    .edit()
                    .putString("conn_secrets", Base64.encodeToString(blob, Base64.NO_WRAP))
                    .commit();
            } catch (Exception e) {
                return false;
            }
        }
    }

    private Set<String> buildTrustedOrigins() {
        Set<String> origins = new HashSet<>();
        origins.add("https://localhost");
        try {
            CapConfig cfg = this.config != null ? this.config : CapConfig.loadDefault(this);
            if (cfg != null) {
                String scheme = cfg.getAndroidScheme();
                String host = cfg.getHostname();
                if (scheme != null && host != null && !scheme.isEmpty() && !host.isEmpty()) {
                    String cfgOrigin = normalizeOrigin(scheme + "://" + host);
                    if (cfgOrigin != null) origins.add(cfgOrigin);
                }
            }
        } catch (Throwable ignored) {}
        try {
            if (getBridge() != null) {
                String local = normalizeOrigin(getBridge().getLocalUrl());
                if (local != null) origins.add(local);
            }
        } catch (Throwable ignored) {}
        return Collections.unmodifiableSet(origins);
    }

    static String normalizeOrigin(String raw) {
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            Uri u = Uri.parse(raw.trim());
            String scheme = u.getScheme();
            String host = u.getHost();
            if (scheme == null || host == null || host.isEmpty()) return null;
            scheme = scheme.toLowerCase(java.util.Locale.ROOT);
            host = host.toLowerCase(java.util.Locale.ROOT);
            if (!"https".equals(scheme) && !"http".equals(scheme) && !"capacitor".equals(scheme)) return null;
            int port = u.getPort();
            boolean defaultPort = port < 0
                || ("https".equals(scheme) && port == 443)
                || ("http".equals(scheme) && port == 80);
            return defaultPort ? (scheme + "://" + host) : (scheme + "://" + host + ":" + port);
        } catch (Exception e) {
            return null;
        }
    }

    private boolean isTrustedUrl(String url) {
        String origin = normalizeOrigin(url);
        return origin != null && trustedOrigins.contains(origin);
    }

    private String getCurrentWebViewUrlOnMain() {
        if (getBridge() == null || getBridge().getWebView() == null) return null;
        return getBridge().getWebView().getUrl();
    }

    private boolean isMainFrameTrusted() {
        if (getBridge() == null || getBridge().getWebView() == null) return false;
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return isTrustedUrl(getCurrentWebViewUrlOnMain());
        }
        final CountDownLatch latch = new CountDownLatch(1);
        final String[] holder = new String[1];
        runOnUiThread(() -> {
            try {
                holder[0] = getCurrentWebViewUrlOnMain();
            } finally {
                latch.countDown();
            }
        });
        try {
            if (!latch.await(250, TimeUnit.MILLISECONDS)) return false;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        return isTrustedUrl(holder[0]);
    }

    private void capture(int id, float x, float y, float w, float h) {
        final long t0 = System.currentTimeMillis();
        if (Build.VERSION.SDK_INT < 26 || getBridge() == null || getBridge().getWebView() == null) { sendCapture(id, null, 0); return; }
        View wv = getBridge().getWebView();
        int[] loc = new int[2];
        wv.getLocationInWindow(loc);
        View decor = getWindow().getDecorView();
        int winW = decor.getWidth(), winH = decor.getHeight();
        int l = loc[0] + Math.round(x), t = loc[1] + Math.round(y);
        int r = l + Math.round(w), b = t + Math.round(h);
        if (winW > 0 && winH > 0) {
            l = Math.max(0, Math.min(winW, l));
            t = Math.max(0, Math.min(winH, t));
            r = Math.max(0, Math.min(winW, r));
            b = Math.max(0, Math.min(winH, b));
        }
        int bw = r - l, bh = b - t;
        if (bw <= 0 || bh <= 0 || bw > MAX_CAPTURE_DIM || bh > MAX_CAPTURE_DIM) { sendCapture(id, null, 0); return; }
        Rect src = new Rect(l, t, r, b);
        Bitmap bmp;
        try { bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888); }
        catch (Throwable e) { sendCapture(id, null, 0); return; }
        try {
            PixelCopy.request(getWindow(), src, bmp, result -> {
                if (result != PixelCopy.SUCCESS) { bmp.recycle(); sendCapture(id, null, System.currentTimeMillis() - t0); return; }
                new Thread(() -> {
                    String url = null;
                    try {
                        ByteArrayOutputStream bos = new ByteArrayOutputStream(bw * bh / 4);
                        bmp.compress(Bitmap.CompressFormat.JPEG, 88, bos);
                        url = "data:image/jpeg;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                    } catch (Throwable ignored) {
                    } finally { bmp.recycle(); }
                    sendCapture(id, url, System.currentTimeMillis() - t0);
                }).start();
            }, new Handler(Looper.getMainLooper()));
        } catch (Throwable e) {
            bmp.recycle();
            sendCapture(id, null, 0);
        }
    }

    private void sendCapture(int id, String url, long ms) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final String js = "window.varakCaptured&&window.varakCaptured(" + id + "," + (url == null ? "null" : "'" + url + "'") + "," + ms + ")";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
    }

    private void notifyUpdate(int pct, String state, String msg) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final String js = "window.varakUpdateProgress&&window.varakUpdateProgress(" + pct + "," + JSONObject.quote(state != null ? state : "") + "," + JSONObject.quote(msg != null ? msg : "") + ")";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
    }

    private void notifyFileSaved(boolean ok, String status) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final String js = "window.varakFileSaved&&window.varakFileSaved(" + ok + "," + JSONObject.quote(status != null ? status : "") + ")";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installNativeBridge();
        UpdateCheckWorker.clearInstalledUpdateNotification(this);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= 28) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (v, insets) -> {
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(0, 0, 0, ime.bottom);
            if (ime.bottom > 0) {
                imeWasVisible = true;
            } else if (imeWasVisible) {
                imeWasVisible = false;
                hideSystemBars();
            }
            // Yalnız görünür gezinme çubuğu payı; gizli tam ekran okumada yaprak metnin üstüne itilmesin.
            Insets nav = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
            Insets cut = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.displayCutout());
            float d = getResources().getDisplayMetrics().density;
            float safeBottom = Math.max(nav.bottom, cut.bottom) / d;
            float safeRight = Math.max(nav.right, cut.right) / d;
            if (Math.abs(safeBottom - nativeSafeBottom) > 0.01f || Math.abs(safeRight - nativeSafeRight) > 0.01f) {
                nativeSafeBottom = safeBottom;
                nativeSafeRight = safeRight;
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().post(() -> {
                        if (getBridge() != null && getBridge().getWebView() != null)
                            getBridge().getWebView().evaluateJavascript("window.VarakAsk&&window.VarakAsk.syncSafeArea&&window.VarakAsk.syncSafeArea()", null);
                    });
                }
            }
            return insets;
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() == null || getBridge().getWebView() == null) { finish(); return; }
                getBridge().getWebView().evaluateJavascript("window.varakBack ? String(window.varakBack()) : '0'", val -> {
                    if (val == null || "\"0\"".equals(val) || "0".equals(val) || "null".equals(val)) {
                        finish();
                    }
                });
            }
        });
        hideSystemBars();
        VarakNotifications.ensureChannels(this);
        ReadingReminderWorker.restoreSchedule(this);
        if (getSharedPreferences(UpdateCheckWorker.PREFS_NAME, MODE_PRIVATE)
                .getBoolean(UpdateCheckWorker.KEY_ENABLED, true)) {
            scheduleUpdateCheck();
        }
        handleIncomingIntent(getIntent());
    }

    private void scheduleUpdateCheck() {
        try {
            Constraints c = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
            PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(UpdateCheckWorker.class, 12, TimeUnit.HOURS)
                .setConstraints(c)
                .build();
            WorkManager.getInstance(this).enqueueUniquePeriodicWork(
                "varak_update_check",
                ExistingPeriodicWorkPolicy.KEEP,
                req
            );
        } catch (Exception ignored) {}
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        String varakAct = intent.getStringExtra(VarakNotifications.EXTRA_ACTION);
        android.net.Uri link = intent.getData();
        if (link != null && "varak-sor".equals(link.getHost())
                && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) {
            varakAct = "ask:" + link.toString();
            intent.setData(null);
        }
        if (varakAct != null && !varakAct.isEmpty()) {
            pendingAction = varakAct;
            intent.removeExtra(VarakNotifications.EXTRA_ACTION);
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().post(() ->
                    getBridge().getWebView().evaluateJavascript("window.varakCheckAction&&window.varakCheckAction()", null)
                );
            }
        }
        String action = intent.getAction();
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri == null && intent.getClipData() != null && intent.getClipData().getItemCount() > 0) {
                uri = intent.getClipData().getItemAt(0).getUri();
            }
        }
        if (uri == null) return;
        final Uri targetUri = uri;
        final String mime = intent.getType() != null ? intent.getType() : getContentResolver().getType(targetUri);
        new Thread(() -> {
            File out = null;
            try {
                String name = queryDisplayName(targetUri);
                if (name == null || name.trim().isEmpty()) {
                    name = (mime != null && mime.contains("pdf")) ? "kitap.pdf" : "kitap.epub";
                }
                String safe = name.replaceAll("[^a-zA-Z0-9._\\-\\u00C0-\\u024F]", "_").replaceAll("\\.{2,}", ".");
                if (safe.length() > 120) safe = safe.substring(safe.length() - 120);
                File dir = new File(getCacheDir(), "incoming");
                if (!dir.exists()) dir.mkdirs();
                // Kuyruk boşsa ve 10 dakikadan eskiyse geçici dosyaları temizle
                File[] old = dir.listFiles();
                long nowMs = System.currentTimeMillis();
                if (old != null) {
                    for (File f : old) {
                        if (pendingFiles.isEmpty() || nowMs - f.lastModified() > 10L * 60L * 1000L) f.delete();
                    }
                }
                out = new File(dir, nowMs + "_" + safe);
                long copied = 0;
                try (InputStream in = getContentResolver().openInputStream(targetUri);
                     FileOutputStream fos = new FileOutputStream(out)) {
                    if (in == null) return;
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        copied += n;
                        if (copied > MAX_INCOMING_BYTES) throw new Exception("Dosya çok büyük");
                        fos.write(buf, 0, n);
                    }
                }
                JSONObject j = new JSONObject();
                j.put("url", "/_capacitor_file_" + out.getAbsolutePath());
                j.put("name", name);
                j.put("mime", mime != null ? mime : "");
                pendingFiles.add(j.toString());
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().post(() ->
                        getBridge().getWebView().evaluateJavascript("window.varakCheckIncoming&&window.varakCheckIncoming()", null)
                    );
                }
            } catch (Exception ignored) {
                if (out != null && out.exists()) out.delete();
            }
        }).start();
    }

    private static boolean isAllowedUpdateUrl(String raw, boolean initial) {
        try {
            URL u = new URL(raw);
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost() != null ? u.getHost().toLowerCase(java.util.Locale.ROOT) : "";
            String path = u.getPath() != null ? u.getPath() : "";
            if (initial) {
                return "github.com".equals(host) && path.startsWith("/lyldz/Varak/releases/download/");
            }
            return ("github.com".equals(host) && path.startsWith("/lyldz/Varak/releases/download/"))
                || "objects.githubusercontent.com".equals(host)
                || "release-assets.githubusercontent.com".equals(host);
        } catch (Exception e) {
            return false;
        }
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (Exception ignored) {}
        String last = uri.getLastPathSegment();
        return last != null ? last : "";
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    private SecretKey getOrCreateSecretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias("varak_conn_key")) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry("varak_conn_key", null)).getSecretKey();
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder("varak_conn_key", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return kg.generateKey();
    }

    private void hideSystemBars() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        c.hide(WindowInsetsCompat.Type.systemBars());
    }
}
