package app.unison.player

import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request as NpRequest
import org.schabi.newpipe.extractor.downloader.Response as NpResponse
import org.schabi.newpipe.extractor.playlist.PlaylistInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamInfo as NpStreamInfo
import java.io.IOException

/** OkHttp-backed NewPipeExtractor downloader routed through ProxySupport. */
class UnisonNewPipeDownloader : Downloader() {
    override fun execute(request: NpRequest): NpResponse {
        val service = if (request.url().contains("soundcloud")) "soundcloud" else "youtube"
        val client = ProxySupport.clientFor(service)
        val bodyBytes = request.dataToSend()
        val reqBody = bodyBytes?.toRequestBody("application/octet-stream".toMediaTypeOrNull())
        val builder = Request.Builder()
            .url(request.url())
            .method(request.httpMethod(), if (request.httpMethod() == "GET" || request.httpMethod() == "HEAD") null else reqBody ?: ByteArray(0).toRequestBody(null))
        builder.header("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36")
        request.headers().forEach { (k, values) ->
            values.forEach { v -> builder.addHeader(k, v) }
        }
        client.newCall(builder.build()).execute().use { resp ->
            val respBody = resp.body?.string() ?: ""
            return NpResponse(
                resp.code,
                resp.message,
                resp.headers.toMultimap(),
                respBody,
                resp.request.url.toString()
            )
        }
    }
}

object NewPipeEngine {
    @Volatile private var initialized = false

    fun ensureInit() {
        if (initialized) return
        synchronized(this) {
            if (!initialized) {
                NewPipe.init(UnisonNewPipeDownloader())
                initialized = true
            }
        }
    }

    private fun toTrack(provider: String, item: StreamInfoItem): Track {
        val url = item.url ?: ""
        val thumb = item.thumbnails.maxByOrNull { it.height }?.url
        val id = when (provider) {
            "youtube" -> Regex("""[?&]v=([^&]+)""").find(url)?.groupValues?.get(1) ?: url.hashCode().toString()
            else -> url.trimEnd('/').substringAfterLast('/').ifEmpty { url.hashCode().toString() }
        }
        val extra = mutableMapOf<String, Any?>()
        if (url.startsWith("http")) extra["source_url"] = url
        return Track(
            provider = provider,
            track_id = id,
            title = item.name ?: I18n.tr("Без названия", "Untitled"),
            artists = listOfNotNull(item.uploaderName?.takeIf { it.isNotBlank() }),
            duration_ms = (item.duration.coerceAtLeast(0L)) * 1000L,
            artwork_url = thumb,
            available = true,
            external_url = url.takeIf { it.startsWith("http") },
            extra = extra
        )
    }

    fun search(provider: String, query: String, limit: Int = 20, offset: Int = 0): List<Track> {
        if (offset > 0) return emptyList()
        ensureInit()
        val svc = if (provider == "soundcloud") ServiceList.SoundCloud else ServiceList.YouTube
        val filter = if (provider == "soundcloud") listOf("tracks") else listOf("videos")
        val ext = svc.getSearchExtractor(query, filter, "")
        ext.fetchPage()
        return ext.initialPage.items
            .filterIsInstance<StreamInfoItem>()
            .take(limit)
            .map { toTrack(provider, it) }
    }

    fun suggest(query: String): List<String> {
        ensureInit()
        return runCatching {
            ServiceList.YouTube.suggestionExtractor.suggestionList(query).take(8)
        }.getOrDefault(emptyList())
    }

    fun resolveStream(provider: String, trackId: String, sourceUrl: String?): StreamInfo {
        ensureInit()
        val svc = if (provider == "soundcloud") ServiceList.SoundCloud else ServiceList.YouTube
        val url = when {
            !sourceUrl.isNullOrBlank() && sourceUrl.startsWith("http") -> sourceUrl
            provider == "youtube" -> "https://www.youtube.com/watch?v=$trackId"
            else -> throw ApiError(400, I18n.tr("Не указана ссылка SoundCloud.", "SoundCloud source URL is missing."))
        }
        val info = NpStreamInfo.getInfo(svc, url)
        val audio = info.audioStreams
            .filter { !it.content.isNullOrBlank() }
            .maxByOrNull { it.averageBitrate }
        if (audio != null) {
            return StreamInfo(
                url = audio.content,
                mime_type = audio.format?.mimeType ?: "audio/mp4",
                is_hls = audio.content.contains(".m3u8")
            )
        }
        val hls = info.hlsUrl
        if (!hls.isNullOrBlank()) {
            return StreamInfo(url = hls, mime_type = "application/x-mpegURL", is_hls = true)
        }
        throw ApiError(404, I18n.tr("Не найден аудиопоток для этого трека.", "No audio stream found for this track."))
    }

    fun matchesPlaylistUrl(url: String): Boolean {
        return (url.contains("youtube.com") || url.contains("youtu.be")) && url.contains("list=") ||
            url.contains("soundcloud.com/") && url.contains("/sets/")
    }

    fun importPlaylist(url: String): PlaylistDetail {
        ensureInit()
        val isSc = url.contains("soundcloud.com")
        val svc = if (isSc) ServiceList.SoundCloud else ServiceList.YouTube
        val prov = if (isSc) "soundcloud" else "youtube"
        val info = PlaylistInfo.getInfo(svc, url)
        val tracks = info.relatedItems.filterIsInstance<StreamInfoItem>().map { toTrack(prov, it) }
        return PlaylistDetail(
            id = info.id ?: url.hashCode().toString(),
            name = info.name ?: I18n.tr("Импорт из $prov", "Imported from $prov"),
            cover_url = info.thumbnails.maxByOrNull { it.height }?.url ?: tracks.firstOrNull()?.artwork_url,
            source_provider = prov,
            track_count = tracks.size,
            tracks = tracks
        )
    }

    @Suppress("unused")
    private fun ignoreIo(e: IOException) = e
}
