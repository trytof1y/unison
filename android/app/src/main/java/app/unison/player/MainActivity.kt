package app.unison.player

import android.Manifest
import android.annotation.SuppressLint
import android.app.Dialog
import android.app.UiModeManager
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import kotlin.concurrent.thread

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private val gson = Gson()
    private var authDialog: Dialog? = null
    private var isDark = true
    private var isTv = false
    @Volatile private var inputFocused = false

    private val notifPerm = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val uiModeMgr = getSystemService(UI_MODE_SERVICE) as? UiModeManager
        isTv = BuildConfig.IS_TV || uiModeMgr?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION

        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (isTv) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }

        // Start foreground-capable PlaybackService early so MediaSession is ready
        runCatching { startService(Intent(this, PlaybackService::class.java)) }

        if (Build.VERSION.SDK_INT >= 33) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                notifPerm.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        val app = application as UnisonApp
        val savedTheme = app.db.getSettings()["theme"]?.toString()
        isDark = if (savedTheme == null && isTv) true else savedTheme != "light"

        webView = WebView(this).apply {
            setBackgroundColor(if (isDark) Color.parseColor("#0A0A0C") else Color.parseColor("#F7F6F3"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.allowFileAccess = false
            settings.textZoom = 100
            addJavascriptInterface(UnisonJsBridge(), "UnisonAndroid")
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(msg: android.webkit.ConsoleMessage?): Boolean {
                    if (msg != null) {
                        android.util.Log.w("UnisonJS", "${msg.messageLevel()}: ${msg.message()} (${msg.sourceId()}:${msg.lineNumber()})")
                    }
                    return true
                }
            }
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    ViewCompat.requestApplyInsets(webView)
                    val platform = if (isTv) "android-tv" else "android"
                    view?.evaluateJavascript(
                        "window.__UNISON_TV__ = ${if (isTv) "true" else "false"};" +
                        "document.documentElement.setAttribute('data-platform', '$platform');" +
                        "window.__unisonWindowShown = true; window.dispatchEvent(new CustomEvent('unison-window-shown'));",
                        null
                    )
                }

                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val u = request?.url?.toString() ?: return false
                    if (u.startsWith("http://127.0.0.1") || u.startsWith("http://localhost")) return false
                    openExternal(u)
                    return true
                }
            }
        }
        setContentView(webView)
        applySystemBars(isDark)

        ViewCompat.setOnApplyWindowInsetsListener(webView) { v, insets ->
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            val topPx = insets.getInsets(WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()).top
            val botPx = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            val topDp = (topPx / density).toInt()
            val botDp = (botPx / density).toInt()
            v.post {
                webView.evaluateJavascript(
                    "if(document.documentElement){document.documentElement.style.setProperty('--safe-top','${topDp}px');" +
                    "document.documentElement.style.setProperty('--safe-bottom','${botDp}px');}",
                    null
                )
            }
            insets
        }

        PlaybackService.onStateCallback = { state ->
            emitJs("unison-audio-state", state)
        }
        PlaybackService.onEnergyCallback = { sub, kick, mid ->
            emitJs("unison-audio-energy", listOf(sub, kick, mid))
        }
        PlaybackService.onMediaActionCallback = { action ->
            emitJs("unison-media-action", action)
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('unison-back'));", null)
            }
        })

        webView.loadUrl("http://127.0.0.1:${app.serverPort}/")
    }

    override fun onResume() {
        super.onResume()
        emitJs("unison-window-visible", true)
    }

    override fun onPause() {
        emitJs("unison-window-visible", false)
        super.onPause()
    }

    override fun onDestroy() {
        authDialog?.dismiss()
        PlaybackService.onStateCallback = null
        PlaybackService.onEnergyCallback = null
        PlaybackService.onMediaActionCallback = null
        super.onDestroy()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    emitJs("unison-media-action", "toggle")
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PLAY -> {
                    emitJs("unison-media-action", "play")
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                    emitJs("unison-media-action", "pause")
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_NEXT -> {
                    emitJs("unison-media-action", "next")
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                    emitJs("unison-media-action", "prev")
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_STOP -> {
                    emitJs("unison-media-action", "stop")
                    return true
                }
            }
            if (isTv && authDialog?.isShowing != true && !inputFocused) {
                val tvKey = when (event.keyCode) {
                    KeyEvent.KEYCODE_DPAD_UP -> "ArrowUp"
                    KeyEvent.KEYCODE_DPAD_DOWN -> "ArrowDown"
                    KeyEvent.KEYCODE_DPAD_LEFT -> "ArrowLeft"
                    KeyEvent.KEYCODE_DPAD_RIGHT -> "ArrowRight"
                    KeyEvent.KEYCODE_DPAD_CENTER,
                    KeyEvent.KEYCODE_ENTER,
                    KeyEvent.KEYCODE_NUMPAD_ENTER -> "Enter"
                    KeyEvent.KEYCODE_MENU -> "Menu"
                    else -> null
                }
                if (tvKey != null) {
                    emitJs("unison-tv-key", mapOf("key" to tvKey, "repeat" to (event.repeatCount > 0)))
                    return true
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun applySystemBars(dark: Boolean) {
        isDark = dark
        val bg = if (dark) Color.parseColor("#0A0A0C") else Color.parseColor("#F7F6F3")
        runOnUiThread {
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
            window.decorView.setBackgroundColor(bg)
            webView.setBackgroundColor(bg)
            WindowInsetsControllerCompat(window, window.decorView).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
                if (isTv) {
                    systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(WindowInsetsCompat.Type.systemBars())
                }
            }
        }
    }

    private fun emitJs(eventName: String, payload: Any?) {
        val json = gson.toJson(payload)
        val safeName = eventName.replace("'", "")
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript("window.__unisonEmit && window.__unisonEmit('$safeName', $json);", null)
            }
        }
    }

    private fun openExternal(url: String) {
        if (!(url.startsWith("https://") || url.startsWith("http://"))) return
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun openAuthDialog(provider: String, url: String?) {
        val target = url?.takeIf { it.startsWith("http") } ?: when (provider) {
            "yandex" -> "https://oauth.yandex.ru/authorize?response_type=token&client_id=23cabbbdc6cd418abb4b39c32c41195d"
            "vk" -> "https://oauth.vk.com/authorize?client_id=2685278&scope=1073737727&redirect_uri=https://oauth.vk.com/blank.html&display=page&response_type=token&revoke=1"
            "soundcloud" -> "https://soundcloud.com/signin"
            "youtube" -> "https://music.youtube.com"
            else -> return
        }
        runOnUiThread {
            authDialog?.dismiss()
            val app = application as UnisonApp
            val dialog = Dialog(this, android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen)
            val loginWeb = WebView(this).apply {
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.userAgentString = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"
                webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView?, pageUrl: String?) {
                        val s = pageUrl ?: return
                        if ((provider == "yandex" || provider == "vk") && "access_token=" in s) {
                            dialog.dismiss()
                            thread {
                                runCatching {
                                    if (provider == "yandex") {
                                        val (tok, prof) = app.yandex.verifyAndConnect(s)
                                        app.db.saveAccount("yandex", tok, prof)
                                        emitJs("unison:account-auth", mapOf("provider" to "yandex", "status" to "connected", "profile" to prof))
                                    } else {
                                        val (tok, prof) = app.vk.verifyAndConnect(s, null)
                                        app.db.saveAccount("vk", tok, prof)
                                        emitJs("unison:account-auth", mapOf("provider" to "vk", "status" to "connected", "profile" to prof))
                                    }
                                }.onFailure {
                                    emitJs("unison:account-auth", mapOf("provider" to provider, "status" to "error", "error" to it.message))
                                }
                            }
                        } else if (provider == "soundcloud" && "soundcloud.com" in s && "/signin" !in s) {
                            val cookies = CookieManager.getInstance().getCookie("https://soundcloud.com") ?: ""
                            val m = Regex("""oauth_token=([^;]+)""").find(cookies)
                            if (m != null && m.groupValues[1].length >= 12) {
                                dialog.dismiss()
                                val tok = m.groupValues[1].trim()
                                val prof = AccountProfile("soundcloud", true, display_name = "SoundCloud", subscription_label = I18n.tr("Профиль + OAuth", "Profile + OAuth"))
                                app.db.saveAccount("soundcloud", gson.toJson(mapOf("oauth_token" to tok)), prof)
                                emitJs("unison:account-auth", mapOf("provider" to "soundcloud", "status" to "connected", "profile" to prof))
                            }
                        }
                    }
                }
                loadUrl(target)
            }
            dialog.setContentView(loginWeb)
            dialog.setOnDismissListener { loginWeb.destroy() }
            dialog.show()
            authDialog = dialog
        }
    }

    private fun downloadAndInstallApk(url: String, version: String, expectedSha: String?) {
        thread {
            try {
                if (!url.startsWith("https://github.com/") && !url.startsWith("https://objects.githubusercontent.com/")) {
                    emitJs("unison-update-progress", mapOf("phase" to "error", "error" to I18n.tr("Недопустимый URL обновления.", "Invalid update URL.")))
                    return@thread
                }
                val dir = File(cacheDir, "updates").apply { mkdirs() }
                val apkFile = File(dir, "Unison-$version.apk")
                val req = Request.Builder().url(url).header("User-Agent", "Unison-Android/${BuildConfigVersion.VERSION}").build()
                ProxySupport.direct().newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        emitJs("unison-update-progress", mapOf("phase" to "error", "error" to "HTTP ${resp.code}"))
                        return@thread
                    }
                    val body = resp.body ?: throw RuntimeException("Empty response")
                    val total = body.contentLength()
                    val digest = MessageDigest.getInstance("SHA-256")
                    var done = 0L
                    var lastPct = -1
                    body.byteStream().use { input ->
                        FileOutputStream(apkFile).use { out ->
                            val buf = ByteArray(32 * 1024)
                            while (true) {
                                val n = input.read(buf)
                                if (n <= 0) break
                                out.write(buf, 0, n)
                                digest.update(buf, 0, n)
                                done += n
                                val pct = if (total > 0) ((done * 100) / total).toInt().coerceIn(0, 100) else 0
                                if (pct != lastPct) {
                                    lastPct = pct
                                    emitJs("unison-update-progress", mapOf("phase" to "downloading", "percent" to pct, "downloaded" to done, "total" to total))
                                }
                            }
                        }
                    }
                    if (!expectedSha.isNullOrBlank() && expectedSha.length == 64) {
                        emitJs("unison-update-progress", mapOf("phase" to "verifying", "percent" to 100))
                        val actual = digest.digest().joinToString("") { "%02x".format(it) }
                        if (!actual.equals(expectedSha.trim(), true)) {
                            apkFile.delete()
                            emitJs("unison-update-progress", mapOf("phase" to "error", "error" to I18n.tr("Контрольная сумма SHA-256 не совпала.", "SHA-256 mismatch.")))
                            return@thread
                        }
                    }
                }
                emitJs("unison-update-progress", mapOf("phase" to "launching", "percent" to 100))
                val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apkFile)
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(installIntent)
            } catch (e: Throwable) {
                emitJs("unison-update-progress", mapOf("phase" to "error", "error" to (e.message ?: "Update error")))
            }
        }
    }

    inner class UnisonJsBridge {
        @JavascriptInterface fun getAppVersion(): String = BuildConfigVersion.VERSION
        @JavascriptInterface fun isTv(): Boolean = isTv
        @JavascriptInterface fun setInputFocused(focused: Boolean): Boolean { inputFocused = focused; return true }
        @JavascriptInterface fun setNativeTheme(theme: String): Boolean { applySystemBars(theme == "dark"); return true }
        @JavascriptInterface fun setLanguage(lang: String): Boolean { I18n.setLanguage(lang); return true }
        @JavascriptInterface fun openExternal(url: String): Boolean { openExternal(url); return true }
        @JavascriptInterface fun openAuthWindow(provider: String, url: String?): Boolean { openAuthDialog(provider, url); return true }
        @JavascriptInterface fun closeAuthWindow(): Boolean { runOnUiThread { authDialog?.dismiss() }; return true }
        @JavascriptInterface fun downloadAndInstallUpdate(url: String, version: String, sha256: String?): Boolean {
            downloadAndInstallApk(url, version, sha256); return true
        }
        @JavascriptInterface fun quitApp(): Boolean { runOnUiThread { finishAffinity() }; return true }

        @JavascriptInterface
        fun audioLoad(url: String, autoplay: Boolean, startMs: Double): String {
            PlaybackService.instance?.load(url, autoplay, startMs.toLong())
            return gson.toJson(PlaybackService.getLastState())
        }

        @JavascriptInterface fun audioPlay(): String { PlaybackService.instance?.play(); return gson.toJson(PlaybackService.getLastState()) }
        @JavascriptInterface fun audioPause(): String { PlaybackService.instance?.pause(); return gson.toJson(PlaybackService.getLastState()) }
        @JavascriptInterface fun audioStop(): String { PlaybackService.instance?.stopPlayback(); return gson.toJson(PlaybackService.getLastState()) }
        @JavascriptInterface fun audioSeek(ms: Double): String { PlaybackService.instance?.seekTo(ms.toLong()); return gson.toJson(PlaybackService.getLastState()) }
        @JavascriptInterface fun audioSetVolume(v: Double): Boolean { PlaybackService.instance?.setVolumeLevel(v.toFloat()); return true }
        @JavascriptInterface fun audioSetFade(v: Double): Boolean { PlaybackService.instance?.setFadeLevel(v.toFloat()); return true }
        @JavascriptInterface fun audioSetNormalize(enabled: Boolean): Boolean { PlaybackService.instance?.setNormalizeConfig(enabled); return true }
        @JavascriptInterface fun audioSetAnalyserActive(active: Boolean): Boolean { PlaybackService.instance?.setAnalyserActive(active); return true }
        @JavascriptInterface fun audioGetState(): String = gson.toJson(PlaybackService.getLastState())

        @JavascriptInterface
        fun audioSetEq(enabled: Boolean, gainsJson: String, preampDb: Double): Boolean {
            val type = object : TypeToken<List<Double>>() {}.type
            val gains: List<Double> = runCatching { gson.fromJson<List<Double>>(gainsJson, type) }.getOrDefault(List(10) { 0.0 })
            PlaybackService.instance?.setEqConfig(enabled, gains, preampDb)
            return true
        }

        @JavascriptInterface
        fun audioGetSpectrum(): String {
            val bands = PlaybackService.instance?.getEnergyBands() ?: intArrayOf(0, 0, 0)
            val arr = IntArray(64) { i ->
                when {
                    i < 6 -> bands[0]
                    i < 16 -> bands[1]
                    i < 32 -> bands[2]
                    else -> (bands[2] * 0.5).toInt()
                }
            }
            return gson.toJson(arr)
        }

        @JavascriptInterface
        fun updateMediaMetadata(title: String, artist: String, album: String, artworkUrl: String?) {
            PlaybackService.instance?.updateMetadata(title, artist, album, artworkUrl)
        }
    }
}
