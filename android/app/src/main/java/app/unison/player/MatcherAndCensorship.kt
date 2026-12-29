package app.unison.player

import kotlin.math.abs
import kotlin.math.max

object MatcherAndCensorship {
    private val CLEAN_RE = Regex(
        """(\bclean(\s+version|\s+edit|\s+ver)?\b|\bcensored\b|\bedited(\s+version)?\b|\bradio\s+(edit|version|mix)\b|\bбез\s+мата\b|\bцензур\w*\b|\bclean\s+ver\.?\b)""",
        RegexOption.IGNORE_CASE
    )
    private val CLEAN_STRIP_RE = Regex(
        """\s*[\(\[](clean(\s+version|\s+edit|\s+ver)?|censored|edited(\s+version)?|radio\s+(edit|version|mix)|без\s+мата|цензур\w*)[\)\]]""",
        RegexOption.IGNORE_CASE
    )
    private val EXPLICIT_RE = Regex(
        """\b(explicit|uncensored|dirty|raw|original\s+version|без\s+цензуры|original\s+mix)\b""",
        RegexOption.IGNORE_CASE
    )
    private val BAD_MODS = listOf(
        "slowed", "reverb", "speed up", "sped up", "nightcore", "8d", "remix", "cover",
        "karaoke", "instrumental", "live", "acoustic", "demo", "snippet", "teaser",
        "mashup", "parody", "минус", "кавер", "концерт", "акустика", "демо", "сниппет", "тизер", "пародия"
    )
    private val NOISE_RE = Regex(
        """\s*[\(\[](official\s*(music\s*)?(video|audio|lyric|visualizer)|lyrics?\s*(video)?|текст(\s+песни)?|слова|hd|4k|hq|mv|explicit|uncensored|clean(\s+ver\.?)?|radio\s+edit)[\)\]]""",
        RegexOption.IGNORE_CASE
    )

    fun normalize(s: String): String {
        val noNoise = NOISE_RE.replace(CLEAN_STRIP_RE.replace(s, " "), " ")
        return noNoise.lowercase().replace(Regex("""[^\p{L}\p{N}\s]+"""), " ").replace(Regex("""\s+"""), " ").trim()
    }

    fun detectCensorship(track: Track): Pair<Boolean, String?> {
        if (!track.available) return true to I18n.tr("Недоступен / ограничен", "Unavailable / restricted")
        val isCensored = track.extra["is_censored"] == true
        if (isCensored) return true to I18n.tr("Отмечен как цензурированный", "Marked as censored")
        val version = track.extra["version"]?.toString().orEmpty()
        val m = CLEAN_RE.find("${track.title} $version")
        if (m != null) {
            val tag = m.value.trim()
            return true to I18n.tr("Версия «$tag»", "Version \"$tag\"")
        }
        return false to null
    }

    private fun tokenJaccard(a: String, b: String): Double {
        val sa = normalize(a).split(" ").filter { it.isNotBlank() }.toSet()
        val sb = normalize(b).split(" ").filter { it.isNotBlank() }.toSet()
        if (sa.isEmpty() || sb.isEmpty()) return 0.0
        val inter = sa.intersect(sb).size.toDouble()
        val union = sa.union(sb).size.toDouble()
        return inter / union
    }

    fun scoreMatch(source: Track, cand: Track): Double {
        val st = normalize(source.title)
        val ct = normalize(cand.title)
        val titleSim = when {
            st.isNotEmpty() && st == ct -> 1.0
            st.isNotEmpty() && (ct.contains(st) || st.contains(ct)) -> 0.85
            else -> tokenJaccard(source.title, cand.title)
        }
        val sa = source.artists.joinToString(" ")
        val ca = cand.artists.joinToString(" ")
        val artistSim = tokenJaccard(sa, ca).coerceAtLeast(
            if (normalize(ca).contains(normalize(source.artists.firstOrNull().orEmpty())) && source.artists.isNotEmpty()) 0.8 else 0.0
        )
        var score = (titleSim * 0.60 + artistSim * 0.30) * 100.0
        if (source.duration_ms > 0 && cand.duration_ms > 0) {
            val diffSec = abs(source.duration_ms - cand.duration_ms) / 1000.0
            score += when {
                diffSec <= 2.5 -> 10.0
                diffSec <= 6.0 -> 6.0
                diffSec <= 12.0 -> 0.0
                diffSec <= 25.0 -> -15.0
                else -> -35.0
            }
        }
        val lowCand = cand.title.lowercase()
        val lowSrc = source.title.lowercase()
        for (mod in BAD_MODS) {
            if (mod in lowCand && mod !in lowSrc) {
                score -= 22.0
                break
            }
        }
        return score.coerceIn(0.0, 100.0)
    }

