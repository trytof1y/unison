package app.unison.player

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import okhttp3.Request
import java.net.URLEncoder

class SpotifyProvider(@Volatile var token: String? = null) {
    private val base = "https://api.spotify.com/v1"
    private fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")

    private fun cleanToken(raw: String): String {
        val s = raw.trim()
        val m = Regex("""access_token=([^&\s#]+)""").find(s)
        return (m?.groupValues?.get(1) ?: s).removePrefix("Bearer ").trim()
    }

    private fun getJson(path: String): JsonObject {
        val t = token?.trim()
        if (t.isNullOrEmpty()) throw ApiError(401, I18n.tr("Аккаунт Spotify не подключён.", "Spotify account is not connected."))
        val url = if (path.startsWith("http")) path else "$base$path"
        val req = Request.Builder().url(url).header("Authorization", "Bearer $t").build()
        ProxySupport.clientFor("spotify").newCall(req).execute().use { r ->
            if (r.code == 401) throw ApiError(401, I18n.tr("Токен Spotify истёк или отклонён.", "Spotify token expired or rejected."))
            if (r.code == 403) throw ApiError(403, I18n.tr("Недостаточно прав Spotify.", "Insufficient Spotify permissions."))
            if (!r.isSuccessful) throw ApiError(r.code, I18n.tr("Ошибка Spotify API (${r.code}).", "Spotify API error (${r.code})."))
            return JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject
        }
    }

    fun getAccountProfile(): AccountProfile? {
        if (token.isNullOrBlank()) return null
        return runCatching {
            val me = getJson("/me")
            val isPrem = me.get("product")?.asString == "premium"
            val avatar = me.getAsJsonArray("images")?.firstOrNull()?.asJsonObject?.get("url")?.asString
            AccountProfile(
                provider = "spotify",
                connected = true,
                username = me.get("id")?.asString,
                display_name = me.get("display_name")?.takeIf { !it.isJsonNull }?.asString ?: me.get("id")?.asString,
                avatar_url = avatar,
                subscription_label = if (isPrem) I18n.tr("Spotify Premium (матчинг в Unison EQ)", "Spotify Premium (matched in Unison EQ)")
                    else I18n.tr("Spotify Free (матчинг в Unison EQ)", "Spotify Free (matched in Unison EQ)")
            )
        }.getOrNull()
    }

    fun connectManual(raw: String): Pair<String, AccountProfile> {
        val clean = cleanToken(raw)
        if (clean.length < 20) throw ApiError(400, I18n.tr("Токен Spotify слишком короткий.", "Spotify token is too short."))
        val prev = token
        token = clean
        val prof = getAccountProfile()
        if (prof == null) {
            token = prev
            throw ApiError(401, I18n.tr("Токен Spotify отклонён.", "Spotify token rejected."))
        }
        return clean to prof
    }

    private fun parseTrack(obj: JsonObject): Track? {
        val id = obj.get("id")?.takeIf { !it.isJsonNull }?.asString ?: return null
        val title = obj.get("name")?.takeIf { !it.isJsonNull }?.asString ?: I18n.tr("Без названия", "Untitled")
        val artists = obj.getAsJsonArray("artists")?.mapNotNull { it.asJsonObject.get("name")?.asString } ?: emptyList()
        val album = obj.getAsJsonObject("album")
        val cover = album?.getAsJsonArray("images")?.firstOrNull()?.asJsonObject?.get("url")?.asString
        return Track(
            provider = "spotify",
            track_id = id,
            title = title,
            artists = artists,
            album = album?.get("name")?.asString,
            album_id = album?.get("id")?.asString,
            duration_ms = obj.get("duration_ms")?.asLong ?: 0L,
            artwork_url = cover,
            explicit = obj.get("explicit")?.asBoolean ?: false,
            available = obj.get("is_playable")?.asBoolean ?: true,
            external_url = obj.getAsJsonObject("external_urls")?.get("spotify")?.asString
        )
    }

