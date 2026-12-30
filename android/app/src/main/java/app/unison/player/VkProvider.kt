package app.unison.player

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import okhttp3.Request
import java.net.URLEncoder

class VkProvider(
    @Volatile var token: String? = null,
    @Volatile var userAgent: String = "KateMobileAndroid/56 lite-460 (Android 4.4.2; SDK 19; x86; unknown Android SDK built for x86; en)"
) {
    private val base = "https://api.vk.com/method"
    private val v = "5.131"
    private fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")

    private fun cleanToken(raw: String): String {
        val s = raw.trim()
        val m = Regex("""access_token=([^&\s#]+)""").find(s)
        return (m?.groupValues?.get(1) ?: s).trim()
    }

    private fun call(method: String, params: Map<String, String>): JsonObject {
        val t = token?.trim()
        if (t.isNullOrEmpty()) throw ApiError(401, I18n.tr("Аккаунт VK Музыки не подключён.", "VK Music account is not connected."))
        val qs = buildString {
            append("access_token=").append(enc(t)).append("&v=").append(v)
            params.forEach { (k, valStr) -> append("&").append(enc(k)).append("=").append(enc(valStr)) }
        }
        val req = Request.Builder().url("$base/$method?$qs").header("User-Agent", userAgent).build()
        ProxySupport.clientFor("vk").newCall(req).execute().use { r ->
            val obj = JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject
            if (obj.has("error")) {
                val err = obj.getAsJsonObject("error")
                val code = err.get("error_code")?.asInt ?: 0
                val msg = err.get("error_msg")?.asString ?: I18n.tr("Ошибка VK API", "VK API error")
                when (code) {
                    5 -> throw ApiError(401, I18n.tr("Токен VK недействителен или истёк.", "VK token is invalid or expired."))
                    9 -> throw ApiError(429, I18n.tr("Лимит запросов VK (код 9).", "VK rate limit (code 9)."))
                    14 -> throw ApiError(429, I18n.tr("VK запросил капчу.", "VK requested a captcha."))
                    2222 -> throw ApiError(429, I18n.tr("Исчерпана квота VK API (код 2222).", "VK API quota exceeded (code 2222)."))
                    else -> throw ApiError(400, msg)
                }
            }
            return obj
        }
    }

    fun getAccountProfile(): AccountProfile? {
        if (token.isNullOrBlank()) return null
        return runCatching {
            val res = call("users.get", mapOf("fields" to "photo_100,screen_name")).getAsJsonArray("response")
            val me = res?.firstOrNull()?.asJsonObject ?: return null
            val first = me.get("first_name")?.asString.orEmpty()
            val last = me.get("last_name")?.asString.orEmpty()
            AccountProfile(
                provider = "vk",
                connected = true,
                username = me.get("screen_name")?.asString ?: me.get("id")?.asString,
                display_name = "$first $last".trim().ifEmpty { "VK User" },
                avatar_url = me.get("photo_100")?.asString,
                subscription_label = I18n.tr("Доступ к аудио активен", "Audio access active")
            )
        }.getOrNull()
    }

    fun verifyAndConnect(rawToken: String, customUa: String?): Pair<String, AccountProfile> {
        val clean = cleanToken(rawToken)
        if (clean.length < 20) throw ApiError(400, I18n.tr("Токен VK слишком короткий.", "VK token is too short."))
        val prevTok = token
        val prevUa = userAgent
        token = clean
        if (!customUa.isNullOrBlank()) userAgent = customUa.trim()
        val prof = getAccountProfile()
        if (prof == null) {
            token = prevTok
            userAgent = prevUa
            throw ApiError(401, I18n.tr("VK не вернул профиль пользователя.", "VK did not return a user profile."))
        }
        return clean to prof
    }

    private fun parseTrack(o: JsonObject): Track? {
        val ownerId = o.get("owner_id")?.asString ?: return null
        val id = o.get("id")?.asString ?: return null
        val url = o.get("url")?.takeIf { !it.isJsonNull }?.asString
        val extra = mutableMapOf<String, Any?>()
        if (!url.isNullOrBlank()) extra["direct_url"] = url
        val thumb = o.getAsJsonObject("album")?.getAsJsonObject("thumb")?.get("photo_300")?.asString
        return Track(
            provider = "vk",
            track_id = "${ownerId}_$id",
            title = o.get("title")?.asString ?: I18n.tr("Без названия", "Untitled"),
            artists = listOfNotNull(o.get("artist")?.asString),
            album = o.getAsJsonObject("album")?.get("title")?.asString,
            duration_ms = (o.get("duration")?.asLong ?: 0L) * 1000L,
            artwork_url = thumb,
            explicit = o.get("is_explicit")?.asBoolean ?: false,
            available = !url.isNullOrBlank(),
            extra = extra
        )
    }

    fun search(query: String, limit: Int = 20, offset: Int = 0): List<Track> {
        val resp = call("audio.search", mapOf("q" to query, "count" to limit.toString(), "offset" to offset.toString()))
        return resp.getAsJsonObject("response")?.getAsJsonArray("items")?.mapNotNull { parseTrack(it.asJsonObject) } ?: emptyList()
    }

    fun getUserPlaylists(): List<PlaylistSummary> {
        val out = mutableListOf(
            PlaylistSummary(
                id = "my",
                name = I18n.tr("Моя музыка", "My Music"),
                description = I18n.tr("Аудиозаписи из вашего профиля VK", "Audio tracks from your VK profile"),
                source_provider = "vk",
                external_id = "my",
                is_virtual = true
            )
        )
        runCatching {
            val me = call("users.get", emptyMap()).getAsJsonArray("response")?.firstOrNull()?.asJsonObject
            val ownerId = me?.get("id")?.asString ?: return@runCatching
            val resp = call("audio.getPlaylists", mapOf("owner_id" to ownerId, "count" to "100"))
            resp.getAsJsonObject("response")?.getAsJsonArray("items")?.forEach { el ->
                val pl = el.asJsonObject
                val plOwner = pl.get("owner_id")?.asString ?: ownerId
                val plId = pl.get("id")?.asString ?: return@forEach
                val accessKey = pl.get("access_key")?.takeIf { !it.isJsonNull }?.asString
                val extId = if (!accessKey.isNullOrBlank()) "${plOwner}_${plId}_$accessKey" else "${plOwner}_$plId"
                val cover = pl.getAsJsonObject("photo")?.get("photo_300")?.asString
                    ?: pl.getAsJsonObject("photo")?.get("photo_270")?.asString
                out.add(
                    PlaylistSummary(
                        id = extId,
                        name = pl.get("title")?.asString ?: "VK Playlist",
                        description = pl.get("description")?.takeIf { !it.isJsonNull }?.asString ?: "",
                        cover_url = cover,
                        source_provider = "vk",
                        external_id = extId,
                        track_count = pl.get("count")?.asInt ?: 0
                    )
                )
            }
        }
        return out
    }

    fun getPlaylistDetail(id: String): PlaylistDetail {
        val tracks = mutableListOf<Track>()
        var name = I18n.tr("Моя музыка", "My Music")
        val paramsBase = mutableMapOf<String, String>()
        if (id != "my") {
            val parts = id.split("_")
            if (parts.size >= 2) {
                paramsBase["owner_id"] = parts[0]
                paramsBase["album_id"] = parts[1]
                if (parts.size >= 3) paramsBase["access_key"] = parts[2]
                name = I18n.tr("Плейлист VK", "VK Playlist")
            }
        }
        var offset = 0
        val pageSize = 200
        while (offset < 2000) {
            val p = paramsBase.toMutableMap().apply {
                put("count", pageSize.toString())
                put("offset", offset.toString())
            }
            val resp = call("audio.get", p)
            val items = resp.getAsJsonObject("response")?.getAsJsonArray("items") ?: break
            if (items.size() == 0) break
            items.forEach { el -> parseTrack(el.asJsonObject)?.let { tracks.add(it) } }
            val total = resp.getAsJsonObject("response")?.get("count")?.asInt ?: (offset + items.size())
            offset += items.size()
            if (items.size() < pageSize || offset >= total) break
        }
        return PlaylistDetail(
            id = id,
            name = name,
            cover_url = tracks.firstOrNull { !it.artwork_url.isNullOrBlank() }?.artwork_url,
            source_provider = "vk",
            external_id = id,
            is_virtual = id == "my",
            track_count = tracks.size,
            tracks = tracks
        )
    }

    fun getStreamInfo(trackId: String): StreamInfo {
        val resp = call("audio.getById", mapOf("audios" to trackId))
        val item = resp.getAsJsonArray("response")?.firstOrNull()?.asJsonObject
            ?: throw ApiError(404, I18n.tr("VK не вернул ссылку на аудиофайл.", "VK did not return an audio URL."))
        val url = item.get("url")?.asString?.takeIf { it.isNotBlank() }
            ?: throw ApiError(403, I18n.tr("Этот трек VK ограничен.", "This VK track is restricted."))
        return StreamInfo(url = url, mime_type = if (url.contains(".m3u8")) "application/x-mpegURL" else "audio/mpeg", is_hls = url.contains(".m3u8"))
    }

    fun getRecommendations(limit: Int = 18): List<Track> {
        val resp = call("audio.getRecommendations", mapOf("count" to limit.toString()))
        return resp.getAsJsonObject("response")?.getAsJsonArray("items")?.mapNotNull { parseTrack(it.asJsonObject) } ?: emptyList()
    }
}
