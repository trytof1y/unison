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
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        android.util.Log.i("UnisonJS", "onCreate isTv=$isTv port=${app.serverPort} savedTheme=$savedTheme isDark=$isDark")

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
                override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    android.util.Log.i("UnisonJS", "onPageStarted: $url")
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    android.util.Log.i("UnisonJS", "onPageFinished: $url")
                    ViewCompat.requestApplyInsets(webView)
                    val platform = if (isTv) "android-tv" else "android"
                    view?.evaluateJavascript(
                        "window.__UNISON_TV__ = ${if (isTv) "true" else "false"};" +
                        "document.documentElement.setAttribute('data-platform', '$platform');" +
                        "window.__unisonWindowShown = true; window.dispatchEvent(new CustomEvent('unison-window-shown'));",
                        null
                    )
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: android.webkit.WebResourceError?
                ) {
                    super.onReceivedError(view, request, error)
                    android.util.Log.e("UnisonJS", "onReceivedError: ${request?.url} code=${error?.errorCode} desc=${error?.description}")
                }

                override fun onReceivedHttpError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    errorResponse: android.webkit.WebResourceResponse?
                ) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    android.util.Log.e("UnisonJS", "onReceivedHttpError: ${request?.url} status=${errorResponse?.statusCode}")
                }

                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: android.webkit.RenderProcessGoneDetail?
                ): Boolean {
                    android.util.Log.e("UnisonJS", "onRenderProcessGone: didCrash=${detail?.didCrash()}")
                    runOnUiThread {
                        runCatching {
                            val app = application as UnisonApp
                            webView.loadUrl("http://127.0.0.1:${app.serverPort}/")
                        }
                    }
                    return true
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
            val navBotPx = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            val imeBotPx = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            val topDp = (topPx / density).toInt()
            val botDp = (navBotPx / density).toInt()
            val imeDp = (imeBotPx / density).toInt()
            // Resize WebView bottom margin/padding when IME opens on Android 15 edge-to-edge
            v.setPadding(0, 0, 0, if (imeBotPx > navBotPx) imeBotPx else 0)
            v.post {
                webView.evaluateJavascript(
                    "if(document.documentElement){document.documentElement.style.setProperty('--safe-top','${topDp}px');" +
                    "document.documentElement.style.setProperty('--safe-bottom','${if (imeBotPx > navBotPx) 0 else botDp}px');" +
                    "document.documentElement.style.setProperty('--ime-bottom','${imeDp}px');}",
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
                    emitJs("unison-media-action", "play_pause")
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
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    val cur = (PlaybackService.getLastState()["position_ms"] as? Long) ?: 0L
                    PlaybackService.instance?.seekTo(cur + 10_000L)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_REWIND -> {
                    val cur = (PlaybackService.getLastState()["position_ms"] as? Long) ?: 0L
                    PlaybackService.instance?.seekTo((cur - 10_000L).coerceAtLeast(0L))
                    return true
                }
                KeyEvent.KEYCODE_BUTTON_B -> {
                    emitJs("unison-back", true)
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
        android.util.Log.i("UnisonJS", "openAuthDialog provider=$provider target=$target isTv=$isTv")
        runOnUiThread {
            authDialog?.dismiss()
            val app = application as UnisonApp
            val dialog = Dialog(this, android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen)
            val darkBg = Color.parseColor("#0A0A0C")
            val barBg = Color.parseColor("#141418")
            val rootLayout = android.widget.LinearLayout(this).apply {
                orientation = android.widget.LinearLayout.VERTICAL
                setBackgroundColor(darkBg)
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            }

            val topBar = android.widget.LinearLayout(this).apply {
                orientation = android.widget.LinearLayout.HORIZONTAL
                gravity = android.view.Gravity.CENTER_VERTICAL
                setBackgroundColor(barBg)
                val padH = (20 * resources.displayMetrics.density).toInt()
                val padV = (10 * resources.displayMetrics.density).toInt()
                setPadding(padH, padV, padH, padV)
                layoutParams = android.widget.LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            }
            ViewCompat.setOnApplyWindowInsetsListener(topBar) { view, insets ->
                val sysTop = insets.getInsets(
                    WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
                ).top
                val padH = (20 * resources.displayMetrics.density).toInt()
                val padV = (10 * resources.displayMetrics.density).toInt()
                view.setPadding(padH, padV + sysTop, padH, padV)
                insets
            }
            val statusText = android.widget.TextView(this).apply {
                text = if (isTv) {
                    I18n.tr("Вход ($provider) · Назад — закрыть", "Sign in ($provider) · Back to close")
                } else {
                    I18n.tr("Загрузка окна входа ($provider)...", "Loading sign-in ($provider)...")
                }
                setTextColor(Color.parseColor("#F7F6F3"))
                textSize = if (isTv) 16f else 14f
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
                layoutParams = android.widget.LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
            val doneBtn = if (provider == "youtube") {
                android.widget.Button(this).apply {
                    text = I18n.tr("Готово", "Done")
                    setTextColor(Color.parseColor("#0A0A0C"))
                    setBackgroundColor(Color.parseColor("#F7F6F3"))
                    isFocusable = true
                    setOnClickListener {
                        dialog.dismiss()
                        val prof = AccountProfile("youtube", true, display_name = "YouTube Music", subscription_label = "YouTube / YT Music")
                        app.db.saveAccount("youtube", "{}", prof)
                        emitJs("unison:account-auth", mapOf("provider" to "youtube", "status" to "connected", "profile" to prof))
                    }
                }
            } else null
            val closeBtn = android.widget.Button(this).apply {
                text = I18n.tr("Закрыть", "Close")
                setTextColor(Color.parseColor("#F7F6F3"))
                setBackgroundColor(Color.parseColor("#2A2A32"))
                isFocusable = true
                setOnClickListener { dialog.dismiss() }
            }
            topBar.addView(statusText)
            doneBtn?.let {
                val lp = android.widget.LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { rightMargin = (8 * resources.displayMetrics.density).toInt() }
                it.layoutParams = lp
                topBar.addView(it)
            }
            topBar.addView(closeBtn)

            val progressBar = android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                isIndeterminate = false
                max = 100
                progress = 15
                layoutParams = android.widget.LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    (3 * resources.displayMetrics.density).toInt().coerceAtLeast(3)
                )
            }

            val handledToken = java.util.concurrent.atomic.AtomicBoolean(false)
            fun tryFinishWithUrl(rawUrl: String) {
                if ((provider == "yandex" || provider == "vk") && "access_token=" in rawUrl && handledToken.compareAndSet(false, true)) {
                    android.util.Log.i("UnisonJS", "auth token captured for $provider")
                    dialog.dismiss()
                    thread {
                        runCatching {
                            if (provider == "yandex") {
                                val (tok, prof) = app.yandex.verifyAndConnect(rawUrl)
                                app.db.saveAccount("yandex", tok, prof)
                                emitJs("unison:account-auth", mapOf("provider" to "yandex", "status" to "connected", "profile" to prof))
                            } else {
                                val (tok, prof) = app.vk.verifyAndConnect(rawUrl, null)
                                app.db.saveAccount("vk", tok, prof)
                                emitJs("unison:account-auth", mapOf("provider" to "vk", "status" to "connected", "profile" to prof))
                            }
                        }.onFailure {
                            android.util.Log.e("UnisonJS", "auth verify failed for $provider: ${it.message}")
                            emitJs("unison:account-auth", mapOf("provider" to provider, "status" to "error", "error" to it.message))
                        }
                    }
                } else if (provider == "soundcloud" && "soundcloud.com" in rawUrl && "/signin" !in rawUrl && handledToken.compareAndSet(false, true)) {
                    val cookies = CookieManager.getInstance().getCookie("https://soundcloud.com") ?: ""
                    val m = Regex("""oauth_token=([^;]+)""").find(cookies)
                    if (m != null && m.groupValues[1].length >= 12) {
                        dialog.dismiss()
                        val tok = m.groupValues[1].trim()
                        val prof = AccountProfile("soundcloud", true, display_name = "SoundCloud", subscription_label = I18n.tr("Профиль + OAuth", "Profile + OAuth"))
                        app.db.saveAccount("soundcloud", gson.toJson(mapOf("oauth_token" to tok)), prof)
                        emitJs("unison:account-auth", mapOf("provider" to "soundcloud", "status" to "connected", "profile" to prof))
                    } else {
                        handledToken.set(false)
                    }
                }
            }

            val loginWeb = WebView(this).apply {
                setBackgroundColor(darkBg)
                layoutParams = android.widget.LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    0,
                    1f
                )
                isFocusable = true
                isFocusableInTouchMode = true
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.javaScriptCanOpenWindowsAutomatically = true
                settings.useWideViewPort = true
                settings.loadWithOverviewMode = true
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                settings.cacheMode = WebSettings.LOAD_DEFAULT
                if (isTv) {
                    settings.userAgentString = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                } else {
                    settings.userAgentString = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"
                }
                CookieManager.getInstance().setAcceptCookie(true)
                CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)

                webChromeClient = object : WebChromeClient() {
                    override fun onProgressChanged(view: WebView?, newProgress: Int) {
                        progressBar.progress = newProgress
                        progressBar.visibility = if (newProgress >= 100) android.view.View.GONE else android.view.View.VISIBLE
                    }
                    override fun onConsoleMessage(msg: android.webkit.ConsoleMessage?): Boolean {
                        if (msg != null) {
                            android.util.Log.w("UnisonJS", "authConsole ${msg.messageLevel()}: ${msg.message()}")
                        }
                        return true
                    }
                }

                webViewClient = object : WebViewClient() {
                    override fun onPageStarted(view: WebView?, pageUrl: String?, favicon: android.graphics.Bitmap?) {
                        val s = pageUrl ?: return
                        android.util.Log.i("UnisonJS", "auth onPageStarted: $s")
                        statusText.text = s.removePrefix("https://").removePrefix("http://").take(64)
                        tryFinishWithUrl(s)
                    }

                    override fun doUpdateVisitedHistory(view: WebView?, pageUrl: String?, isReload: Boolean) {
                        val s = pageUrl ?: return
                        tryFinishWithUrl(s)
                    }

                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        val u = request?.url?.toString() ?: return false
                        if (u.startsWith("http://") || u.startsWith("https://")) {
                            tryFinishWithUrl(u)
                            return false
                        }
                        return true
                    }

                    override fun onPageFinished(view: WebView?, pageUrl: String?) {
                        val s = pageUrl ?: return
                        android.util.Log.i("UnisonJS", "auth onPageFinished: $s")
                        tryFinishWithUrl(s)
                    }

                    override fun onReceivedError(
                        view: WebView?,
                        request: WebResourceRequest?,
                        error: android.webkit.WebResourceError?
                    ) {
                        super.onReceivedError(view, request, error)
                        if (request?.isForMainFrame == true) {
                            val msg = "${error?.errorCode}: ${error?.description}"
                            android.util.Log.e("UnisonJS", "auth onReceivedError: ${request.url} $msg")
                            statusText.text = I18n.tr("Ошибка загрузки: $msg", "Load error: $msg")
                        }
                    }

                    override fun onReceivedHttpError(
                        view: WebView?,
                        request: WebResourceRequest?,
                        errorResponse: android.webkit.WebResourceResponse?
                    ) {
                        super.onReceivedHttpError(view, request, errorResponse)
                        if (request?.isForMainFrame == true) {
                            android.util.Log.e("UnisonJS", "auth HTTP ${errorResponse?.statusCode} for ${request.url}")
                            statusText.text = "HTTP ${errorResponse?.statusCode}: ${request.url?.host}"
                        }
                    }
                }
                loadUrl(target)
            }

            rootLayout.addView(topBar)
            rootLayout.addView(progressBar)
            rootLayout.addView(loginWeb)
            dialog.window?.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(darkBg))
            dialog.setContentView(rootLayout)
            dialog.setOnKeyListener { _, keyCode, event ->
                if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                    if (loginWeb.canGoBack()) {
                        loginWeb.goBack()
                    } else {
                        dialog.dismiss()
                    }
                    true
                } else false
            }
            dialog.setOnDismissListener {
                if (!handledToken.get()) {
                    emitJs("unison:account-auth", mapOf("provider" to provider, "status" to "cancelled"))
                }
                runCatching {
                    rootLayout.removeView(loginWeb)
                    loginWeb.stopLoading()
                    loginWeb.clearHistory()
                    loginWeb.destroy()
                }
                if (authDialog === dialog) authDialog = null
            }
            dialog.show()
            loginWeb.requestFocus()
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
                ProxySupport.clientFor("github").newCall(req).execute().use { resp ->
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
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
                    emitJs(
                        "unison-update-progress",
                        mapOf(
                            "phase" to "error",
                            "error" to I18n.tr(
                                "Разрешите установку из неизвестных источников для Unison и повторите.",
                                "Allow installing unknown apps for Unison and retry."
                            )
                        )
                    )
                    runOnUiThread {
                        runCatching {
                            val permIntent = Intent(
                                android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:$packageName")
                            ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                            startActivity(permIntent)
                        }
                    }
                    return@thread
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
        @JavascriptInterface fun moveTaskToBack(): Boolean { runOnUiThread { moveTaskToBack(true) }; return true }

        @JavascriptInterface
        fun saveImageToGallery(base64Png: String, filename: String): Boolean {
            return runCatching {
                val clean = base64Png.substringAfter("base64,").trim()
                val bytes = android.util.Base64.decode(clean, android.util.Base64.DEFAULT)
                val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "unison-quote.png" }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = android.content.ContentValues().apply {
                        put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, safeName)
                        put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png")
                        put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, android.os.Environment.DIRECTORY_PICTURES + "/Unison")
                        put(android.provider.MediaStore.Images.Media.IS_PENDING, 1)
                    }
                    val uri = contentResolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                        ?: return false
                    contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return false
                    values.clear()
                    values.put(android.provider.MediaStore.Images.Media.IS_PENDING, 0)
                    contentResolver.update(uri, values, null, null)
                    true
                } else {
                    val dir = File(cacheDir, "quotes").apply { mkdirs() }
                    val f = File(dir, safeName)
                    FileOutputStream(f).use { it.write(bytes) }
                    val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", f)
                    val share = Intent(Intent.ACTION_SEND).apply {
                        type = "image/png"
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    runOnUiThread {
                        runCatching { startActivity(Intent.createChooser(share, I18n.tr("Сохранить цитату", "Save quote"))) }
                    }
                    true
                }
            }.getOrDefault(false)
        }

        @JavascriptInterface
        fun audioLoad(url: String, autoplay: Boolean, startMs: Double): String {
            val svc = PlaybackService.instance
            if (svc != null) svc.load(url, autoplay, startMs.toLong())
            else PlaybackService.pendingLoad = Triple(url, autoplay, startMs.toLong())
            return gson.toJson(PlaybackService.getLastState())
        }

        @JavascriptInterface fun audioPlay(): String { PlaybackService.instance?.play(); return gson.toJson(PlaybackService.getLastState()) }
        @JavascriptInterface fun audioPause(): String { PlaybackService.instance?.pause(); return gson.toJson(PlaybackService.getLastState()) }
        @JavascriptInterface fun audioStop(): String { PlaybackService.instance?.stopPlayback(); return gson.toJson(PlaybackService.getLastState()) }
        @JavascriptInterface fun audioSeek(ms: Double): String { PlaybackService.instance?.seekTo(ms.toLong()); return gson.toJson(PlaybackService.getLastState()) }
        @JavascriptInterface fun audioSetVolume(v: Double): Boolean {
            val f = v.toFloat()
            val svc = PlaybackService.instance
            if (svc != null) svc.setVolumeLevel(f) else PlaybackService.pendingVolume = f
            return true
        }
        @JavascriptInterface fun audioSetFade(v: Double): Boolean { PlaybackService.instance?.setFadeLevel(v.toFloat()); return true }
        @JavascriptInterface fun audioSetNormalize(enabled: Boolean): Boolean {
            val svc = PlaybackService.instance
            if (svc != null) svc.setNormalizeConfig(enabled) else PlaybackService.pendingNormalize = enabled
            return true
        }
        @JavascriptInterface fun audioSetBalance(bal: Double): Boolean {
            val f = bal.toFloat()
            val svc = PlaybackService.instance
            if (svc != null) svc.setBalanceConfig(f) else PlaybackService.pendingBalance = f
            return true
        }
        @JavascriptInterface fun audioSetAnalyserActive(active: Boolean): Boolean { PlaybackService.instance?.setAnalyserActive(active); return true }
        @JavascriptInterface fun audioGetState(): String = gson.toJson(PlaybackService.getLastState())

        @JavascriptInterface
        fun audioSetEq(enabled: Boolean, gainsJson: String, preampDb: Double): Boolean {
            val type = object : TypeToken<List<Double>>() {}.type
            val gains: List<Double> = runCatching { gson.fromJson<List<Double>>(gainsJson, type) }.getOrDefault(List(10) { 0.0 })
            val svc = PlaybackService.instance
            if (svc != null) svc.setEqConfig(enabled, gains, preampDb)
            else PlaybackService.pendingEq = Triple(enabled, gains, preampDb)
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
            val svc = PlaybackService.instance
            if (svc != null) svc.updateMetadata(title, artist, album, artworkUrl)
            else PlaybackService.pendingMetadata = listOf(title, artist, album, artworkUrl)
        }
    }
}
