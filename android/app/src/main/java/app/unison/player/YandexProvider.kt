package app.unison.player

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder
import java.security.MessageDigest

class YandexProvider(@Volatile var token: String? = null) {
    private val base = "https://api.music.yandex.net"
    private val ua = "Yandex-Music-API"

    @Volatile private var cachedUid: String? = null
    @Volatile private var cachedLogin: String? = null

    private fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")

    private fun cleanToken(raw: String): String {
        val s = raw.trim()
        val m = Regex("""access_token=([^&\s#]+)""").find(s)
        return (m?.groupValues?.get(1) ?: s).trim()
    }

    private fun coverUrl(uri: String?, size: String = "400x400"): String? {
        if (uri.isNullOrBlank()) return null
        return "https://" + uri.replace("%%", size).removePrefix("https://").removePrefix("http://")
    }

    private fun req(path: String, useAuth: Boolean = true): Request.Builder {
        val b = Request.Builder()
            .url(if (path.startsWith("http")) path else "$base$path")
            .header("User-Agent", ua)
            .header("Accept", "application/json")
            .header("X-Yandex-Music-Client", "YandexMusicAndroid/24023621")
        val t = token?.trim()
        if (useAuth && !t.isNullOrEmpty()) {
            b.header("Authorization", "OAuth $t")
        }
        return b
    }

    private fun getJson(path: String, useAuth: Boolean = true): JsonObject {
        ProxySupport.clientFor("yandex").newCall(req(path, useAuth).build()).execute().use { r ->
            val body = r.body?.string() ?: "{}"
            if (r.code == 401 || r.code == 403) {
                throw ApiError(401, I18n.tr("Токен Яндекс Музыки недействителен или истёк.", "Yandex Music token is invalid or expired."))
            }
            if (!r.isSuccessful) {
                throw ApiError(r.code, I18n.tr("Ошибка Яндекс Музыки (${r.code}).", "Yandex Music error (${r.code})."))
            }
            return JsonParser.parseString(body).asJsonObject
        }
    }

    fun getAccountProfile(): AccountProfile? {
        if (token.isNullOrBlank()) return null
        return runCatching {
            val root = getJson("/account/status")
            val res = root.getAsJsonObject("result") ?: return null
            val acc = res.getAsJsonObject("account") ?: return null
            val uid = acc.get("uid")?.asString
            val login = acc.get("login")?.asString
            cachedUid = uid
            cachedLogin = login
            val fullName = acc.get("fullName")?.takeIf { !it.isJsonNull }?.asString
                ?: acc.get("displayName")?.takeIf { !it.isJsonNull }?.asString
                ?: login ?: I18n.tr("Пользователь Яндекса", "Yandex User")
            val hasPlus = res.getAsJsonObject("plus")?.get("hasPlus")?.asBoolean == true
            val avatarUri = acc.get("avatarHash")?.takeIf { !it.isJsonNull }?.asString?.let {
                "https://avatars.yandex.net/get-yapic/$it/islands-200"
            }
            AccountProfile(
                provider = "yandex",
                connected = true,
                username = login ?: uid,
                display_name = fullName,
                avatar_url = avatarUri,
                subscription_label = if (hasPlus) I18n.tr("Яндекс Плюс активен", "Yandex Plus active")
                    else I18n.tr("Без Плюса (возможны превью 30с)", "No Plus (30s previews possible)")
            )
        }.getOrNull()
    }

    fun verifyAndConnect(rawToken: String): Pair<String, AccountProfile> {
        val clean = cleanToken(rawToken)
        if (clean.length < 15) {
            throw ApiError(400, I18n.tr("Токен слишком короткий. Вставьте OAuth-токен или ссылку редиректа.", "Token is too short. Paste an OAuth token or redirect URL."))
        }
        val prev = token
        token = clean
        val prof = getAccountProfile()
        if (prof == null) {
            token = prev
            throw ApiError(401, I18n.tr("Яндекс отклонил токен: неверный или устаревший.", "Yandex rejected the token: invalid or expired."))
        }
        return clean to prof
    }

