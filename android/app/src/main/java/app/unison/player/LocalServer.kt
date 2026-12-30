package app.unison.player

import android.content.Context
import android.webkit.MimeTypeMap
import com.google.gson.Gson
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.reflect.TypeToken
import fi.iki.elonen.NanoHTTPD
import okhttp3.Request
import java.io.ByteArrayInputStream
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class LocalServer(
    private val context: Context,
    port: Int,
    private val db: UnisonDb,
    private val yandex: YandexProvider,
    private val spotify: SpotifyProvider,
    private val vk: VkProvider,
    private val lyricsEngine: LyricsEngine
) : NanoHTTPD("127.0.0.1", port) {

    private val gson = Gson()
    private val pool = Executors.newCachedThreadPool()

    private val eqFrequencies = listOf(32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000)
    private val eqPresets = linkedMapOf(
        "Flat" to listOf(0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
        "Bass Boost" to listOf(6, 5, 4, 2, 0, 0, 0, 0, 0, 0),
        "Vocal" to listOf(-2, -1, 0, 2, 4, 4, 3, 1, 0, -1),
        "Electronic" to listOf(4.5, 4, 1.5, 0, -1.5, 1, 2.5, 3.5, 4.5, 4),
        "Rock" to listOf(4.5, 3, 1.5, -1, -1.5, 0.5, 2.5, 3.5, 4, 4.5),
        "Acoustic" to listOf(3, 2, 1, 0.5, 1.5, 1.5, 2.5, 3, 2.5, 1.5),
        "Late Night" to listOf(3, 2.5, 1, 0, -1, -1, 0, 1, 2, 2),
        "Studio Clear" to listOf(1.5, 1, 0, -0.5, 0, 1, 1.5, 2.5, 3, 3.5),
    )

    @Volatile private var updateCache: Pair<Long, Map<String, Any?>>? = null
    private val streamCache = ConcurrentHashMap<String, Pair<Long, StreamInfo>>()

    override fun serve(session: IHTTPSession): Response {
        val uri = session.uri ?: "/"
        val method = session.method
        if (method == Method.OPTIONS) {
            return withCors(newFixedLengthResponse(Response.Status.OK, "text/plain", ""))
        }
        return try {
            if (uri.startsWith("/api/")) {
                withCors(handleApi(session, uri, method))
            } else {
                serveStatic(uri)
            }
        } catch (e: ApiError) {
            val st = Response.Status.lookup(e.statusCode) ?: Response.Status.BAD_REQUEST
            withCors(jsonResp(st, mapOf("detail" to e.message)))
        } catch (e: Throwable) {
            withCors(jsonResp(Response.Status.INTERNAL_ERROR, mapOf("detail" to (e.message ?: "Server error"))))
        }
    }

    private fun withCors(r: Response): Response {
        r.addHeader("Access-Control-Allow-Origin", "*")
        r.addHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        r.addHeader("Access-Control-Allow-Headers", "Content-Type, Range")
        return r
    }

    private fun jsonResp(status: Response.Status, body: Any?): Response {
        return newFixedLengthResponse(status, "application/json; charset=utf-8", gson.toJson(body))
    }

    private fun okJson(body: Any?): Response = jsonResp(Response.Status.OK, body)

    private fun readBody(session: IHTTPSession): String {
        if (session.method == Method.PATCH || session.method == Method.PUT) {
            val len = session.headers["content-length"]?.toIntOrNull() ?: 0
            if (len > 0) {
                return runCatching {
                    val buf = ByteArray(len)
                    var read = 0
                    val inp = session.inputStream
                    while (read < len) {
                        val n = inp.read(buf, read, len - read)
                        if (n <= 0) break
                        read += n
                    }
                    String(buf, 0, read, Charsets.UTF_8)
                }.getOrDefault("")
            }
            val map = HashMap<String, String>()
            runCatching { session.parseBody(map) }
            val tempPath = map["content"]
            if (!tempPath.isNullOrBlank()) {
                return runCatching {
                    val f = java.io.File(tempPath)
                    val s = f.readText(Charsets.UTF_8)
                    f.delete()
                    s
                }.getOrDefault("")
            }
            return map["postData"] ?: ""
        }
        val map = HashMap<String, String>()
        runCatching { session.parseBody(map) }
        return map["postData"] ?: map["content"]?.let { path ->
            runCatching {
                val f = java.io.File(path)
                if (f.exists()) f.readText(Charsets.UTF_8).also { f.delete() } else ""
            }.getOrDefault("")
        } ?: ""
    }

    private fun bodyJson(session: IHTTPSession): JsonObject {
        val raw = readBody(session).ifBlank { "{}" }
        return runCatching { JsonParser.parseString(raw).asJsonObject }.getOrDefault(JsonObject())
    }

    private fun param(session: IHTTPSession, key: String): String? = session.parameters[key]?.firstOrNull()

    private fun serveStatic(rawUri: String): Response {
        val clean = rawUri.substringBefore('?').trimStart('/')
        val candidate = if (clean.isEmpty()) "index.html" else clean
        val assetPath = "www/$candidate"
        val stream = runCatching { context.assets.open(assetPath) }.getOrNull()
            ?: runCatching { context.assets.open("www/index.html") }.getOrNull()
            ?: return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Frontend bundle missing")
        val bytes = stream.use { it.readBytes() }
        val ext = candidate.substringAfterLast('.', "").lowercase()
        val mime = when (ext) {
            "html", "" -> "text/html; charset=utf-8"
            "js", "mjs" -> "application/javascript; charset=utf-8"
            "css" -> "text/css; charset=utf-8"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "ico" -> "image/x-icon"
            "json" -> "application/json; charset=utf-8"
            "woff2" -> "font/woff2"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        }
        val resp = newFixedLengthResponse(
            Response.Status.OK,
            mime,
            java.io.ByteArrayInputStream(bytes),
            bytes.size.toLong()
        )
        if (ext == "html" || ext == "") {
            resp.addHeader("Cache-Control", "no-store")
        }
        return resp
    }

    @Suppress("UNCHECKED_CAST")
    private fun handleApi(session: IHTTPSession, uri: String, method: Method): Response {
        // ---- Providers & Accounts ----
        if (uri == "/api/providers" && method == Method.GET) {
            return okJson(listProviders())
        }
        if (uri == "/api/accounts" && method == Method.GET) {
            val profs = listOfNotNull(
                db.getAccountProfile("yandex"),
                db.getAccountProfile("spotify"),
                db.getAccountProfile("vk"),
                db.getAccountProfile("youtube"),
                db.getAccountProfile("soundcloud")
            )
            return okJson(profs)
        }
        if (uri == "/api/accounts/yandex/oauth-info") {
            return okJson(
                mapOf(
                    "oauth_url" to "https://oauth.yandex.ru/authorize?response_type=token&client_id=23cabbbdc6cd418abb4b39c32c41195d",
                    "instructions" to listOf(
                        I18n.tr("Нажмите «Войти в приложении» или скопируйте ссылку с #access_token=...", "Tap Sign in or paste the redirect URL with #access_token=...")
                    )
                )
            )
        }
        if (uri == "/api/accounts/vk/oauth-info") {
            return okJson(
                mapOf(
                    "oauth_url" to "https://oauth.vk.com/authorize?client_id=2685278&scope=1073737727&redirect_uri=https://oauth.vk.com/blank.html&display=page&response_type=token&revoke=1",
                    "instructions" to listOf(
                        I18n.tr("Войдите в VK и скопируйте ссылку с #access_token=...", "Sign in to VK and paste the redirect URL with #access_token=...")
                    )
                )
            )
        }
        if (uri == "/api/accounts/yandex") {
            if (method == Method.GET) return okJson(db.getAccountProfile("yandex") ?: AccountProfile("yandex", false))
            if (method == Method.DELETE) {
                yandex.token = null; db.deleteAccount("yandex"); return okJson(mapOf("connected" to false))
            }
            if (method == Method.POST) {
                val b = bodyJson(session)
                val tok = b.get("token")?.asString.orEmpty()
                val (clean, prof) = yandex.verifyAndConnect(tok)
                db.saveAccount("yandex", clean, prof)
                return okJson(prof)
            }
        }
        if (uri == "/api/accounts/spotify/oauth-start" && method == Method.POST) {
            throw ApiError(
                400,
                I18n.tr(
                    "Вход в Spotify через браузер не поддерживается на Android. Вставьте Access Token вручную.",
                    "Browser OAuth for Spotify is not supported on Android. Paste your Access Token manually."
                )
            )
        }
        if (uri == "/api/accounts/spotify") {
            if (method == Method.DELETE) {
                spotify.token = null; db.deleteAccount("spotify"); return okJson(mapOf("connected" to false))
            }
            if (method == Method.POST) {
                val b = bodyJson(session)
                val tok = b.get("token")?.asString.orEmpty()
                val (clean, prof) = spotify.connectManual(tok)
                db.saveAccount("spotify", clean, prof)
                return okJson(prof)
            }
        }
        if (uri == "/api/accounts/vk") {
            if (method == Method.DELETE) {
                vk.token = null; db.deleteAccount("vk"); return okJson(mapOf("connected" to false))
            }
            if (method == Method.POST) {
                val b = bodyJson(session)
                val tok = b.get("token")?.asString.orEmpty()
                val ua = b.get("user_agent")?.takeIf { !it.isJsonNull }?.asString
                val (clean, prof) = vk.verifyAndConnect(tok, ua)
                db.saveAccount("vk", clean, prof)
                return okJson(prof)
            }
        }
        if (uri == "/api/accounts/soundcloud") {
            if (method == Method.DELETE) {
                db.deleteAccount("soundcloud"); return okJson(mapOf("connected" to false))
            }
            if (method == Method.POST) {
                val b = bodyJson(session)
                val profileUrl = b.get("profile_url")?.takeIf { !it.isJsonNull }?.asString.orEmpty()
                val oauth = b.get("oauth_token")?.takeIf { !it.isJsonNull }?.asString.orEmpty()
                if (profileUrl.isBlank() && oauth.isBlank()) {
                    throw ApiError(400, I18n.tr("Укажите профиль или OAuth-токен.", "Provide a profile or OAuth token."))
                }
                val prof = AccountProfile(
                    provider = "soundcloud",
                    connected = true,
                    username = profileUrl.trimEnd('/').substringAfterLast('/').ifEmpty { "soundcloud" },
                    display_name = profileUrl.trimEnd('/').substringAfterLast('/').ifEmpty { "SoundCloud" },
                    subscription_label = if (oauth.isNotBlank()) I18n.tr("Профиль + OAuth", "Profile + OAuth") else I18n.tr("Публичный профиль", "Public profile")
                )
                db.saveAccount("soundcloud", gson.toJson(mapOf("profile_url" to profileUrl, "oauth_token" to oauth)), prof)
                return okJson(prof)
            }
        }
        if (uri == "/api/accounts/youtube") {
            if (method == Method.DELETE) {
                db.deleteAccount("youtube"); return okJson(mapOf("connected" to false))
            }
            if (method == Method.POST) {
                val b = bodyJson(session)
                val disp = b.get("display_name")?.takeIf { !it.isJsonNull }?.asString ?: "YouTube Music"
                val prof = AccountProfile("youtube", true, display_name = disp, subscription_label = "YouTube / YT Music")
                db.saveAccount("youtube", b.toString(), prof)
                return okJson(prof)
            }
        }

        // ---- Account playlists ----
        val accPlMatch = Regex("""^/api/account/([^/]+)/playlists(?:/([^/]+))?$""").find(uri)
        if (accPlMatch != null) {
            val pid = accPlMatch.groupValues[1]
            val plId = accPlMatch.groupValues[2].takeIf { it.isNotBlank() }
            if (plId == null && method == Method.GET) {
                val list = when (pid) {
                    "yandex" -> yandex.getUserPlaylists()
                    "spotify" -> spotify.getUserPlaylists()
                    "vk" -> vk.getUserPlaylists()
                    else -> emptyList()
                }
                return okJson(list)
            }
            if (plId == null && method == Method.POST && pid == "yandex") {
                val name = bodyJson(session).get("name")?.asString.orEmpty()
                return okJson(yandex.createPlaylist(name))
            }
            if (plId != null && method == Method.GET) {
                val det = when (pid) {
                    "yandex" -> yandex.getPlaylistDetail(plId)
                    "spotify" -> spotify.getPlaylistDetail(plId)
                    "vk" -> vk.getPlaylistDetail(plId)
                    else -> throw ApiError(404, I18n.tr("Плейлист не найден.", "Playlist not found."))
                }
                return okJson(det)
            }
            if (plId != null && method == Method.PATCH && pid == "yandex") {
                val name = bodyJson(session).get("name")?.asString.orEmpty()
                return okJson(yandex.renamePlaylist(plId, name))
            }
            if (plId != null && method == Method.DELETE && pid == "yandex") {
                return okJson(mapOf("deleted" to yandex.deletePlaylist(plId)))
            }
        }
        val accPlTrackDel = Regex("""^/api/account/([^/]+)/playlists/([^/]+)/tracks/([^/]+)$""").find(uri)
        if (accPlTrackDel != null && method == Method.DELETE) {
            val pid = accPlTrackDel.groupValues[1]
            val plId = accPlTrackDel.groupValues[2]
            val trId = java.net.URLDecoder.decode(accPlTrackDel.groupValues[3], "UTF-8")
            val pos = param(session, "position")?.toIntOrNull()
            if (pid == "yandex") return okJson(yandex.removeTrackFromPlaylist(plId, trId, pos))
            throw ApiError(400, I18n.tr("Операция не поддерживается для $pid.", "Not supported for $pid."))
        }
        val accPlTrackAdd = Regex("""^/api/account/([^/]+)/playlists/([^/]+)/tracks$""").find(uri)
        if (accPlTrackAdd != null && method == Method.POST) {
            val pid = accPlTrackAdd.groupValues[1]
            val plId = accPlTrackAdd.groupValues[2]
            val trackObj = bodyJson(session).getAsJsonObject("track")
                ?: throw ApiError(400, I18n.tr("Трек не передан.", "Track payload missing."))
            val track = gson.fromJson(trackObj, Track::class.java)
            if (pid == "yandex") {
                val albId = track.album_id ?: track.extra["album_id"]?.toString()
                return okJson(yandex.addTrackToPlaylist(plId, track.track_id, albId))
            }
            throw ApiError(400, I18n.tr("Операция не поддерживается для $pid.", "Not supported for $pid."))
        }
        val syncMatch = Regex("""^/api/account/([^/]+)/sync/([^/]+)$""").find(uri)
        if (syncMatch != null && method == Method.POST) {
            val pid = syncMatch.groupValues[1]
            val plId = syncMatch.groupValues[2]
            val remote = when (pid) {
                "yandex" -> yandex.getPlaylistDetail(plId)
                "spotify" -> spotify.getPlaylistDetail(plId)
                "vk" -> vk.getPlaylistDetail(plId)
                else -> throw ApiError(400, I18n.tr("Не поддерживается", "Not supported"))
            }
            val created = db.createPlaylist(remote.name, remote.description, remote.cover_url, pid, plId)
            return okJson(db.replacePlaylistTracks(created.id, remote.tracks) ?: created)
        }

        // ---- Search & SSE stream ----
        if (uri == "/api/search/suggest" && method == Method.GET) {
            val q = param(session, "q")?.trim().orEmpty()
            if (q.length < 2) {
                return okJson(mapOf("query" to q, "suggestions" to emptyList<String>(), "artists" to emptyList<ArtistSummary>(), "best_track" to null))
            }
            val yaFull = runCatching { yandex.searchFull(q, 3, 0) }.getOrNull()
            val ya = runCatching { yandex.suggest(q) }.getOrDefault(emptyList())
            val yt = if (ya.size < 5) runCatching { NewPipeEngine.suggest(q) }.getOrDefault(emptyList()) else emptyList()
            val merged = (ya + yt).distinct().take(8)
            val artists = yaFull?.second?.take(3) ?: emptyList()
            val bestTrack = yaFull?.first?.firstOrNull()
            return okJson(mapOf("query" to q, "suggestions" to merged, "artists" to artists, "best_track" to bestTrack))
        }
        if (uri == "/api/search" && method == Method.GET) {
            val q = param(session, "q")?.trim().orEmpty()
            val provs = param(session, "providers")?.split(",")?.filter { it.isNotBlank() } ?: listOf("yandex", "youtube", "soundcloud")
            val limit = param(session, "limit")?.toIntOrNull()?.coerceIn(1, 50) ?: 20
            val offset = param(session, "offset")?.toIntOrNull()?.coerceAtLeast(0) ?: 0
            val futures = provs.map { pid ->
                pid to pool.submit<SearchProviderResult> { runSearchProvider(pid, q, limit, offset) }
            }
            val results = futures.map { (pid, f) ->
                runCatching { f.get(10, TimeUnit.SECONDS) }.getOrElse {
                    f.cancel(true)
                    SearchProviderResult(pid, emptyList(), emptyList(), "Timeout", 10_000L, offset, false)
                }
            }
            return okJson(
                SearchResponse(
                    query = q,
                    tracks = results.flatMap { it.tracks },
                    artists = results.flatMap { it.artists },
                    by_provider = results,
                    offset = offset
                )
            )
        }
        if (uri == "/api/search/stream" && method == Method.GET) {
            val q = param(session, "q")?.trim().orEmpty()
            val provs = param(session, "providers")?.split(",")?.filter { it.isNotBlank() } ?: listOf("yandex", "youtube", "soundcloud")
            val limit = param(session, "limit")?.toIntOrNull()?.coerceIn(1, 50) ?: 20
            val offset = param(session, "offset")?.toIntOrNull()?.coerceAtLeast(0) ?: 0
            val pin = PipedInputStream(65536)
            val pout = PipedOutputStream(pin)
            pool.execute {
                try {
                    val ecs = ExecutorCompletionService<SearchProviderResult>(pool)
                    val submitted = provs.map { pid ->
                        ecs.submit { runSearchProvider(pid, q, limit, offset) }
                    }
                    repeat(submitted.size) {
                        val f = ecs.poll(12, TimeUnit.SECONDS) ?: return@repeat
                        val r = runCatching { f.get() }.getOrNull() ?: return@repeat
                        val payload = gson.toJson(mapOf("type" to "provider", "result" to r))
                        synchronized(pout) {
                            pout.write("data: $payload\n\n".toByteArray(Charsets.UTF_8))
                            pout.flush()
                        }
                    }
                } catch (_: Throwable) {
                } finally {
                    runCatching { pout.close() }
                }
            }
            val resp = newChunkedResponse(Response.Status.OK, "text/event-stream; charset=utf-8", pin)
            resp.addHeader("Cache-Control", "no-cache")
            return resp
        }

        // ---- Artists & Albums ----
        val artistTracksMatch = Regex("""^/api/artist/([^/]+)/([^/]+)/tracks$""").find(uri)
        if (artistTracksMatch != null && method == Method.GET) {
            val pid = artistTracksMatch.groupValues[1]
            val aid = artistTracksMatch.groupValues[2]
            val kind = param(session, "kind") ?: "popular"
            val offset = param(session, "offset")?.toIntOrNull() ?: 0
            val limit = param(session, "limit")?.toIntOrNull() ?: 30
            if (pid == "yandex") return okJson(yandex.getArtistTracks(aid, kind, offset, limit))
            val tracks = runSearchProvider(pid, param(session, "name") ?: aid, limit, offset).tracks
            return okJson(mapOf("provider" to pid, "artist_id" to aid, "kind" to kind, "tracks" to tracks, "offset" to offset, "next_offset" to (offset + tracks.size), "total" to tracks.size, "has_more" to false))
        }
        val artistMatch = Regex("""^/api/artist/([^/]+)/([^/]+)$""").find(uri)
        if (artistMatch != null && method == Method.GET) {
            val pid = artistMatch.groupValues[1]
            val aid = artistMatch.groupValues[2]
            if (pid == "yandex") return okJson(yandex.getArtistDetail(aid))
            throw ApiError(404, I18n.tr("Карточка артиста не поддерживается для $pid.", "Artist profile not supported for $pid."))
        }
        if (uri == "/api/artist-by-name" && method == Method.GET) {
            val name = param(session, "name")?.trim().orEmpty()
            val pref = param(session, "provider")
            if (pref == "yandex" || pref.isNullOrBlank()) {
                val (_, artists) = yandex.searchFull(name, 5, 0)
                val first = artists.firstOrNull()
                if (first != null) return okJson(yandex.getArtistDetail(first.artist_id))
            }
            val pid = pref ?: "youtube"
            val res = runSearchProvider(pid, name, 20, 0)
            return okJson(
                ArtistDetail(
                    provider = pid,
                    artist_id = name,
                    name = name,
                    avatar_url = res.tracks.firstOrNull()?.artwork_url,
                    popular_tracks = res.tracks,
                    recent_tracks = res.tracks.take(10)
                )
            )
        }
        val albumMatch = Regex("""^/api/album/([^/]+)/([^/]+)$""").find(uri)
        if (albumMatch != null && method == Method.GET) {
            val pid = albumMatch.groupValues[1]
            val aid = albumMatch.groupValues[2]
            if (pid == "yandex") return okJson(yandex.getAlbumDetail(aid))
            throw ApiError(404, I18n.tr("Альбом не найден.", "Album not found."))
        }

        // ---- Local playlists ----
        if (uri == "/api/playlists") {
            if (method == Method.GET) return okJson(db.listPlaylists())
            if (method == Method.POST) {
                val b = bodyJson(session)
                return okJson(db.createPlaylist(b.get("name")?.asString.orEmpty(), b.get("description")?.takeIf { !it.isJsonNull }?.asString.orEmpty()))
            }
        }
        val plTracksDel = Regex("""^/api/playlists/([^/]+)/tracks/([^/]+)/([^/]+)$""").find(uri)
        if (plTracksDel != null && method == Method.DELETE) {
            return okJson(db.removeTrackFromPlaylist(plTracksDel.groupValues[1], plTracksDel.groupValues[2], plTracksDel.groupValues[3]) ?: throw ApiError(404, "Not found"))
        }
        val plTracksAdd = Regex("""^/api/playlists/([^/]+)/tracks$""").find(uri)
        if (plTracksAdd != null && method == Method.POST) {
            val tObj = bodyJson(session).getAsJsonObject("track")
            val t = gson.fromJson(tObj, Track::class.java)
            return okJson(db.addTrackToPlaylist(plTracksAdd.groupValues[1], t) ?: throw ApiError(404, "Not found"))
        }
        val plReplaceCensored = Regex("""^/api/playlists/([^/]+)/replace-censored$""").find(uri)
        if (plReplaceCensored != null && method == Method.POST) {
            val plId = plReplaceCensored.groupValues[1]
            val det = db.getPlaylist(plId) ?: throw ApiError(404, I18n.tr("Плейлист не найден.", "Playlist not found."))
            val order = (db.getSettings()["uncensored_sources"] as? List<*>)?.mapNotNull { it?.toString() }
                ?: listOf("soundcloud", "youtube", "vk", "yandex")
            var replaced = 0
            val out = det.tracks.toMutableList()
            for (i in out.indices) {
                val t = out[i]
                val (cens, _) = MatcherAndCensorship.detectCensorship(t)
                if (!cens) continue
                val found = MatcherAndCensorship.findUncensored(t, order, { p, q -> runSearchProvider(p, q, 8, 0).tracks })
                if (found != null) {
                    out[i] = MatcherAndCensorship.markReplacement(t, found.first, found.third, found.second)
                    replaced++
                }
            }
            val updated = if (replaced > 0) db.replacePlaylistTracks(plId, out) ?: det else det
            return okJson(mapOf("playlist" to updated, "scanned" to det.tracks.size, "replaced_count" to replaced, "not_found_count" to 0, "items" to emptyList<Any>()))
        }
        val plRevert = Regex("""^/api/playlists/([^/]+)/revert-track$""").find(uri)
        if (plRevert != null && method == Method.POST) {
            val plId = plRevert.groupValues[1]
            val b = bodyJson(session)
            val det = db.getPlaylist(plId) ?: throw ApiError(404, "Not found")
            val pid = b.get("provider")?.asString.orEmpty()
            val tid = b.get("track_id")?.asString.orEmpty()
            val out = det.tracks.map { t ->
                val orig = t.extra["original_censored"]
                if (t.provider == pid && t.track_id == tid && orig != null) {
                    runCatching { gson.fromJson(gson.toJson(orig), Track::class.java) }.getOrDefault(t)
                } else t
            }
            return okJson(db.replacePlaylistTracks(plId, out) ?: det)
        }
        val plItem = Regex("""^/api/playlists/([^/]+)$""").find(uri)
        if (plItem != null) {
            val id = plItem.groupValues[1]
            if (method == Method.GET) return okJson(db.getPlaylist(id) ?: throw ApiError(404, I18n.tr("Плейлист не найден.", "Playlist not found.")))
            if (method == Method.PATCH) {
                val b = bodyJson(session)
                return okJson(db.renamePlaylist(id, b.get("name")?.asString.orEmpty(), b.get("description")?.takeIf { !it.isJsonNull }?.asString) ?: throw ApiError(404, "Not found"))
            }
            if (method == Method.DELETE) return okJson(mapOf("deleted" to db.deletePlaylist(id)))
        }

        // ---- Import ----
        if (uri == "/api/import" && method == Method.POST) {
            val b = bodyJson(session)
            val url = b.get("url")?.asString?.trim().orEmpty()
            val targetName = b.get("target_playlist_name")?.takeIf { !it.isJsonNull }?.asString
            val remote = when {
                yandex.matchesPlaylistUrl(url) -> yandex.importPlaylistFromUrl(url)
                NewPipeEngine.matchesPlaylistUrl(url) -> NewPipeEngine.importPlaylist(url)
                else -> throw ApiError(400, I18n.tr("Поддерживаются плейлисты Яндекс Музыки, YouTube и SoundCloud (/sets/).", "Supported playlists: Yandex Music, YouTube & SoundCloud (/sets/)."))
            }
            val created = db.createPlaylist(targetName?.ifBlank { null } ?: remote.name, I18n.tr("Импорт из ${remote.source_provider}", "Imported from ${remote.source_provider}"), remote.cover_url)
            val saved = db.replacePlaylistTracks(created.id, remote.tracks) ?: created
            return okJson(
                mapOf(
                    "playlist" to saved,
                    "source_provider" to remote.source_provider,
                    "total_source" to remote.tracks.size,
                    "matched_count" to remote.tracks.size,
                    "unmatched_count" to 0,
                    "items" to emptyList<Any>()
                )
            )
        }

        // ---- Liked, History, Stats ----
        if (uri == "/api/liked" && method == Method.GET) return okJson(db.getLiked())
        if (uri == "/api/liked/toggle" && method == Method.POST) {
            val t = gson.fromJson(readBody(session), Track::class.java)
            return okJson(mapOf("liked" to db.toggleLiked(t)))
        }
        if (uri == "/api/history") {
            if (method == Method.GET) return okJson(db.getHistory())
            if (method == Method.POST) {
                val t = gson.fromJson(readBody(session), Track::class.java)
                db.recordHistory(t)
                return okJson(mapOf("ok" to true))
            }
        }
        if (uri == "/api/stats" && method == Method.GET) {
            return okJson(db.getStats(param(session, "period") ?: "30d"))
        }

        // ---- Lyrics ----
        if (uri == "/api/lyrics" && method == Method.GET) {
            val order = (db.getSettings()["lyrics_priority"] as? List<*>)?.mapNotNull { it?.toString() }
                ?: listOf("yandex", "lrclib", "netease", "kugou", "kuwo", "lyricsovh")
            val res = runCatching {
                lyricsEngine.fetch(
                    provider = param(session, "provider").orEmpty(),
                    trackId = param(session, "track_id").orEmpty(),
                    title = param(session, "title").orEmpty(),
                    artist = param(session, "artist").orEmpty(),
                    durationMs = param(session, "duration_ms")?.toLongOrNull() ?: 0L,
                    preferredSource = param(session, "source"),
                    altTitle = param(session, "alt_title"),
                    altArtist = param(session, "alt_artist"),
                    order = order
                )
            }.getOrElse {
                mapOf(
                    "found" to false,
                    "synced" to false,
                    "plain_lyrics" to null,
                    "lines" to emptyList<Any>(),
                    "sources" to emptyList<Any>()
                )
            }
            return okJson(res)
        }
        if (uri == "/api/lyrics/custom") {
            if (method == Method.POST) {
                val b = bodyJson(session)
                val pid = b.get("provider")?.asString.orEmpty()
                val tid = b.get("track_id")?.asString.orEmpty()
                val txt = b.get("text")?.asString.orEmpty()
                if (pid.isBlank() || tid.isBlank() || txt.isBlank()) throw ApiError(400, I18n.tr("Укажите трек и текст", "Track and lyrics are required"))
                db.saveCustomLyrics(pid, tid, txt)
                return okJson(mapOf("ok" to true, "source" to "Genius", "source_id" to "genius"))
            }
            if (method == Method.DELETE) {
                val ok = db.deleteCustomLyrics(param(session, "provider").orEmpty(), param(session, "track_id").orEmpty())
                return okJson(mapOf("ok" to ok))
            }
        }
        if (uri == "/api/lyrics/check-batch" && method == Method.POST) {
            val arr = bodyJson(session).getAsJsonArray("tracks") ?: JsonArray()
            val out = mutableMapOf<String, Map<String, Boolean>>()
            for (el in arr) {
                val o = el.asJsonObject
                val p = o.get("provider")?.asString ?: continue
                val t = o.get("track_id")?.asString ?: continue
                val status = db.hasCachedLyrics(p, t)
                if (status == "synced" || status == "plain") {
                    out["$p:$t"] = mapOf(
                        "has_lyrics" to true,
                        "has_sync_lyrics" to (status == "synced")
                    )
                }
            }
            return okJson(out)
        }

        // ---- BLACK LIST rules ----
        if (uri == "/api/blacklist/rules" && method == Method.GET) return okJson(db.getBlacklistRules())
        val blDel = Regex("""^/api/blacklist/rules/(.+)$""").find(uri)
        if (blDel != null && method == Method.DELETE) {
            val uid = java.net.URLDecoder.decode(blDel.groupValues[1], "UTF-8")
            return okJson(mapOf("ok" to db.deleteBlacklistRule(uid)))
        }
        if (uri == "/api/blacklist/pin" && method == Method.POST) {
            val b = bodyJson(session)
            val orig = gson.fromJson(b.getAsJsonObject("original_track"), Track::class.java)
            val repl = gson.fromJson(b.getAsJsonObject("replacement_track"), Track::class.java)
            return okJson(db.saveBlacklistRule(orig.uid, "pin", orig, repl, b.get("note")?.takeIf { !it.isJsonNull }?.asString))
        }
        if (uri == "/api/blacklist/whitelist" && method == Method.POST) {
            val b = bodyJson(session)
            val orig = gson.fromJson(b.getAsJsonObject("track"), Track::class.java)
            return okJson(db.saveBlacklistRule(orig.uid, "whitelist", orig, null, b.get("note")?.takeIf { !it.isJsonNull }?.asString))
        }
        if (uri == "/api/tracks/search-candidates" && method == Method.POST) {
            val b = bodyJson(session)
            val track = gson.fromJson(b.getAsJsonObject("track"), Track::class.java)
            val order = b.getAsJsonArray("priority_order")?.map { it.asString }
                ?: (db.getSettings()["uncensored_sources"] as? List<*>)?.mapNotNull { it?.toString() }
                ?: listOf("soundcloud", "youtube", "vk", "yandex")
            val q = MatcherAndCensorship.searchQueryFor(track)
            val cands = mutableListOf<Map<String, Any?>>()
            for (pid in order) {
                runCatching { runSearchProvider(pid, q, 6, 0).tracks }.getOrDefault(emptyList()).forEach { cand ->
                    val score = MatcherAndCensorship.scoreMatch(track, cand)
                    cands.add(mapOf("track" to cand, "score" to (Math.round(score).toDouble() / 100.0), "is_clean" to MatcherAndCensorship.isCleanCandidate(cand)))
                }
            }
            cands.sortByDescending { (it["score"] as? Number)?.toDouble() ?: 0.0 }
            return okJson(mapOf("query" to q, "candidates" to cands.take(20)))
        }
        if (uri == "/api/tracks/find-uncensored" && method == Method.POST) {
            val b = bodyJson(session)
            val track = gson.fromJson(b.getAsJsonObject("track"), Track::class.java)
            val rule = db.getBlacklistRule(track.uid)
            if (rule != null) {
                val action = rule["action"]?.toString()
                if (action == "whitelist") {
                    return okJson(mapOf("found" to false, "whitelisted" to true, "track" to null, "score" to 0.0, "reason" to I18n.tr("Трек в белом списке — всегда оригинал", "Whitelisted track — always play original")))
                }
                if (action == "pin" && rule["replacement_track"] is Track) {
                    val pinned = rule["replacement_track"] as Track
                    val reason = I18n.tr("Закреплённая версия", "Pinned version")
                    return okJson(mapOf("found" to true, "pinned" to true, "track" to MatcherAndCensorship.markReplacement(track, pinned, reason, 1.0), "score" to 1.0, "reason" to reason))
                }
            }
            val order = (db.getSettings()["uncensored_sources"] as? List<*>)?.mapNotNull { it?.toString() }
                ?: listOf("soundcloud", "youtube", "vk", "yandex")
            val found = MatcherAndCensorship.findUncensored(track, order, { p, q -> runSearchProvider(p, q, 8, 0).tracks })
                ?: return okJson(mapOf("found" to false, "track" to null, "score" to 0.0, "reason" to I18n.tr("Версия без цензуры не найдена", "No uncensored version found")))
            val repl = MatcherAndCensorship.markReplacement(track, found.first, found.third, found.second)
            return okJson(mapOf("found" to true, "track" to repl, "score" to found.second, "reason" to found.third))
        }

        // ---- Recommendations ----
        if (uri == "/api/recommendations" && method == Method.GET) {
            val src = param(session, "source") ?: "yandex"
            val limit = param(session, "limit")?.toIntOrNull()?.coerceIn(4, 40) ?: 18
            val lastId = param(session, "last_track_id")
            val (tracks, batchId) = when (src) {
                "yandex", "mix" -> {
                    if (yandex.token.isNullOrBlank()) {
                        throw ApiError(401, I18n.tr("Подключите аккаунт Яндекс Музыки для «Моей волны».", "Connect your Yandex Music account to use My Wave."))
                    }
                    yandex.getRecommendations(limit, lastId)
                }
                "vk" -> {
                    if (vk.token.isNullOrBlank()) {
                        throw ApiError(401, I18n.tr("Подключите аккаунт VK Музыки для «VK Микса».", "Connect your VK Music account to use VK Mix."))
                    }
                    vk.getRecommendations(limit) to null
                }
                else -> runSearchProvider(if (src == "spotify") "youtube" else src, "new music", limit, 0).tracks to null
            }
            val label = when (src) {
                "mix" -> I18n.tr("Микс Unison", "Unison Mix")
                "yandex" -> I18n.tr("Моя волна", "My Wave")
                "vk" -> I18n.tr("VK Микс", "VK Mix")
                else -> MatcherAndCensorship.providerDisplayName(src)
            }
            return okJson(mapOf("source" to src, "label" to label, "tracks" to tracks, "batch_id" to batchId, "warnings" to emptyList<String>()))
        }
        if (uri == "/api/recommendations/feedback" && method == Method.POST) {
            val b = bodyJson(session)
            val pid = b.get("provider")?.asString.orEmpty()
            val tid = b.get("track_id")?.asString.orEmpty()
            val ev = b.get("event")?.asString.orEmpty()
            val batchId = b.get("batch_id")?.takeIf { !it.isJsonNull }?.asString
            val playedSec = b.get("played_seconds")?.takeIf { !it.isJsonNull }?.asDouble ?: 0.0
            val ok = if (pid == "yandex") yandex.sendWaveFeedback(tid, ev, batchId, playedSec) else true
            return okJson(mapOf("ok" to ok))
        }

        // ---- Settings, EQ Presets, Cache, Proxy, State ----
        if (uri == "/api/eq-presets" && method == Method.GET) {
            return okJson(mapOf("frequencies" to eqFrequencies, "presets" to eqPresets))
        }
        if (uri == "/api/settings") {
            if (method == Method.GET) return okJson(db.getSettings())
            val type = object : TypeToken<Map<String, Any?>>() {}.type
            val map: Map<String, Any?> = gson.fromJson(readBody(session), type) ?: emptyMap()
            val saved = db.saveSettings(map)
            I18n.setLanguage(saved["language"]?.toString())
            ProxySupport.configure(
                saved["proxy_enabled"] == true,
                saved["proxy_url"]?.toString(),
                saved["proxy_scope"]?.toString()
            )
            return okJson(saved)
        }
        if (uri == "/api/state") {
            if (method == Method.GET) return okJson(db.getUiState())
            val type = object : TypeToken<Map<String, Any?>>() {}.type
            val map: Map<String, Any?> = gson.fromJson(readBody(session), type) ?: emptyMap()
            return okJson(db.saveUiState(map))
        }
        if (uri == "/api/state/position" && method == Method.PATCH) {
            val b = bodyJson(session)
            db.saveUiPosition(b.get("current_index")?.asInt ?: -1, b.get("current_time_ms")?.asLong ?: 0L)
            return okJson(mapOf("ok" to true))
        }
        if (uri == "/api/cache/clear" && method == Method.POST) {
            val scope = bodyJson(session).get("scope")?.asString ?: "all"
            val cleared = if (scope == "lyrics" || scope == "all") db.clearLyricsCache() else 0
            if (scope == "streams" || scope == "all") synchronized(streamCache) { streamCache.clear() }
            return okJson(mapOf("ok" to true, "scope" to scope, "cleared_lyrics" to cleared))
        }
        if (uri == "/api/settings/proxy/test" && method == Method.POST) {
            val url = bodyJson(session).get("proxy_url")?.asString.orEmpty()
            return okJson(ProxySupport.test(url))
        }

        // ---- Updates (GitHub Releases APK check) ----
        if (uri == "/api/update/check" && method == Method.GET) {
            return okJson(checkUpdate(force = param(session, "force") == "1"))
        }

        // ---- Stream proxy & prefetch ----
        if (uri == "/api/stream/prefetch" && method == Method.POST) {
            val p = param(session, "provider").orEmpty()
            val id = param(session, "track_id").orEmpty()
            val q = param(session, "quality") ?: "high"
            val srcUrl = param(session, "source_url")
            pool.execute { runCatching { resolveStreamCached(p, id, q, srcUrl) } }
            return okJson(mapOf("ok" to true))
        }
        val streamMatch = Regex("""^/api/stream/([^/]+)/([^/]+)$""").find(uri)
        if (streamMatch != null && (method == Method.GET || method == Method.HEAD)) {
            val pid = streamMatch.groupValues[1]
            val tid = java.net.URLDecoder.decode(streamMatch.groupValues[2], "UTF-8")
            val quality = param(session, "quality") ?: "high"
            val srcUrl = param(session, "source_url")
            return proxyAudioStream(session, pid, tid, quality, srcUrl)
        }

        return jsonResp(Response.Status.NOT_FOUND, mapOf("detail" to "API endpoint not found"))
    }

    private fun listProviders(): List<ProviderInfo> {
        val ya = db.getAccountProfile("yandex")
        val sp = db.getAccountProfile("spotify")
        val vkP = db.getAccountProfile("vk")
        val yt = db.getAccountProfile("youtube")
        val sc = db.getAccountProfile("soundcloud")
        return listOf(
            ProviderInfo(
                "yandex", I18n.tr("Яндекс Музыка", "Yandex Music"),
                if (ya?.connected == true) "ready" else "needs_auth",
                true, true, true, true,
                I18n.tr("Аккаунт, «Мне нравится», плейлисты, прямой поток (до 320 kbps) и тексты LRC.", "Account, Liked Tracks, playlists, direct stream (up to 320 kbps) & LRC lyrics."),
                ya
            ),
            ProviderInfo(
                "spotify", "Spotify",
                if (sp?.connected == true) "ready" else "needs_auth",
                true, true, false, false,
                I18n.tr("Liked Songs и плейлисты. Воспроизведение идёт через авто-матчинг (работает наш EQ).", "Liked Songs & playlists. Playback matches automatically (with our EQ)."),
                sp
            ),
            ProviderInfo(
                "vk", I18n.tr("VK Музыка", "VK Music"),
                if (vkP?.connected == true) "ready" else "needs_auth",
                true, true, false, false,
                I18n.tr("Токен VK (scope audio), «Моя музыка» и потоки.", "VK token (audio scope), My Music & streams."),
                vkP
            ),
            ProviderInfo(
                "youtube", "YouTube / YT Music", "ready",
                true, false, true, false,
                I18n.tr("Открытый поиск и потоки через NewPipeExtractor.", "Open search & streams via NewPipeExtractor."),
                yt
            ),
            ProviderInfo(
                "soundcloud", "SoundCloud", "ready",
                true, false, true, false,
                I18n.tr("Открытый поиск и потоки через NewPipeExtractor.", "Open search & streams via NewPipeExtractor."),
                sc
            )
        )
    }

    private fun runSearchProvider(pid: String, q: String, limit: Int, offset: Int): SearchProviderResult {
        val t0 = System.currentTimeMillis()
        return try {
            val (tracks, artists) = when (pid) {
                "yandex" -> yandex.searchFull(q, limit, offset)
                "spotify" -> spotify.searchFull(q, limit, offset)
                "vk" -> vk.search(q, limit, offset) to emptyList()
                "youtube" -> NewPipeEngine.search("youtube", q, limit, offset) to emptyList()
                "soundcloud" -> NewPipeEngine.search("soundcloud", q, limit, offset) to emptyList()
                else -> emptyList<Track>() to emptyList()
            }
            val hasMore = if (pid == "youtube" || pid == "soundcloud") false else tracks.size >= limit
            SearchProviderResult(pid, tracks, artists, null, System.currentTimeMillis() - t0, offset, hasMore)
        } catch (e: Throwable) {
            SearchProviderResult(pid, emptyList(), emptyList(), e.message ?: "Error", System.currentTimeMillis() - t0, offset, false)
        }
    }

    private fun resolveStreamCached(pid: String, tid: String, quality: String, sourceUrl: String?): StreamInfo {
        val key = "$pid:$tid:$quality"
        val now = System.currentTimeMillis()
        synchronized(streamCache) {
            streamCache[key]?.let { (ts, info) ->
                if (now - ts < 180_000L) return info
            }
        }
        val info = when (pid) {
            "yandex" -> yandex.getStreamInfo(tid, quality)
            "vk" -> vk.getStreamInfo(tid)
            "youtube", "soundcloud" -> NewPipeEngine.resolveStream(pid, tid, sourceUrl)
            "spotify" -> {
                val spTrack = spotify.getTrack(tid) ?: throw ApiError(404, I18n.tr("Трек Spotify не найден.", "Spotify track not found."))
                val q = "${spTrack.artists.firstOrNull().orEmpty()} ${spTrack.title}".trim()
                val order = listOf("yandex", "youtube", "soundcloud")
                var resolved: StreamInfo? = null
                for (candProv in order) {
                    val m = runCatching { runSearchProvider(candProv, q, 5, 0).tracks.maxByOrNull { MatcherAndCensorship.scoreMatch(spTrack, it) } }.getOrNull()
                    if (m != null && MatcherAndCensorship.scoreMatch(spTrack, m) >= 52.0) {
                        resolved = runCatching {
                            when (candProv) {
                                "yandex" -> yandex.getStreamInfo(m.track_id, quality)
                                else -> NewPipeEngine.resolveStream(candProv, m.track_id, m.extra["source_url"]?.toString())
                            }
                        }.getOrNull()
                        if (resolved != null) break
                    }
                }
                resolved ?: throw ApiError(404, I18n.tr("Не удалось подобрать аудио для трека Spotify.", "Could not match audio for this Spotify track."))
            }
            else -> throw ApiError(404, I18n.tr("Провайдер не найден.", "Provider not found."))
        }
        synchronized(streamCache) {
            if (streamCache.size > 64) streamCache.clear()
            streamCache[key] = now to info
        }
        return info
    }

    private fun proxyAudioStream(
        session: IHTTPSession,
        pid: String,
        tid: String,
        quality: String,
        sourceUrl: String?
    ): Response {
        val info = resolveStreamCached(pid, tid, quality, sourceUrl)
        // For HLS playlists redirect directly so ExoPlayer handles segments natively
        if (info.is_hls || info.url.contains(".m3u8")) {
            val r = newFixedLengthResponse(Response.Status.REDIRECT, "text/plain", "")
            r.addHeader("Location", info.url)
            return r
        }
        val reqB = Request.Builder().url(info.url).header("User-Agent", "Mozilla/5.0 (Linux; Android 14)")
        val range = session.headers["range"]
        if (!range.isNullOrBlank()) reqB.header("Range", range)
        info.headers.forEach { (k, v) -> reqB.header(k, v) }
        val upstream = ProxySupport.clientFor(pid).newCall(reqB.build()).execute()
        val status = Response.Status.lookup(upstream.code) ?: Response.Status.OK
        val mime = upstream.header("Content-Type") ?: info.mime_type
        val cl = upstream.header("Content-Length")?.toLongOrNull() ?: -1L
        val cr = upstream.header("Content-Range")
        if (session.method == Method.HEAD) {
            upstream.close()
            val r = newFixedLengthResponse(status, mime, "")
            r.addHeader("Accept-Ranges", "bytes")
            if (cl >= 0) r.addHeader("Content-Length", cl.toString())
            cr?.let { r.addHeader("Content-Range", it) }
            return r
        }
        val body = upstream.body ?: run {
            upstream.close()
            return newFixedLengthResponse(status, "text/plain", "")
        }
        val wrappedStream = object : java.io.FilterInputStream(body.byteStream()) {
            override fun close() {
                try { super.close() } finally { upstream.close() }
            }
        }
        val resp = if (cl >= 0) {
            newFixedLengthResponse(status, mime, wrappedStream, cl)
        } else {
            newChunkedResponse(status, mime, wrappedStream)
        }
        resp.addHeader("Accept-Ranges", "bytes")
        cr?.let { resp.addHeader("Content-Range", it) }
        return resp
    }

    private fun extractSha256ForAsset(text: String, assetName: String): String? {
        val target = assetName.lowercase()
        val hexRe = Regex("""\b([a-fA-F0-9]{64})\b""")
        for (rawLine in text.lineSequence()) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            val m = hexRe.find(line) ?: continue
            if (line.lowercase().contains(target)) return m.groupValues[1].lowercase()
        }
        // Fallback when file contains only a single hash (e.g. .apk.sha256)
        val trimmed = text.trim()
        if (Regex("""^[a-fA-F0-9]{64}$""").matches(trimmed)) return trimmed.lowercase()
        return null
    }

    private fun checkUpdate(force: Boolean): Map<String, Any?> {
        val now = System.currentTimeMillis()
        updateCache?.let { (ts, v) -> if (!force && now - ts < 600_000L) return v }
        val curVer = BuildConfigVersion.VERSION
        val fallbackUrl = "https://github.com/trytof1y/unison/releases"
        val res = runCatching {
            val req = Request.Builder()
                .url("https://api.github.com/repos/trytof1y/unison/releases/latest")
                .header("Accept", "application/vnd.github+json")
                .header("User-Agent", "Unison-Android/$curVer")
                .build()
            ProxySupport.clientFor("github").newCall(req).execute().use { r ->
                if (!r.isSuccessful) throw RuntimeException("HTTP ${r.code}")
                val rel = JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject
                val tag = rel.get("tag_name")?.takeIf { !it.isJsonNull }?.asString?.trim()?.trimStart('v', 'V') ?: curVer
                val assets = rel.getAsJsonArray("assets") ?: JsonArray()
                val wantTv = BuildConfig.IS_TV
                val apk = assets.firstOrNull {
                    if (!it.isJsonObject) return@firstOrNull false
                    val nm = it.asJsonObject.get("name")?.asString?.lowercase().orEmpty()
                    if (!nm.endsWith(".apk")) return@firstOrNull false
                    val isTvAsset = nm.contains("-tv-") || nm.contains("android-tv")
                    if (wantTv) isTvAsset else !isTvAsset
                }?.asJsonObject
                val dlUrl = apk?.get("browser_download_url")?.takeIf { !it.isJsonNull }?.asString
                val assetName = apk?.get("name")?.takeIf { !it.isJsonNull }?.asString
                val size = apk?.get("size")?.takeIf { !it.isJsonNull }?.asLong ?: 0L
                val isNewer = compareSemver(tag, curVer) > 0
                val hasUpdate = isNewer && !dlUrl.isNullOrBlank()

                var expectedSha: String? = null
                if (hasUpdate && !assetName.isNullOrBlank()) {
                    val shaAsset = assets.firstOrNull {
                        if (!it.isJsonObject) return@firstOrNull false
                        val nm = it.asJsonObject.get("name")?.asString?.lowercase().orEmpty()
                        nm == "sha256sums.txt" || nm == "${assetName.lowercase()}.sha256"
                    }?.asJsonObject
                    val shaUrl = shaAsset?.get("browser_download_url")?.takeIf { !it.isJsonNull }?.asString
                    if (!shaUrl.isNullOrBlank()) {
                        runCatching {
                            val sr = Request.Builder().url(shaUrl).header("User-Agent", "Unison-Android/$curVer").build()
                            ProxySupport.clientFor("github").newCall(sr).execute().use { sresp ->
                                if (sresp.isSuccessful) {
                                    expectedSha = extractSha256ForAsset(sresp.body?.string().orEmpty(), assetName)
                                }
                            }
                        }
                    }
                }

                mapOf(
                    "current_version" to curVer,
                    "latest_version" to tag,
                    "has_update" to hasUpdate,
                    "release_name" to (rel.get("name")?.takeIf { !it.isJsonNull }?.asString ?: "Unison $tag"),
                    "release_notes" to rel.get("body")?.takeIf { !it.isJsonNull }?.asString?.trim()?.take(1800)?.ifEmpty { null },
                    "release_url" to (rel.get("html_url")?.takeIf { !it.isJsonNull }?.asString ?: fallbackUrl),
                    "download_url" to dlUrl,
                    "asset_name" to assetName,
                    "asset_size" to if (size > 0) size else null,
                    "sha256" to expectedSha,
                    "error" to null,
                )
            }
        }.getOrElse {
            mapOf(
                "current_version" to curVer,
                "latest_version" to curVer,
                "has_update" to false,
                "release_url" to fallbackUrl,
                "error" to (it.message ?: "Network error"),
            )
        }
        updateCache = now to res
        return res
    }

    private fun compareSemver(a: String, b: String): Int {
        val pa = a.split(".").map { it.filter { ch -> ch.isDigit() }.toIntOrNull() ?: 0 }
        val pb = b.split(".").map { it.filter { ch -> ch.isDigit() }.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(pa.size, pb.size)) {
            val diff = (pa.getOrNull(i) ?: 0) - (pb.getOrNull(i) ?: 0)
            if (diff != 0) return diff
        }
        return 0
    }
}

object BuildConfigVersion {
    const val VERSION = "0.2.3"
}
