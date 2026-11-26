package io.github.lyldz.varak;

import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.view.WindowManager;

import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

/**
 * Tam ekran (immersive sticky): durum ve gezinme çubukları gizli; ekranın kenarından kaydırınca
 * çubuklar geçici olarak ÜSTÜNE biner, pencere küçülmez → sayfa yeniden dizilmez, titremez.
 */
public class MainActivity extends BridgeActivity {
    // 0 = kapalı, 1 = ses kısma ileri, 2 = ses açma ileri
    private volatile int volMode = 0;

    private class Native {
        @JavascriptInterface public void setVolKeys(String m) { volMode = "down".equals(m) ? 1 : ("up".equals(m) ? 2 : 0); }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (volMode != 0 && (k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
                boolean next = (k == KeyEvent.KEYCODE_VOLUME_DOWN) == (volMode == 1);
                final String js = "window.varakVol&&window.varakVol('" + (next ? "n" : "p") + "')";
                getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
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
        // Klavye açılınca içerik klavyenin üstüne otursun (ayarlardaki giriş alanları için).
        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (v, insets) -> {
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(0, 0, 0, ime.bottom);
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
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    private void hideSystemBars() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        c.hide(WindowInsetsCompat.Type.systemBars());
    }
}