    private fun ensureUid(): String {
        cachedUid?.let { return it }
        getAccountProfile()
        return cachedUid ?: throw ApiError(401, I18n.tr("Аккаунт Яндекс Музыки не подключён.", "Yandex Music account is not connected."))
    }

    private fun parseTrack(obj: JsonObject): Track? {
        val id = obj.get("id")?.asString ?: return null
        val title = obj.get("title")?.takeIf { !it.isJsonNull }?.asString ?: I18n.tr("Без названия", "Untitled")
        val version = obj.get("version")?.takeIf { !it.isJsonNull }?.asString
        val artists = obj.getAsJsonArray("artists")?.mapNotNull {
            it.asJsonObject.get("name")?.takeIf { n -> !n.isJsonNull }?.asString
        } ?: emptyList()
        val albumObj = obj.getAsJsonArray("albums")?.firstOrNull()?.asJsonObject
        val album = albumObj?.get("title")?.takeIf { !it.isJsonNull }?.asString
        val albumId = albumObj?.get("id")?.asString
        val dur = obj.get("durationMs")?.asLong ?: 0L
        val cover = coverUrl(
            obj.get("coverUri")?.takeIf { !it.isJsonNull }?.asString
                ?: albumObj?.get("coverUri")?.takeIf { !it.isJsonNull }?.asString
        )
        val avail = obj.get("available")?.asBoolean ?: true
        val cw = obj.get("contentWarning")?.takeIf { !it.isJsonNull }?.asString?.lowercase()
        val explicit = cw == "explicit"
        val extra = mutableMapOf<String, Any?>()
        if (!version.isNullOrBlank()) extra["version"] = version
        if (!albumId.isNullOrBlank()) extra["album_id"] = albumId
        if (!album.isNullOrBlank()) extra["album"] = album
        if (albumObj?.get("releaseDate")?.isJsonNull == false) {
            extra["release_date"] = albumObj.get("releaseDate").asString
        }
        return Track(
            provider = "yandex",
            track_id = id,
            title = if (!version.isNullOrBlank() && !title.contains(version, true)) "$title ($version)" else title,
            artists = artists,
            album = album,
            album_id = albumId,
            duration_ms = dur,
            artwork_url = cover,
            explicit = explicit,
            available = avail,
            external_url = if (albumId != null) "https://music.yandex.ru/album/$albumId/track/$id" else "https://music.yandex.ru/track/$id",
            extra = extra
        )
    }

    private fun parseArtistSummary(obj: JsonObject): ArtistSummary? {
        val id = obj.get("id")?.asString ?: return null
        val name = obj.get("name")?.takeIf { !it.isJsonNull }?.asString ?: return null
        val cover = coverUrl(obj.getAsJsonObject("cover")?.get("uri")?.takeIf { !it.isJsonNull }?.asString)
        val genres = obj.getAsJsonArray("genres")?.mapNotNull { it.asString } ?: emptyList()
        val likes = obj.getAsJsonObject("counts")?.get("likes")?.asInt
        return ArtistSummary("yandex", id, name, cover, genres, likes)
    }

    private fun parseAlbumSummary(obj: JsonObject): AlbumSummary? {
        val id = obj.get("id")?.asString ?: return null
        val title = obj.get("title")?.takeIf { !it.isJsonNull }?.asString ?: return null
        val artists = obj.getAsJsonArray("artists")?.mapNotNull { it.asJsonObject.get("name")?.asString } ?: emptyList()
        val year = obj.get("year")?.takeIf { !it.isJsonNull }?.asInt
        val rel = obj.get("releaseDate")?.takeIf { !it.isJsonNull }?.asString
        val cover = coverUrl(obj.get("coverUri")?.takeIf { !it.isJsonNull }?.asString)
        val cnt = obj.get("trackCount")?.asInt ?: 0
        val type = obj.get("type")?.takeIf { !it.isJsonNull }?.asString
        return AlbumSummary("yandex", id, title, artists, year, rel, cover, cnt, type)
    }

