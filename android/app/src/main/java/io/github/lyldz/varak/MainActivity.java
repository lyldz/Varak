package io.github.lyldz.varak;

import android.Manifest;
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
import android.view.KeyEvent;
import android.view.PixelCopy;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;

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
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.TimeUnit;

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
    // 0 = kapalı, 1 = ses kısma ileri, 2 = ses açma ileri
    private volatile int volMode = 0;
    // WebView'e CSS px cinsinden iletilen görünür gezinme çubuğu + çentik güvenli payı (yaprak konumu için).
    private volatile float nativeSafeBottom = 0f;
    private volatile float nativeSafeRight = 0f;
    private boolean imeWasVisible = false;
    private final ConcurrentLinkedQueue<String> pendingFiles = new ConcurrentLinkedQueue<>();
    private final Object secretsLock = new Object();
    private volatile String pendingAction = null;
    private static final int REQ_POST_NOTIF = 7001;
    private static final long MAX_INCOMING_BYTES = 300L * 1024L * 1024L;
    private static final int MAX_CAPTURE_DIM = 4096;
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
        @JavascriptInterface public void setVolKeys(String m) { volMode = "down".equals(m) ? 1 : ("up".equals(m) ? 2 : 0); }

        @JavascriptInterface public String getSafeAreaInsets() {
            return String.format(java.util.Locale.US, "{\"bottom\":%.2f,\"right\":%.2f}", nativeSafeBottom, nativeSafeRight);
        }

        @JavascriptInterface public void setBrightness(float val) {
            runOnUiThread(() -> {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = val < 0f ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : Math.max(0.02f, Math.min(1f, val));
                getWindow().setAttributes(lp);
            });
        }

        // Kitap kıvrımı: WebView'in verilen bölgesini (fiziksel piksel) PixelCopy ile pencereden kopyalar,
        // JPEG/base64 olarak window.varakCaptured(id, dataUrl, ms) ile geri verir. API 26 altı: boş döner.
        @JavascriptInterface public boolean isDeneme() { return getPackageName().endsWith(".deneme"); }

        @JavascriptInterface public boolean canCapture() { return Build.VERSION.SDK_INT >= 26; }

        @JavascriptInterface public void capturePage(int id, float x, float y, float w, float h) {
            runOnUiThread(() -> capture(id, x, y, w, h));
        }

        @JavascriptInterface public void shareText(String title, String text) {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                if (title != null && !title.isEmpty()) i.putExtra(Intent.EXTRA_SUBJECT, title);
                i.putExtra(Intent.EXTRA_TEXT, text != null ? text : "");
                startActivity(Intent.createChooser(i, title != null && !title.isEmpty() ? title : "Paylaş"));
            });
        }

        @JavascriptInterface public void openUrl(String url) {
            if (url == null || url.trim().isEmpty()) return;
            final Uri uri;
            try { uri = Uri.parse(url.trim()); } catch (Exception e) { return; }
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(java.util.Locale.ROOT) : "";
            if (!"https".equals(scheme) && !"http".equals(scheme) && !"mailto".equals(scheme)) return;
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, uri);
                    startActivity(i);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface public void downloadAndInstallApk(String urlStr) {
            if (urlStr == null || urlStr.trim().isEmpty()) return;
            final String initialUrl = urlStr.trim();
            if (!isAllowedUpdateUrl(initialUrl, true)) {
                notifyUpdate(-1, "error", "Geçersiz güncelleme adresi");
                return;
            }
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
                            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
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
            String out = pendingFiles.poll();
            return out != null ? out : "";
        }

        @JavascriptInterface public String pollPendingAction() {
            String out = pendingAction;
            pendingAction = null;
            return out != null ? out : "";
        }

        @JavascriptInterface public boolean hasNotificationPermission() {
            return VarakNotifications.canPost(MainActivity.this);
        }

        @JavascriptInterface public void requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= 33 && !VarakNotifications.canPost(MainActivity.this)) {
                runOnUiThread(() -> ActivityCompat.requestPermissions(
                    MainActivity.this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_POST_NOTIF
                ));
            }
        }

        @JavascriptInterface public void setReadingReminder(boolean enabled, String time, String days) {
            ReadingReminderWorker.configure(MainActivity.this, enabled, time, days);
        }

        @JavascriptInterface public void notifyUpdateAvailable(String version, String notesText) {
            if (version == null || version.trim().isEmpty()) return;
            SharedPreferences sp = getSharedPreferences(UpdateCheckWorker.PREFS_NAME, MODE_PRIVATE);
            if (!sp.getBoolean(UpdateCheckWorker.KEY_ENABLED, true)) return;
            String last = sp.getString(UpdateCheckWorker.KEY_LAST_NOTIFIED, "");
            if (UpdateCheckWorker.cmpVer(version, last) <= 0) return;
            VarakNotifications.showUpdateAvailable(MainActivity.this, version, notesText);
            sp.edit().putString(UpdateCheckWorker.KEY_LAST_NOTIFIED, version.trim()).apply();
        }

        @JavascriptInterface public void notifyLibrary(String title, String body) {
            VarakNotifications.showLibraryNotice(MainActivity.this, title, body);
        }

        @JavascriptInterface public boolean getUpdateNotifEnabled() {
            return getSharedPreferences(UpdateCheckWorker.PREFS_NAME, MODE_PRIVATE)
                .getBoolean(UpdateCheckWorker.KEY_ENABLED, true);
        }

        @JavascriptInterface public void setUpdateNotifEnabled(boolean enabled) {
            getSharedPreferences(UpdateCheckWorker.PREFS_NAME, MODE_PRIVATE)
                .edit().putBoolean(UpdateCheckWorker.KEY_ENABLED, enabled).apply();
            if (enabled) scheduleUpdateCheck();
            else WorkManager.getInstance(MainActivity.this).cancelUniqueWork("varak_update_check");
        }

        // Bağlantı şifreleri: AES/GCM ile AndroidKeyStore anahtarında şifrelenip yedeğe girmeyen ayrı dosyada tutulur.
        @JavascriptInterface public String getSecrets() {
            synchronized (secretsLock) {
                try {
                    SharedPreferences sp = getSharedPreferences("varak_secrets", MODE_PRIVATE);
                    String raw = sp.getString("conn_secrets", null);
                    if (raw == null || raw.isEmpty()) return "{}";
                    byte[] blob = Base64.decode(raw, Base64.NO_WRAP);
                    if (blob.length <= 12) return "{}";
                    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                    c.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), new GCMParameterSpec(128, blob, 0, 12));
                    byte[] plain = c.doFinal(blob, 12, blob.length - 12);
                    return new String(plain, StandardCharsets.UTF_8);
                } catch (Exception e) {
                    return "{}";
                }
            }
        }

        @JavascriptInterface public boolean setSecrets(String json) {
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

        @JavascriptInterface public String saveDownload(String base64, String filename, String mime) {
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
            if (text == null) return false;
            final byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
            final String safe = (filename == null || filename.trim().isEmpty()) ? "dosya.txt"
                    : filename.replaceAll("[/\\\\\\x00]+", "_").trim();
            final String mt = (mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime;
            runOnUiThread(() -> {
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
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (volMode != 0 && (k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    boolean next = (k == KeyEvent.KEYCODE_VOLUME_DOWN) == (volMode == 1);
                    final String js = "window.varakVol&&window.varakVol('" + (next ? "n" : "p") + "')";
                    getBridge().getWebView().post(() -> {
                        if (getBridge() != null && getBridge().getWebView() != null)
                            getBridge().getWebView().evaluateJavascript(js, null);
                    });
                }
            }
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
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
        getBridge().getWebView().addJavascriptInterface(new Native(), "VarakNative");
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
