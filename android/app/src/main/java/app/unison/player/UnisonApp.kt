package app.unison.player

import android.app.Application
import java.net.ServerSocket

class UnisonApp : Application() {
    lateinit var db: UnisonDb
    lateinit var yandex: YandexProvider
    lateinit var spotify: SpotifyProvider
    lateinit var vk: VkProvider
    lateinit var lyricsEngine: LyricsEngine
    lateinit var server: LocalServer
    var serverPort: Int = 41731

    override fun onCreate() {
        super.onCreate()
        db = UnisonDb(this)
        val settings = db.getSettings()
        I18n.setLanguage(settings["language"]?.toString())
        ProxySupport.configure(
            settings["proxy_enabled"] == true,
            settings["proxy_url"]?.toString(),
            settings["proxy_scope"]?.toString()
        )
        yandex = YandexProvider(db.getAccountToken("yandex"))
        spotify = SpotifyProvider(db.getAccountToken("spotify"))
        vk = VkProvider(db.getAccountToken("vk"))
        lyricsEngine = LyricsEngine(db) { yandex }

        serverPort = findFreePort(41731)
        server = LocalServer(this, serverPort, db, yandex, spotify, vk, lyricsEngine)
        server.start(fi.iki.elonen.NanoHTTPD.SOCKET_READ_TIMEOUT, false)
    }

    private fun findFreePort(preferred: Int): Int {
        return runCatching {
            ServerSocket(preferred).use { it.localPort }
        }.getOrElse {
            ServerSocket(0).use { it.localPort }
        }
    }
}