    fun searchFull(query: String, limit: Int = 20, offset: Int = 0): Pair<List<Track>, List<ArtistSummary>> {
        val page = (offset / limit.coerceAtLeast(1)).coerceAtLeast(0)
        val root = getJson("/search?text=${enc(query)}&page=$page&type=all&nocorrect=false", useAuth = !token.isNullOrBlank())
        val res = root.getAsJsonObject("result") ?: return emptyList<Track>() to emptyList()
        val tracks = res.getAsJsonObject("tracks")?.getAsJsonArray("results")
            ?.mapNotNull { parseTrack(it.asJsonObject) }?.take(limit) ?: emptyList()
        val artists = res.getAsJsonObject("artists")?.getAsJsonArray("results")
            ?.mapNotNull { parseArtistSummary(it.asJsonObject) }?.take(8) ?: emptyList()
        return tracks to artists
    }

    fun search(query: String, limit: Int = 20): List<Track> = searchFull(query, limit, 0).first

    fun suggest(query: String): List<String> {
        return runCatching {
            val root = getJson("/search/suggest?part=${enc(query)}", useAuth = false)
            root.getAsJsonObject("result")?.getAsJsonArray("suggestions")?.mapNotNull { it.asString }?.take(8) ?: emptyList()
        }.getOrDefault(emptyList())
    }

    fun getArtistDetail(artistId: String): ArtistDetail {
        val root = getJson("/artists/$artistId/brief-info", useAuth = !token.isNullOrBlank())
        val res = root.getAsJsonObject("result") ?: throw ApiError(404, I18n.tr("Артист не найден в Яндекс Музыке.", "Artist not found on Yandex Music."))
        val artist = res.getAsJsonObject("artist") ?: throw ApiError(404, I18n.tr("Артист не найден.", "Artist not found."))
        val name = artist.get("name")?.asString ?: artistId
        val avatar = coverUrl(artist.getAsJsonObject("cover")?.get("uri")?.asString, "600x600")
        val genres = artist.getAsJsonArray("genres")?.mapNotNull { it.asString } ?: emptyList()
        val likes = artist.getAsJsonObject("counts")?.get("likes")?.asInt
        val listeners = res.getAsJsonObject("stats")?.get("lastMonthListeners")?.asInt
        val popTracks = res.getAsJsonArray("popularTracks")?.mapNotNull { parseTrack(it.asJsonObject) } ?: emptyList()
        val albums = res.getAsJsonArray("albums")?.mapNotNull { parseAlbumSummary(it.asJsonObject) } ?: emptyList()
        val singles = res.getAsJsonArray("alsoAlbums")?.mapNotNull { parseAlbumSummary(it.asJsonObject) } ?: emptyList()
        val similar = res.getAsJsonArray("similarArtists")?.mapNotNull { parseArtistSummary(it.asJsonObject) } ?: emptyList()
        val desc = artist.getAsJsonObject("description")?.get("text")?.takeIf { !it.isJsonNull }?.asString
        return ArtistDetail(
            provider = "yandex",
            artist_id = artistId,
            name = name,
            avatar_url = avatar,
            cover_url = avatar,
            description = desc,
            genres = genres,
            likes_count = likes,
            monthly_listeners = listeners,
            popular_tracks = popTracks,
            recent_tracks = popTracks.take(10),
            albums = albums,
            singles = singles,
            similar_artists = similar,
            external_url = "https://music.yandex.ru/artist/$artistId"
        )
    }

    fun getArtistTracks(artistId: String, kind: String, offset: Int, limit: Int): Map<String, Any?> {
        val page = (offset / limit.coerceAtLeast(1)).coerceAtLeast(0)
        val sortParam = if (kind == "recent") "&sort-by=year" else ""
        val root = getJson("/artists/$artistId/tracks?page=$page&pageSize=$limit$sortParam", useAuth = !token.isNullOrBlank())
        val res = root.getAsJsonObject("result")
        val items = res?.getAsJsonArray("tracks")?.mapNotNull { parseTrack(it.asJsonObject) } ?: emptyList()
        val total = res?.getAsJsonObject("pager")?.get("total")?.asInt ?: (offset + items.size)
        val nextOffset = offset + items.size
        return mapOf(
            "provider" to "yandex",
            "artist_id" to artistId,
            "kind" to kind,
            "tracks" to items,
            "offset" to offset,
            "next_offset" to nextOffset,
            "total" to total,
            "has_more" to (nextOffset < total && items.isNotEmpty())
        )
    }

