# JavaScript entry points called by WebView and Capacitor.
-keepattributes RuntimeVisibleAnnotations,SourceFile,LineNumberTable
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }

# VarakNative is MainActivity.Native.
-keep class io.github.lyldz.varak.MainActivity { *; }
-keep class io.github.lyldz.varak.MainActivity$Native { *; }

# Manifest entry points.
-keep class androidx.core.content.FileProvider { *; }

# WorkManager persists worker class names and instantiates them by reflection.
-keep class io.github.lyldz.varak.VarakNotifications { *; }
-keep class io.github.lyldz.varak.ReadingReminderWorker { *; }
-keep class io.github.lyldz.varak.UpdateCheckWorker { *; }
