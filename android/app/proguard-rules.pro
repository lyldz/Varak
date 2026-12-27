# JavaScript entry points called by WebView and Capacitor.
-keepattributes RuntimeVisibleAnnotations,SourceFile,LineNumberTable
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }

# VarakNative is MainActivity.Native. VarakSecrets and VarakTtsNative are
# WebMessage listener names registered by MainActivity.
-keep class io.github.lyldz.varak.MainActivity { *; }
-keep class io.github.lyldz.varak.MainActivity$Native { *; }
-keep class io.github.lyldz.varak.TtsPlaybackBridge { *; }
-keep interface io.github.lyldz.varak.TtsPlaybackBridge$EventSink { *; }

# Manifest entry points, including TTS media buttons and the noisy-audio receiver.
-keep class androidx.core.content.FileProvider { *; }
-keep class io.github.lyldz.varak.TtsPlaybackService { *; }
-keep class io.github.lyldz.varak.TtsPlaybackService$ButtonReceiver { *; }
-keep class io.github.lyldz.varak.TtsPlaybackService$* extends android.content.BroadcastReceiver { *; }

# WorkManager persists worker class names and instantiates them by reflection.
-keep class io.github.lyldz.varak.VarakNotifications { *; }
-keep class io.github.lyldz.varak.ReadingReminderWorker { *; }
-keep class io.github.lyldz.varak.UpdateCheckWorker { *; }