    fun getAlbumDetail(albumId: String): AlbumDetail {
        val root = getJson("/albums/$albumId/with-tracks", useAuth = !token.isNullOrBlank())
        val res = root.getAsJsonObject("result") ?: throw ApiError(404, I18n.tr("Альбом не найден.", "Album not found."))
        val tracks = mutableListOf<Track>()
        res.getAsJsonArray("volumes")?.forEach { vol ->
            vol.asJsonArray.forEach { el ->
                parseTrack(el.asJsonObject)?.let { tracks.add(it) }
            }
        }
        return AlbumDetail(
            provider = "yandex",
            album_id = albumId,
            title = res.get("title")?.asString ?: albumId,
            artists = res.getAsJsonArray("artists")?.mapNotNull { it.asJsonObject.get("name")?.asString } ?: emptyList(),
            year = res.get("year")?.takeIf { !it.isJsonNull }?.asInt,
            cover_url = coverUrl(res.get("coverUri")?.takeIf { !it.isJsonNull }?.asString, "600x600"),
            tracks = tracks,
            external_url = "https://music.yandex.ru/album/$albumId"
        )
    }

    fun getStreamInfo(trackId: String, quality: String = "high"): StreamInfo {
        if (token.isNullOrBlank()) {
            throw ApiError(401, I18n.tr("Для воспроизведения этого трека нужен подключённый аккаунт Яндекс Музыки.", "Playing this track requires a connected Yandex Music account."))
        }
        val cleanId = trackId.split(":").first()
        val root = getJson("/tracks/$cleanId/download-info")
        val list = root.getAsJsonArray("result") ?: throw ApiError(404, I18n.tr("Яндекс не вернул ссылку на аудио.", "Yandex did not return an audio URL."))
        val candidates = list.mapNotNull { it.asJsonObject }
        val chosen = when (quality) {
            "low" -> candidates.filter { it.get("codec")?.asString == "mp3" }.minByOrNull { it.get("bitrateInKbps")?.asInt ?: 128 }
            "medium" -> candidates.filter { it.get("codec")?.asString == "mp3" }.minByOrNull { kotlin.math.abs((it.get("bitrateInKbps")?.asInt ?: 192) - 192) }
            else -> candidates.filter { it.get("codec")?.asString == "mp3" }.maxByOrNull { it.get("bitrateInKbps")?.asInt ?: 192 }
        } ?: candidates.maxByOrNull { it.get("bitrateInKbps")?.asInt ?: 0 }
            ?: throw ApiError(404, I18n.tr("Яндекс не вернул ссылку на аудио (возможно, трек недоступен в регионе или нужен Плюс).", "Yandex did not return an audio URL (may require Plus or region access)."))

        val dlUrl = chosen.get("downloadInfoUrl")?.asString ?: throw ApiError(404, "Missing downloadInfoUrl")
        val xml = ProxySupport.clientFor("yandex").newCall(req(dlUrl, useAuth = true).build()).execute().use { r ->
            if (!r.isSuccessful) throw ApiError(r.code, "download-info XML HTTP ${r.code}")
            r.body?.string() ?: ""
        }
        fun tag(name: String): String = Regex("<$name>(.*?)</$name>").find(xml)?.groupValues?.get(1).orEmpty()
        val host = tag("host")
        val path = tag("path")
        val ts = tag("ts")
        val s = tag("s")
        if (host.isEmpty() || path.isEmpty() || ts.isEmpty() || s.isEmpty()) {
            throw ApiError(502, "Malformed Yandex download XML")
        }
        val sign = md5("XGRlBW9FXlekgbPrRHuSiA${path.drop(1)}$s")
        val directUrl = "https://$host/get-mp3/$sign/$ts$path"
        return StreamInfo(url = directUrl, mime_type = "audio/mpeg")
    }