    fun searchFull(query: String, limit: Int = 20, offset: Int = 0): Pair<List<Track>, List<ArtistSummary>> {
        val root = getJson("/search?q=${enc(query)}&type=track,artist&limit=${limit.coerceIn(1, 50)}&offset=$offset")
        val tracks = root.getAsJsonObject("tracks")?.getAsJsonArray("items")?.mapNotNull { parseTrack(it.asJsonObject) } ?: emptyList()
        val artists = root.getAsJsonObject("artists")?.getAsJsonArray("items")?.mapNotNull { el ->
            val o = el.asJsonObject
            ArtistSummary(
                provider = "spotify",
                artist_id = o.get("id")?.asString ?: return@mapNotNull null,
                name = o.get("name")?.asString ?: return@mapNotNull null,
                avatar_url = o.getAsJsonArray("images")?.firstOrNull()?.asJsonObject?.get("url")?.asString,
                genres = o.getAsJsonArray("genres")?.mapNotNull { it.asString } ?: emptyList(),
                likes_count = o.getAsJsonObject("followers")?.get("total")?.asInt
            )
        } ?: emptyList()
        return tracks to artists
    }

    fun getUserPlaylists(): List<PlaylistSummary> {
        val out = mutableListOf(
            PlaylistSummary(
                id = "liked",
                name = "Liked Songs",
                description = I18n.tr("Любимые треки из вашего аккаунта Spotify", "Liked songs from your Spotify account"),
                source_provider = "spotify",
                external_id = "liked",
                is_virtual = true
            )
        )
        val root = getJson("/me/playlists?limit=50")
        root.getAsJsonArray("items")?.forEach { el ->
            val pl = el.asJsonObject
            out.add(
                PlaylistSummary(
                    id = pl.get("id")?.asString ?: return@forEach,
                    name = pl.get("name")?.asString ?: I18n.tr("Плейлист Spotify", "Spotify Playlist"),
                    description = pl.get("description")?.takeIf { !it.isJsonNull }?.asString ?: "",
                    cover_url = pl.getAsJsonArray("images")?.firstOrNull()?.asJsonObject?.get("url")?.asString,
                    source_provider = "spotify",
                    external_id = pl.get("id")?.asString,
                    track_count = pl.getAsJsonObject("tracks")?.get("total")?.asInt ?: 0
                )
            )
        }
        return out
    }

    fun getPlaylistDetail(id: String): PlaylistDetail {
        if (id == "liked") {
            val tracks = mutableListOf<Track>()
            var nextUrl: String? = "/me/tracks?limit=50"
            var pages = 0
            while (!nextUrl.isNullOrBlank() && pages < 20) {
                val root = getJson(nextUrl)
                root.getAsJsonArray("items")?.forEach { el ->
                    el.asJsonObject.getAsJsonObject("track")?.let { t -> parseTrack(t)?.let { tracks.add(it) } }
                }
                nextUrl = root.get("next")?.takeIf { !it.isJsonNull }?.asString
                pages++
            }
            return PlaylistDetail(
                id = "liked",
                name = "Liked Songs",
                description = I18n.tr("Любимые треки Spotify", "Spotify Liked Songs"),
                cover_url = tracks.firstOrNull { !it.artwork_url.isNullOrBlank() }?.artwork_url,
                source_provider = "spotify",
                external_id = "liked",
                is_virtual = true,
                track_count = tracks.size,
                tracks = tracks
            )
        }
        val pl = getJson("/playlists/$id")
        val tracks = mutableListOf<Track>()
        var tracksObj = pl.getAsJsonObject("tracks")
        var pages = 0
        while (tracksObj != null && pages < 20) {
            tracksObj.getAsJsonArray("items")?.forEach { el ->
                el.asJsonObject.getAsJsonObject("track")?.let { t -> parseTrack(t)?.let { tracks.add(it) } }
            }
            val nextUrl = tracksObj.get("next")?.takeIf { !it.isJsonNull }?.asString
            tracksObj = if (!nextUrl.isNullOrBlank()) getJson(nextUrl) else null
            pages++
        }
        return PlaylistDetail(
            id = id,
            name = pl.get("name")?.asString ?: "Spotify Playlist",
            description = pl.get("description")?.takeIf { !it.isJsonNull }?.asString ?: "",
            cover_url = pl.getAsJsonArray("images")?.firstOrNull()?.asJsonObject?.get("url")?.asString
                ?: tracks.firstOrNull { !it.artwork_url.isNullOrBlank() }?.artwork_url,
            source_provider = "spotify",
            external_id = id,
            track_count = tracks.size,
            tracks = tracks
        )
    }

    fun getTrack(trackId: String): Track? {
        return runCatching { parseTrack(getJson("/tracks/$trackId")) }.getOrNull()
    }
}
