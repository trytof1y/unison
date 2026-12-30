package app.unison.player

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

data class Track(
    val provider: String,
    val track_id: String,
    val title: String,
    val artists: List<String> = emptyList(),
    val album: String? = null,
    val album_id: String? = null,
    val duration_ms: Long = 0L,
    val artwork_url: String? = null,
    val explicit: Boolean = false,
    val available: Boolean = true,
    val is_preview: Boolean = false,
    val external_url: String? = null,
    val extra: MutableMap<String, Any?> = mutableMapOf()
) {
    val uid: String get() = "$provider:$track_id"
}

data class ArtistSummary(
    val provider: String,
    val artist_id: String,
    val name: String,
    val avatar_url: String? = null,
    val genres: List<String> = emptyList(),
    val likes_count: Int? = null
)

data class AlbumSummary(
    val provider: String,
    val album_id: String,
    val title: String,
    val artists: List<String> = emptyList(),
    val year: Int? = null,
    val release_date: String? = null,
    val cover_url: String? = null,
    val track_count: Int = 0,
    val album_type: String? = null
)

data class ArtistDetail(
    val provider: String,
    val artist_id: String,
    val name: String,
    val avatar_url: String? = null,
    val cover_url: String? = null,
    val description: String? = null,
    val genres: List<String> = emptyList(),
    val likes_count: Int? = null,
    val monthly_listeners: Int? = null,
    val popular_tracks: List<Track> = emptyList(),
    val recent_tracks: List<Track> = emptyList(),
    val albums: List<AlbumSummary> = emptyList(),
    val singles: List<AlbumSummary> = emptyList(),
    val similar_artists: List<ArtistSummary> = emptyList(),
    val external_url: String? = null,
    val available_providers: List<String> = emptyList()
)

data class AlbumDetail(
    val provider: String,
    val album_id: String,
    val title: String,
    val artists: List<String> = emptyList(),
    val year: Int? = null,
    val cover_url: String? = null,
    val tracks: List<Track> = emptyList(),
    val external_url: String? = null
)

data class AccountProfile(
    val provider: String,
    val connected: Boolean,
    val username: String? = null,
    val display_name: String? = null,
    val avatar_url: String? = null,
    val subscription_label: String? = null,
    val expires_at: String? = null,
    val extra: Map<String, Any?> = emptyMap()
)

data class ProviderInfo(
    val id: String,
    val name: String,
    val status: String,
    val supports_auth: Boolean = true,
    val supports_playlists: Boolean = true,
    val supports_import: Boolean = false,
    val supports_lyrics: Boolean = false,
    val description: String = "",
    val account: AccountProfile? = null
)

data class PlaylistSummary(
    val id: String,
    val name: String,
    val description: String = "",
    val cover_url: String? = null,
    val source_provider: String = "local",
    val external_id: String? = null,
    val owner: String? = null,
    val track_count: Int = 0,
    val is_virtual: Boolean = false,
    val created_at: Long = System.currentTimeMillis() / 1000L,
    val updated_at: Long = System.currentTimeMillis() / 1000L
)

data class PlaylistDetail(
    val id: String,
    val name: String,
    val description: String = "",
    val cover_url: String? = null,
    val source_provider: String = "local",
    val external_id: String? = null,
    val owner: String? = null,
    val track_count: Int = 0,
    val is_virtual: Boolean = false,
    val tracks: List<Track> = emptyList(),
    val created_at: Long = System.currentTimeMillis() / 1000L,
    val updated_at: Long = System.currentTimeMillis() / 1000L
)

data class SearchProviderResult(
    val provider: String,
    val tracks: List<Track> = emptyList(),
    val artists: List<ArtistSummary> = emptyList(),
    val error: String? = null,
    val elapsed_ms: Long = 0,
    val offset: Int = 0,
    val has_more: Boolean = false
)

data class SearchResponse(
    val query: String,
    val tracks: List<Track>,
    val artists: List<ArtistSummary>,
    val by_provider: List<SearchProviderResult>,
    val offset: Int = 0
)

data class LyricLine(
    val time_ms: Long,
    val text: String
)

data class LyricsSourceInfo(
    val id: String,
    val label: String,
    val status: String, // synced | plain | missing | unavailable | idle
    val synced: Boolean? = null,
    val line_count: Int = 0
)

data class LyricsResult(
    val found: Boolean,
    val synced: Boolean = false,
    val source: String? = null,
    val source_id: String? = null,
    val lines: List<LyricLine> = emptyList(),
    val plain_lyrics: String? = null,
    val sources: List<LyricsSourceInfo> = emptyList(),
    val genius_url: String? = null
)

data class StreamInfo(
    val url: String,
    val headers: Map<String, String> = emptyMap(),
    val mime_type: String = "audio/mpeg",
    val is_hls: Boolean = false
)

object MathUtil {
    fun goertzelPower(samples: FloatArray, count: Int, sampleRate: Int, targetHz: Double): Double {
        if (count <= 0) return 0.0
        val k = (0.5 + count * targetHz / sampleRate).toInt().toDouble()
        val omega = 2.0 * PI * k / count
        val coeff = 2.0 * cos(omega)
        var s0 = 0.0
        var s1 = 0.0
        var s2 = 0.0
        for (i in 0 until count) {
            val w = 0.5 * (1.0 - cos(2.0 * PI * i / (count - 1).coerceAtLeast(1)))
            s0 = samples[i] * w + coeff * s1 - s2
            s2 = s1
            s1 = s0
        }
        val power = s1 * s1 + s2 * s2 - coeff * s1 * s2
        return sqrt(power.coerceAtLeast(0.0)) / count
    }

    @Suppress("unused")
    fun sinSafe(x: Double) = sin(x)
}