    private fun md5(input: String): String {
        val digest = MessageDigest.getInstance("MD5").digest(input.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun hmacLyricsSign(trackId: String, timestamp: Long): String {
        val key = "p93jhgh689SBReK6ghtw62".toByteArray(Charsets.UTF_8)
        val msg = "$trackId$timestamp".toByteArray(Charsets.UTF_8)
        val mac = javax.crypto.Mac.getInstance("HmacSHA256")
        mac.init(javax.crypto.spec.SecretKeySpec(key, "HmacSHA256"))
        return android.util.Base64.encodeToString(mac.doFinal(msg), android.util.Base64.NO_WRAP)
    }

    fun getLyrics(trackId: String): LyricsResult? {
        val cleanId = trackId.split(":").first()
        // 1. Prefer synced LRC via signed /tracks/{id}/lyrics?format=LRC when authenticated
        if (!token.isNullOrBlank()) {
            runCatching {
                val ts = System.currentTimeMillis() / 1000L
                val sign = hmacLyricsSign(cleanId, ts)
                val root = getJson(
                    "/tracks/$cleanId/lyrics?format=LRC&timeStamp=$ts&sign=${enc(sign)}",
                    useAuth = true
                )
                val dlUrl = root.getAsJsonObject("result")?.get("downloadUrl")
                    ?.takeIf { !it.isJsonNull }?.asString
                if (!dlUrl.isNullOrBlank()) {
                    val lrcText = ProxySupport.clientFor("yandex").newCall(
                        Request.Builder().url(dlUrl).header("User-Agent", ua).build()
                    ).execute().use { r ->
                        if (r.isSuccessful) r.body?.string() else null
                    }
                    if (!lrcText.isNullOrBlank()) {
                        val (lines, plain) = LyricsEngine.parseLrcStatic(lrcText)
                        if (lines.isNotEmpty()) {
                            return LyricsResult(
                                found = true,
                                synced = true,
                                source = I18n.tr("Яндекс Музыка", "Yandex Music"),
                                source_id = "yandex",
                                lines = lines,
                                plain_lyrics = plain
                            )
                        }
                        if (plain.isNotBlank()) {
                            return LyricsResult(
                                found = true,
                                synced = false,
                                source = I18n.tr("Яндекс Музыка", "Yandex Music"),
                                source_id = "yandex",
                                lines = emptyList(),
                                plain_lyrics = plain
                            )
                        }
                    }
                }
            }
        }
        // 2. Fallback to supplement plain lyrics
        return runCatching {
            val root = getJson("/tracks/$cleanId/supplement", useAuth = !token.isNullOrBlank())
            val lyr = root.getAsJsonObject("result")?.getAsJsonObject("lyrics") ?: return null
            val full = lyr.get("fullLyrics")?.takeIf { !it.isJsonNull }?.asString?.trim()
            if (!full.isNullOrBlank()) {
                LyricsResult(true, false, I18n.tr("Яндекс Музыка", "Yandex Music"), "yandex", emptyList(), full)
            } else null
        }.getOrNull()
    }

    fun getUserPlaylists(): List<PlaylistSummary> {
        val uid = ensureUid()
        val out = mutableListOf<PlaylistSummary>()
        val likedCount = runCatching {
            getJson("/users/$uid/likes/tracks")
                .getAsJsonObject("result")
                ?.getAsJsonObject("library")
                ?.getAsJsonArray("tracks")?.size() ?: 0
        }.getOrDefault(0)
        out.add(
            PlaylistSummary(
                id = "liked",
                name = I18n.tr("Мне нравится", "Liked Tracks"),
                description = I18n.tr("Любимые треки из вашего аккаунта Яндекс Музыки", "Liked tracks from your Yandex Music account"),
                source_provider = "yandex",
                external_id = "liked",
                is_virtual = true,
                track_count = likedCount
            )
        )
        val root = getJson("/users/$uid/playlists/list")
        root.getAsJsonArray("result")?.forEach { el ->
            val pl = el.asJsonObject
            val kind = pl.get("kind")?.asString ?: return@forEach
            val cover = coverUrl(pl.getAsJsonObject("cover")?.get("uri")?.asString)
                ?: pl.getAsJsonObject("cover")?.getAsJsonArray("itemsUri")?.firstOrNull()?.asString?.let { coverUrl(it) }
            out.add(
                PlaylistSummary(
                    id = kind,
                    name = pl.get("title")?.asString ?: I18n.tr("Плейлист $kind", "Playlist $kind"),
                    description = pl.get("description")?.takeIf { !it.isJsonNull }?.asString ?: "",
                    cover_url = cover,
                    source_provider = "yandex",
                    external_id = kind,
                    owner = cachedLogin,
                    track_count = pl.get("trackCount")?.asInt ?: 0
                )
            )
        }
        return out
    }

    private fun fetchTracksByIds(ids: List<String>): List<Track> {
        if (ids.isEmpty()) return emptyList()
        val out = mutableListOf<Track>()
        for (chunk in ids.chunked(100)) {
            val form = FormBody.Builder().apply {
                chunk.forEach { add("track-ids", it) }
                add("with-positions", "false")
            }.build()
            ProxySupport.clientFor("yandex").newCall(req("/tracks").post(form).build()).execute().use { r ->
                if (!r.isSuccessful) return@use
                val root = JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject
                root.getAsJsonArray("result")?.forEach { el ->
                    parseTrack(el.asJsonObject)?.let { out.add(it) }
                }
            }
        }
        return out
    }

    fun getPlaylistDetail(playlistId: String): PlaylistDetail {
        val uid = ensureUid()
        if (playlistId == "liked") {
            val root = getJson("/users/$uid/likes/tracks")
            val arr = root.getAsJsonObject("result")?.getAsJsonObject("library")?.getAsJsonArray("tracks")
            val ids = arr?.mapNotNull { it.asJsonObject.get("id")?.asString } ?: emptyList()
            val tracks = fetchTracksByIds(ids)
            return PlaylistDetail(
                id = "liked",
                name = I18n.tr("Мне нравится", "Liked Tracks"),
                description = I18n.tr("Любимые треки Яндекс Музыки", "Yandex Music Liked Tracks"),
                cover_url = tracks.firstOrNull { !it.artwork_url.isNullOrBlank() }?.artwork_url,
                source_provider = "yandex",
                external_id = "liked",
                is_virtual = true,
                track_count = tracks.size,
                tracks = tracks
            )
        }
        val root = getJson("/users/$uid/playlists/$playlistId")
        val pl = root.getAsJsonObject("result") ?: throw ApiError(404, I18n.tr("Плейлист не найден в Яндекс Музыке.", "Playlist not found on Yandex Music."))
        val tracks = pl.getAsJsonArray("tracks")?.mapNotNull {
            it.asJsonObject.getAsJsonObject("track")?.let { t -> parseTrack(t) }
        } ?: emptyList()
        val plCover = coverUrl(pl.getAsJsonObject("cover")?.get("uri")?.takeIf { !it.isJsonNull }?.asString)
            ?: pl.getAsJsonObject("cover")?.getAsJsonArray("itemsUri")?.firstOrNull()?.asString?.let { coverUrl(it) }
            ?: tracks.firstOrNull { !it.artwork_url.isNullOrBlank() }?.artwork_url
        return PlaylistDetail(
            id = playlistId,
            name = pl.get("title")?.asString ?: I18n.tr("Плейлист $playlistId", "Playlist $playlistId"),
            description = pl.get("description")?.takeIf { !it.isJsonNull }?.asString ?: "",
            cover_url = plCover,
            source_provider = "yandex",
            external_id = playlistId,
            owner = cachedLogin,
            track_count = tracks.size,
            tracks = tracks
        )
    }

    fun createPlaylist(title: String): PlaylistSummary {
        val uid = ensureUid()
        val form = FormBody.Builder().add("title", title.trim()).add("visibility", "private").build()
        ProxySupport.clientFor("yandex").newCall(req("/users/$uid/playlists/create").post(form).build()).execute().use { r ->
            if (!r.isSuccessful) throw ApiError(r.code, I18n.tr("Не удалось создать плейлист в Яндекс Музыке.", "Could not create Yandex Music playlist."))
            val pl = JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject.getAsJsonObject("result")
            val kind = pl.get("kind").asString
            return PlaylistSummary(
                id = kind,
                name = pl.get("title")?.asString ?: title,
                source_provider = "yandex",
                external_id = kind,
                track_count = 0
            )
        }
    }

    fun renamePlaylist(playlistId: String, newName: String): PlaylistDetail {
        val uid = ensureUid()
        val form = FormBody.Builder().add("value", newName.trim()).build()
        ProxySupport.clientFor("yandex").newCall(req("/users/$uid/playlists/$playlistId/name").post(form).build()).execute().use { r ->
            if (!r.isSuccessful) throw ApiError(r.code, I18n.tr("Не удалось переименовать плейлист.", "Could not rename playlist."))
        }
        return getPlaylistDetail(playlistId)
    }

    fun deletePlaylist(playlistId: String): Boolean {
        val uid = ensureUid()
        val form = FormBody.Builder().build()
        ProxySupport.clientFor("yandex").newCall(req("/users/$uid/playlists/$playlistId/delete").post(form).build()).execute().use { r ->
            return r.isSuccessful
        }
    }

    private fun getPlaylistRevision(playlistId: String): Int {
        val uid = ensureUid()
        val root = getJson("/users/$uid/playlists/$playlistId")
        return root.getAsJsonObject("result")?.get("revision")?.asInt ?: 1
    }

    fun addTrackToPlaylist(playlistId: String, trackId: String, albumId: String?): PlaylistDetail {
        val uid = ensureUid()
        val rev = getPlaylistRevision(playlistId)
        val trackObj = com.google.gson.JsonObject().apply {
            addProperty("id", trackId)
            if (!albumId.isNullOrBlank()) addProperty("albumId", albumId)
        }
        val diff = com.google.gson.JsonArray().apply {
            add(com.google.gson.JsonObject().apply {
                addProperty("op", "insert")
                addProperty("at", 0)
                add("tracks", com.google.gson.JsonArray().apply { add(trackObj) })
            })
        }
        val form = FormBody.Builder()
            .add("diff", diff.toString())
            .add("revision", rev.toString())
            .build()
        ProxySupport.clientFor("yandex").newCall(req("/users/$uid/playlists/$playlistId/change").post(form).build()).execute().use { r ->
            if (!r.isSuccessful) throw ApiError(r.code, I18n.tr("Не удалось добавить трек в плейлист Яндекс Музыки.", "Could not add track to Yandex Music playlist."))
        }
        return getPlaylistDetail(playlistId)
    }

    fun removeTrackFromPlaylist(playlistId: String, trackId: String, position: Int?): PlaylistDetail {
        val uid = ensureUid()
        val root = getJson("/users/$uid/playlists/$playlistId")
        val pl = root.getAsJsonObject("result") ?: throw ApiError(404, I18n.tr("Плейлист не найден.", "Playlist not found."))
        val rev = pl.get("revision")?.asInt ?: 1
        val tracks = pl.getAsJsonArray("tracks") ?: com.google.gson.JsonArray()
        var targetIdx = -1
        if (position != null && position in 0 until tracks.size()) {
            val cand = tracks.get(position).asJsonObject
            if (cand.get("id")?.asString == trackId) targetIdx = position
        }
        if (targetIdx < 0) {
            for (i in 0 until tracks.size()) {
                if (tracks.get(i).asJsonObject.get("id")?.asString == trackId) {
                    targetIdx = i
                    break
                }
            }
        }
        if (targetIdx < 0) return getPlaylistDetail(playlistId)
        val diff = com.google.gson.JsonArray().apply {
            add(com.google.gson.JsonObject().apply {
                addProperty("op", "delete")
                addProperty("from", targetIdx)
                addProperty("to", targetIdx + 1)
            })
        }
        val form = FormBody.Builder()
            .add("diff", diff.toString())
            .add("revision", rev.toString())
            .build()
        ProxySupport.clientFor("yandex").newCall(req("/users/$uid/playlists/$playlistId/change").post(form).build()).execute().use { r ->
            if (!r.isSuccessful) throw ApiError(r.code, I18n.tr("Не удалось удалить трек из плейлиста Яндекс Музыки.", "Could not remove track from Yandex Music playlist."))
        }
        return getPlaylistDetail(playlistId)
    }

    fun getRecommendations(limit: Int = 18, lastTrackId: String? = null): Pair<List<Track>, String?> {
        if (token.isNullOrBlank()) {
            throw ApiError(401, I18n.tr("Подключите аккаунт Яндекс Музыки для «Моей волны».", "Connect your Yandex Music account to use My Wave."))
        }
        val path = buildString {
            append("/rotor/station/user:onyourwave/tracks?settings2=true")
            if (!lastTrackId.isNullOrBlank()) append("&queue=${enc(lastTrackId)}")
        }
        val root = getJson(path, useAuth = true)
        val res = root.getAsJsonObject("result") ?: throw ApiError(404, "No wave tracks")
        val batchId = res.get("batchId")?.takeIf { !it.isJsonNull }?.asString
        val seq = res.getAsJsonArray("sequence")?.mapNotNull {
            it.asJsonObject.getAsJsonObject("track")?.let { t -> parseTrack(t) }
        }?.take(limit) ?: emptyList()
        return seq to batchId
    }

    fun sendWaveFeedback(
        trackId: String,
        event: String,
        batchId: String? = null,
        playedSeconds: Double = 0.0
    ): Boolean {
        if (token.isNullOrBlank() || trackId.isBlank()) return false
        val type = when (event) {
            "started" -> "trackStarted"
            "skip" -> "skip"
            "finished" -> "trackFinished"
            else -> return false
        }
        return runCatching {
            val isoTs = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).apply {
                timeZone = java.util.TimeZone.getTimeZone("UTC")
            }.format(java.util.Date())
            val payload = JsonObject().apply {
                addProperty("type", type)
                addProperty("timestamp", isoTs)
                addProperty("trackId", trackId)
                if (event == "skip" || event == "finished") {
                    addProperty("totalPlayedSeconds", playedSeconds.coerceAtLeast(0.0))
                }
            }
            val path = buildString {
                append("/rotor/station/user:onyourwave/feedback")
                if (!batchId.isNullOrBlank()) append("?batch-id=${enc(batchId)}")
            }
            val reqBody = payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
            ProxySupport.clientFor("yandex").newCall(req(path, useAuth = true).post(reqBody).build()).execute().use { r ->
                r.isSuccessful
            }
        }.getOrDefault(false)
    }

    fun matchesPlaylistUrl(url: String): Boolean = url.contains("music.yandex.") && url.contains("/playlists/")

    fun importPlaylistFromUrl(url: String): PlaylistDetail {
        val m = Regex("""/users/([^/]+)/playlists/(\d+)""").find(url)
            ?: throw ApiError(400, I18n.tr("Требуется ссылка формата /users/<login>/playlists/<kind>.", "Link must use /users/<login>/playlists/<kind> format."))
        val owner = m.groupValues[1]
        val kind = m.groupValues[2]
        val root = getJson("/users/$owner/playlists/$kind", useAuth = !token.isNullOrBlank())
        val pl = root.getAsJsonObject("result") ?: throw ApiError(404, I18n.tr("Плейлист не найден.", "Playlist not found."))
        val tracks = pl.getAsJsonArray("tracks")?.mapNotNull {
            it.asJsonObject.getAsJsonObject("track")?.let { t -> parseTrack(t) }
        } ?: emptyList()
        return PlaylistDetail(
            id = kind,
            name = pl.get("title")?.asString ?: "Yandex Playlist",
            description = pl.get("description")?.takeIf { !it.isJsonNull }?.asString ?: "",
            cover_url = tracks.firstOrNull { !it.artwork_url.isNullOrBlank() }?.artwork_url,
            source_provider = "yandex",
            external_id = kind,
            owner = owner,
            track_count = tracks.size,
            tracks = tracks
        )
    }

    @Suppress("unused")
    private fun JsonElement?.asStrOrNull(): String? = if (this == null || isJsonNull) null else asString
}

class ApiError(val statusCode: Int, override val message: String) : RuntimeException(message)
