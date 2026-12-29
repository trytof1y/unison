package app.unison.player

import okhttp3.Authenticator
import okhttp3.Credentials
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.Route
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.URI
import java.util.concurrent.TimeUnit

object ProxySupport {
    @Volatile var enabled: Boolean = false
    @Volatile var proxyUrl: String = ""
    @Volatile var scope: String = "soundcloud_only" // all | foreign | soundcloud_only

    @Volatile private var directClient: OkHttpClient = buildClient(null, null)
    @Volatile private var proxiedClient: OkHttpClient? = null
    @Volatile private var lastKey: String = ""

    fun configure(enabled: Boolean, url: String?, scope: String?) {
        this.enabled = enabled
        this.proxyUrl = url?.trim().orEmpty()
        this.scope = scope?.trim().takeUnless { it.isNullOrEmpty() } ?: "soundcloud_only"
        val key = "${this.enabled}|${this.proxyUrl}"
        if (key != lastKey) {
            lastKey = key
            proxiedClient = if (this.enabled && this.proxyUrl.isNotEmpty()) {
                runCatching { createFromUrl(this.proxyUrl) }.getOrNull()
            } else {
                null
            }
        }
    }

    fun shouldProxy(service: String): Boolean {
        if (!enabled || proxyUrl.isEmpty() || proxiedClient == null) return false
        return when (scope) {
            "all" -> true
            "foreign" -> service != "yandex" && service != "vk"
            "soundcloud_only" -> service == "soundcloud"
            else -> service == "soundcloud"
        }
    }

    fun clientFor(service: String): OkHttpClient {
        return if (shouldProxy(service)) proxiedClient ?: directClient else directClient
    }

    fun direct(): OkHttpClient = directClient

    fun buildCustomClient(url: String, timeoutSec: Long = 12): OkHttpClient {
        return createFromUrl(url.trim(), timeoutSec)
    }

    private fun buildClient(proxy: Proxy?, auth: Pair<String, String>?, timeoutSec: Long = 20): OkHttpClient {
        val b = OkHttpClient.Builder()
            .connectTimeout(timeoutSec, TimeUnit.SECONDS)
            .readTimeout(timeoutSec.coerceAtLeast(30), TimeUnit.SECONDS)
            .writeTimeout(timeoutSec, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
        if (proxy != null) {
            b.proxy(proxy)
        }
        if (auth != null) {
            b.proxyAuthenticator(object : Authenticator {
                override fun authenticate(route: Route?, response: Response): Request? {
                    if (response.request.header("Proxy-Authorization") != null) return null
                    val cred = Credentials.basic(auth.first, auth.second)
                    return response.request.newBuilder()
                        .header("Proxy-Authorization", cred)
                        .build()
                }
            })
        }
        return b.build()
    }

    private fun createFromUrl(raw: String, timeoutSec: Long = 20): OkHttpClient {
        val normalized = if ("://" in raw) raw else "http://$raw"
        val uri = URI(normalized)
        val scheme = uri.scheme?.lowercase() ?: throw IllegalArgumentException("Invalid proxy URL")
        val host = uri.host ?: throw IllegalArgumentException("Missing proxy host")
        val port = if (uri.port > 0) uri.port else when (scheme) {
            "socks5", "socks5h", "socks4" -> 1080
            "https" -> 443
            else -> 8080
        }
        val type = when {
            scheme.startsWith("socks") -> Proxy.Type.SOCKS
            else -> Proxy.Type.HTTP
        }
        val auth = uri.userInfo?.let { info ->
            val parts = info.split(":", limit = 2)
            parts[0] to (parts.getOrNull(1) ?: "")
        }
        return buildClient(Proxy(type, InetSocketAddress(host, port)), auth, timeoutSec)
    }

    fun validateUrl(raw: String?): String {
        val s = raw?.trim().orEmpty()
        if (s.isEmpty()) return ""
        val normalized = if ("://" in s) s else "http://$s"
        val uri = URI(normalized)
        val scheme = uri.scheme?.lowercase() ?: ""
        if (scheme !in listOf("http", "https", "socks5", "socks5h", "socks4")) {
            throw IllegalArgumentException(I18n.tr("Неподдерживаемый протокол прокси.", "Unsupported proxy protocol."))
        }
        if (uri.host.isNullOrBlank()) {
            throw IllegalArgumentException(I18n.tr("Укажите хост прокси.", "Proxy host is required."))
        }
        return normalized
    }

    fun test(rawUrl: String): Map<String, Any?> {
        val t0 = System.currentTimeMillis()
        val c = try {
            val v = validateUrl(rawUrl)
            if (v.isEmpty()) directClient else buildCustomClient(v, 10)
        } catch (e: Throwable) {
            return mapOf("ok" to false, "error" to (e.message ?: "Invalid proxy"))
        }
        var exitIp: String? = null
        var ytOk = false
        var ytMs: Long? = null
        var scOk = false
        var scMs: Long? = null
        try {
            c.newCall(Request.Builder().url("https://api.ipify.org?format=text").build()).execute().use { r ->
                if (r.isSuccessful) exitIp = r.body?.string()?.trim()
            }
        } catch (_: Throwable) {}
        try {
            val s = System.currentTimeMillis()
            c.newCall(Request.Builder().url("https://www.youtube.com/generate_204").build()).execute().use { r ->
                ytOk = r.code in 200..399
                ytMs = System.currentTimeMillis() - s
            }
        } catch (_: Throwable) {}
        try {
            val s = System.currentTimeMillis()
            c.newCall(Request.Builder().url("https://soundcloud.com/").build()).execute().use { r ->
                scOk = r.code in 200..399
                scMs = System.currentTimeMillis() - s
            }
        } catch (_: Throwable) {}
        val ok = exitIp != null || ytOk || scOk
        return mapOf(
            "ok" to ok,
            "exit_ip" to exitIp,
            "youtube_ok" to ytOk,
            "youtube_ms" to ytMs,
            "soundcloud_ok" to scOk,
            "soundcloud_ms" to scMs,
            "elapsed_ms" to (System.currentTimeMillis() - t0),
            "error" to if (!ok) I18n.tr("Не удалось подключиться через прокси", "Failed to connect via proxy") else null
        )
    }
}