    fun isCleanCandidate(track: Track): Boolean {
        if (!track.available) return false
        val version = track.extra["version"]?.toString().orEmpty()
        return CLEAN_RE.find("${track.title} $version") == null && track.extra["is_censored"] != true
    }

    fun markReplacement(orig: Track, repl: Track, reason: String, score: Double): Track {
        val extra = repl.extra.toMutableMap()
        extra["replaced_from_censored"] = true
        extra["original_censored"] = mapOf(
            "provider" to orig.provider,
            "track_id" to orig.track_id,
            "title" to orig.title,
            "artists" to orig.artists,
            "album" to orig.album,
            "album_id" to orig.album_id,
            "duration_ms" to orig.duration_ms,
            "artwork_url" to orig.artwork_url,
            "explicit" to orig.explicit,
            "available" to orig.available,
            "is_preview" to orig.is_preview,
            "external_url" to orig.external_url,
            "extra" to orig.extra,
        )
        extra["replacement_reason"] = reason
        extra["replacement_score"] = score
        return repl.copy(extra = extra)
    }

    fun searchQueryFor(track: Track): String {
        val cleanTitle = CLEAN_STRIP_RE.replace(track.title, "").trim()
        val artist = track.artists.firstOrNull().orEmpty().trim()
        return listOf(artist, cleanTitle).filter { it.isNotBlank() }.joinToString(" ")
    }

    fun findUncensored(
        source: Track,
        priorityOrder: List<String>,
        searchFn: (provider: String, query: String) -> List<Track>,
        minScore: Double = 55.0
    ): Triple<Track, Double, String>? {
        val q = searchQueryFor(source)
        var best: Track? = null
        var bestScore = 0.0
        var bestReason = ""

        for (pid in priorityOrder) {
            val results = runCatching { searchFn(pid, q) }.getOrDefault(emptyList())
            for (cand in results) {
                if (cand.uid == source.uid) continue
                if (!isCleanCandidate(cand)) continue
                var score = scoreMatch(source, cand)
                if (cand.explicit || EXPLICIT_RE.containsMatchIn(cand.title)) score += 6.0
                if (pid == "soundcloud") score += 2.0
                if (score > bestScore && score >= minScore) {
                    bestScore = score
                    best = cand
                    val disp = max(0, minOf(100, Math.round(score).toInt()))
                    val durNote = if (source.duration_ms > 0 && cand.duration_ms > 0) {
                        val d = Math.round(abs(source.duration_ms - cand.duration_ms) / 1000.0).toInt()
                        I18n.tr(", Δ${d}с", ", Δ${d}s")
                    } else ""
                    val pName = providerDisplayName(pid)
                    bestReason = if (cand.explicit) {
                        I18n.tr("Explicit-версия в $pName ($disp%$durNote)", "Explicit version on $pName ($disp%$durNote)")
                    } else {
                        I18n.tr("Версия без цензуры в $pName ($disp%$durNote)", "Uncensored version on $pName ($disp%$durNote)")
                    }
                }
            }
            if (best != null && bestScore >= 90.0) break
        }
        return best?.let { Triple(it, bestScore, bestReason) }
    }

    fun providerDisplayName(pid: String): String = when (pid) {
        "yandex" -> I18n.tr("Яндекс Музыка", "Yandex Music")
        "vk" -> I18n.tr("VK Музыка", "VK Music")
        "spotify" -> "Spotify"
        "youtube" -> "YouTube"
        "soundcloud" -> "SoundCloud"
        else -> pid
    }
}
