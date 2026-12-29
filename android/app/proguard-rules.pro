# Keep Gson models & JS bridge
-keepattributes *Annotation*
-keep class app.unison.player.** { *; }
-keepclassmembers class app.unison.player.MainActivity$UnisonJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-dontwarn org.schabi.newpipe.**
-dontwarn org.mozilla.javascript.**
