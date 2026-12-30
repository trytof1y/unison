package app.unison.player

import android.util.Base64
import com.google.gson.JsonParser
import okhttp3.Request
import java.net.URLEncoder
import kotlin.math.abs
import kotlin.math.max

class LyricsEngine(
    private val db: UnisonDb,
    private val yandex: () -> YandexProvider
) {
    private val lrcRe = Regex("""\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]""")
    private val tokenRe = Regex("""[a-zа-яё0-9]+""")
    private val noiseRe = Regex(
        """\s*(?:[\(\[](official\s*(music\s*)?(video|audio|lyric|visualizer)|lyrics?\s*(video)?|текст(\s+песни)?|слова|lyrics?\s*video\s*/\s*текст\s*песни|премьера(\s+трека)?([,\s]+\d{4})?|новинка([,\s]+\d{4})?|(english|eng|rus|ru)\s*sub(title)?s?|sub(title)?s?|explicit|uncensored|clean(\s+ver\.?)?|radio\s+edit|full\s*version|hd|4k|hq|mv|prod\.?[^\)\]]*|feat\.?[^\)\]]*|ft\.?[^\)\]]*|\d{4})[\)\]]|\b(?:feat|ft)\.?\s+.*$)""",
        RegexOption.IGNORE_CASE
    )
    private val dashSplitRe = Regex("""\s+[—–-]\s+""")
    private val neteaseCreditRe = Regex(
        """^\s*(?:制作人|作词|作曲|编曲|混音|母带|录音|监制|出品|发行|统筹|策划|和声|吉他|贝斯|鼓|弦乐|版权|音乐总监|OP|SP|Lyrics?\s*by|Music\s*by|Produced?\s*by|Mixed?\s*by|Arranged?\s*by|Composed?\s*by)\s*[:：]""",
        RegexOption.IGNORE_CASE
    )
    private val sensitiveWords = setOf(
        "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x",
        "pt", "part", "remix", "rmx", "vip", "slowed", "reverb", "sped", "nightcore",
        "acoustic", "live", "instrumental", "karaoke", "demo", "edit", "rework",
        "cover", "version", "ver", "intro", "outro", "skit", "interlude"
    )

    private fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")
    private fun encPath(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    private fun cleanTitle(raw: String): String {
        val cleaned = noiseRe.replace(raw, "").trim()
        return cleaned.ifEmpty { raw.trim() }
    }

    private fun cleanArtist(raw: String): String {
        return raw.split(Regex("""[,&/]|\b(?:feat|ft)\.?\b""", RegexOption.IGNORE_CASE))
            .map { it.trim() }
            .firstOrNull { it.isNotEmpty() }
            ?: raw.trim()
    }

    private fun splitArtistTitle(title: String, artist: String, providerId: String): Pair<String, String> {
        var rawT = title.trim()
        val rawA = artist.trim()
        if ("/" in rawT && ")" in rawT.substringBefore("/")) {
            val left = rawT.substringBefore("/").trim()
            if (left.isNotEmpty()) rawT = left
        }
        if (providerId == "soundcloud" || providerId == "youtube" || rawA.isEmpty()) {
            val parts = dashSplitRe.split(rawT, limit = 2)
            if (parts.size == 2) {
                val left = parts[0].trim()
                val right = parts[1].trim()
                if (left.isNotEmpty() && right.isNotEmpty() && left.length <= 42) {
                    return cleanTitle(right) to cleanArtist(left)
                }
            }
        }
        return cleanTitle(rawT) to cleanArtist(rawA)
    }

    private fun normTokens(text: String): Set<String> =
        tokenRe.findAll(text.lowercase()).map { it.value }.toSet()

    private fun sensitiveTokens(tokens: Set<String>): Set<String> =
        tokens.filter { t -> t.all { it.isDigit() } || t in sensitiveWords }.toSet()

    /**
     * Exact port of desktop engine/app/lyrics.py _match_score:
     * Never matches sequels/versions/numbers across different tracks (e.g. "Miura" vs "Miura 2").
     */
    private fun matchScore(
        targetTitle: String,
        targetArtist: String,
        durationMs: Long,
        candTitle: String,
        candArtist: String,
        candDurationMs: Long = 0L
    ): Double? {
        val tt = normTokens(cleanTitle(targetTitle))
        val ct = normTokens(cleanTitle(candTitle))
        if (tt.isEmpty() || ct.isEmpty()) return null

        if (sensitiveTokens(tt) != sensitiveTokens(ct)) return null

        val common = tt.intersect(ct).size.toDouble()
        val tOverlap = common / tt.size
        val tPrecision = common / ct.size
        if (tOverlap < 0.8 || tPrecision < 0.75) return null

        val ta = normTokens(targetArtist)
        val ca = normTokens(candArtist)
        val aOverlap = if (ta.isNotEmpty()) ta.intersect(ca).size.toDouble() / ta.size else 0.0
        val durDiff = if (durationMs > 0 && candDurationMs > 0) abs(candDurationMs - durationMs) else 0L
        if (durDiff > 12_000L) return null
        val durClose = durationMs > 0 && candDurationMs > 0 && durDiff <= 6_000L

        if (ta.isNotEmpty() && aOverlap == 0.0 && !(tOverlap >= 1.0 && tPrecision >= 1.0 && durClose)) {
            return null
        }

        var score = tOverlap * 2.2 + tPrecision * 1.4 + aOverlap * 1.8
        if (durationMs > 0 && candDurationMs > 0) {
            score += max(0.0, 1.2 - (durDiff / 1000.0) / 10.0)
        }
        return score
    }

    private fun stripNeteaseCredits(lines: List<LyricLine>): List<LyricLine> {
        val out = mutableListOf<LyricLine>()
        var pastHeader = false
        for ((idx, line) in lines.withIndex()) {
            if (!pastHeader && idx < 12 && neteaseCreditRe.containsMatchIn(line.text)) continue
            pastHeader = true
            out.add(line)
        }
        return out.ifEmpty { lines }
    }

    companion object {
        private val lrcReStatic = Regex("""\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]""")

        fun parseLrcStatic(lrc: String): Pair<List<LyricLine>, String> {
            val lines = mutableListOf<LyricLine>()
            val plain = mutableListOf<String>()
            for (rawLine in lrc.lineSequence()) {
                val matches = lrcReStatic.findAll(rawLine).toList()
                if (matches.isEmpty()) continue
                val text = lrcReStatic.replace(rawLine, "").trim()
                if (text.isEmpty()) continue
                plain.add(text)
                for (m in matches) {
                    val min = m.groupValues[1].toLongOrNull() ?: 0L
                    val sec = m.groupValues[2].toLongOrNull() ?: 0L
                    val fracRaw = m.groupValues[3]
                    val fracMs = when (fracRaw.length) {
                        1 -> (fracRaw.toLongOrNull() ?: 0L) * 100L
                        2 -> (fracRaw.toLongOrNull() ?: 0L) * 10L
                        3 -> fracRaw.toLongOrNull() ?: 0L
                        else -> 0L
                    }
                    lines.add(LyricLine(min * 60_000L + sec * 1000L + fracMs, text))
                }
            }
            lines.sortBy { it.time_ms }
            return lines to plain.joinToString("\n")
        }
    }

    private fun parseLrc(lrc: String): Pair<List<LyricLine>, String> = parseLrcStatic(lrc)

    private fun geniusUrl(artist: String, title: String): String {
        return "https://genius.com/search?q=${enc("$artist $title".trim())}"
    }

    fun fetch(
        provider: String,
        trackId: String,
        title: String,
        artist: String,
        durationMs: Long,
        preferredSource: String? = null,
        altTitle: String? = null,
        altArtist: String? = null,
        order: List<String> = listOf("yandex", "lrclib", "netease", "kugou", "kuwo", "lyricsovh")
    ): LyricsResult {
        val gUrl = geniusUrl(artist, title)
        val uid = "$provider:$trackId"

        if (preferredSource == "genius") {
            val custom = db.getCustomLyrics(provider, trackId)
            if (!custom.isNullOrBlank()) {
                return LyricsResult(
                    found = true,
                    synced = false,
                    source = "Genius",
                    source_id = "genius",
                    plain_lyrics = custom,
                    sources = listOf(LyricsSourceInfo("genius", "Genius", "plain", false, custom.lines().size)),
                    genius_url = gUrl
                )
            }
        }

        val (searchTitle, searchArtist) = splitArtistTitle(
            title.ifBlank { altTitle.orEmpty() },
            artist.ifBlank { altArtist.orEmpty() },
            provider
        )
        // v4 cache key invalidates old unvalidated entries (e.g. "Miura" cached under "Miura 2")
        val cacheKey = "v4:$uid:${preferredSource ?: "auto"}:${searchTitle.lowercase()}:${searchArtist.lowercase()}"
        if (preferredSource.isNullOrBlank() || preferredSource != "genius") {
            val cached = db.getCachedLyrics(cacheKey)
            if (cached != null && cached.found) return cached.copy(genius_url = gUrl)
        }

        val custom = db.getCustomLyrics(provider, trackId)
        val avail = mutableListOf<LyricsSourceInfo>()
        if (!custom.isNullOrBlank()) {
            avail.add(LyricsSourceInfo("genius", "Genius", "plain", false, custom.lines().size))
        }

        val candidates = if (!preferredSource.isNullOrBlank() && preferredSource != "genius") {
            listOf(preferredSource) + order.filter { it != preferredSource }
        } else order

        var best: LyricsResult? = null
        for (src in candidates) {
            val res = runCatching {
                when (src) {
                    "yandex" -> fetchYandex(provider, trackId, searchTitle, searchArtist, durationMs)
                    "lrclib" -> fetchLrclib(searchTitle, searchArtist, durationMs)
                    "netease" -> fetchNetEase(searchTitle, searchArtist, durationMs)
                    "kugou" -> fetchKugou(searchTitle, searchArtist, durationMs)
                    "kuwo" -> fetchKuwo(searchTitle, searchArtist, durationMs)
                    "lyricsovh" -> fetchLyricsOvh(searchTitle, searchArtist)
                    else -> null
                }
            }.getOrNull()

            if (res != null && res.found) {
                avail.add(
                    LyricsSourceInfo(
                        id = src,
                        label = res.source ?: src,
                        status = if (res.synced) "synced" else "plain",
                        synced = res.synced,
                        line_count = if (res.synced) res.lines.size else (res.plain_lyrics?.lines()?.size ?: 0)
                    )
                )
                if (best == null || (preferredSource == src) || (!best.synced && res.synced)) {
                    best = res
                }
                if (preferredSource == src || (preferredSource.isNullOrBlank() && res.synced)) {
                    break
                }
            }
        }

        val finalRes = if (best != null) {
            best.copy(sources = avail, genius_url = gUrl)
        } else if (!custom.isNullOrBlank()) {
            LyricsResult(
                found = true,
                synced = false,
                source = "Genius",
                source_id = "genius",
                plain_lyrics = custom,
                sources = avail,
                genius_url = gUrl
            )
        } else {
            LyricsResult(found = false, sources = avail, genius_url = gUrl)
        }
        if (finalRes.found && finalRes.source_id != "genius") {
            db.putCachedLyrics(cacheKey, finalRes)
        }
        return finalRes
    }

    private fun fetchYandex(provider: String, trackId: String, title: String, artist: String, durationMs: Long): LyricsResult? {
        val yp = yandex()
        val tid = if (provider == "yandex") {
            trackId
        } else {
            val hits = yp.search("$artist $title", 6)
            var bestId: String? = null
            var bestScore = -1.0
            for (h in hits) {
                val sc = matchScore(title, artist, durationMs, h.title, h.artists.joinToString(", "), h.duration_ms)
                if (sc != null && sc > bestScore) {
                    bestScore = sc
                    bestId = h.track_id
                }
            }
            bestId ?: return null
        }
        return yp.getLyrics(tid)
    }

    private fun fetchLrclib(title: String, artist: String, durationMs: Long): LyricsResult? {
        val durSec = (durationMs / 1000L).coerceAtLeast(0L)
        val url = "https://lrclib.net/api/get?track_name=${enc(title)}&artist_name=${enc(artist)}" +
            if (durSec > 0) "&duration=$durSec" else ""
        val req = Request.Builder().url(url).header("User-Agent", "Unison-Android/0.2.3").build()
        val directBody = ProxySupport.clientFor("lrclib").newCall(req).execute().use { r ->
            if (!r.isSuccessful) return@use null
            r.body?.string()
        }
        var chosenObj = directBody?.let {
            runCatching { JsonParser.parseString(it).asJsonObject }.getOrNull()
        }?.takeIf { obj ->
            val ct = obj.get("trackName")?.takeIf { !it.isJsonNull }?.asString ?: ""
            val ca = obj.get("artistName")?.takeIf { !it.isJsonNull }?.asString ?: ""
            val cd = ((obj.get("duration")?.takeIf { !it.isJsonNull }?.asDouble ?: 0.0) * 1000.0).toLong()
            matchScore(title, artist, durationMs, ct, ca, cd) != null
        }

        if (chosenObj == null) {
            val sUrl = "https://lrclib.net/api/search?q=${enc("$artist $title")}"
            val sReq = Request.Builder().url(sUrl).header("User-Agent", "Unison-Android/0.2.3").build()
            val arr = ProxySupport.clientFor("lrclib").newCall(sReq).execute().use { r ->
                if (!r.isSuccessful) return null
                runCatching { JsonParser.parseString(r.body?.string() ?: "[]").asJsonArray }.getOrNull()
            } ?: return null

            var bestScore = -1.0
            for (el in arr) {
                if (!el.isJsonObject) continue
                val o = el.asJsonObject
                val ct = o.get("trackName")?.takeIf { !it.isJsonNull }?.asString ?: ""
                val ca = o.get("artistName")?.takeIf { !it.isJsonNull }?.asString ?: ""
                val cd = ((o.get("duration")?.takeIf { !it.isJsonNull }?.asDouble ?: 0.0) * 1000.0).toLong()
                val hasSynced = !o.get("syncedLyrics")?.takeIf { !it.isJsonNull }?.asString.isNullOrBlank()
                val hasPlain = !o.get("plainLyrics")?.takeIf { !it.isJsonNull }?.asString.isNullOrBlank()
                if (!hasSynced && !hasPlain) continue
                val sc = matchScore(title, artist, durationMs, ct, ca, cd) ?: continue
                val weighted = sc + if (hasSynced) 0.35 else 0.0
                if (weighted > bestScore) {
                    bestScore = weighted
                    chosenObj = o
                }
            }
        }

        val obj = chosenObj ?: return null
        val synced = obj.get("syncedLyrics")?.takeIf { !it.isJsonNull }?.asString?.takeIf { it.isNotBlank() }
        val plain = obj.get("plainLyrics")?.takeIf { !it.isJsonNull }?.asString?.takeIf { it.isNotBlank() }
        if (synced != null) {
            val (lines, p) = parseLrc(synced)
            if (lines.isNotEmpty()) {
                return LyricsResult(true, true, "LRCLIB", "lrclib", lines, p)
            }
        }
        if (plain != null) {
            return LyricsResult(true, false, "LRCLIB", "lrclib", emptyList(), plain)
        }
        return null
    }

    private fun fetchNetEase(title: String, artist: String, durationMs: Long): LyricsResult? {
        val url = "https://music.163.com/api/search/get/web?s=${enc("$artist $title")}&type=1&limit=6"
        val req = Request.Builder().url(url)
            .header("User-Agent", "Mozilla/5.0")
            .header("Referer", "https://music.163.com/")
            .build()
        val client = ProxySupport.clientFor("netease")
        val songId = client.newCall(req).execute().use { r ->
            if (!r.isSuccessful) return null
            val root = JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject
            val songs = root.getAsJsonObject("result")?.getAsJsonArray("songs") ?: return null
            var bestId: String? = null
            var bestScore = -1.0
            for (el in songs) {
                val o = el.asJsonObject
                val ct = o.get("name")?.takeIf { !it.isJsonNull }?.asString ?: ""
                val ca = o.getAsJsonArray("artists")?.joinToString(", ") {
                    it.asJsonObject.get("name")?.asString ?: ""
                } ?: ""
                val cd = o.get("duration")?.takeIf { !it.isJsonNull }?.asLong ?: 0L
                val sc = matchScore(title, artist, durationMs, ct, ca, cd) ?: continue
                if (sc > bestScore) {
                    bestScore = sc
                    bestId = o.get("id")?.asString
                }
            }
            bestId
        } ?: return null

        val lReq = Request.Builder()
            .url("https://music.163.com/api/song/lyric?id=$songId&lv=1&tv=-1")
            .header("User-Agent", "Mozilla/5.0")
            .build()
        val lrcText = client.newCall(lReq).execute().use { r ->
            if (!r.isSuccessful) return null
            val root = JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject
            root.getAsJsonObject("lrc")?.get("lyric")?.asString
        } ?: return null
        val (rawLines, plain) = parseLrc(lrcText)
        val lines = stripNeteaseCredits(rawLines)
        return when {
            lines.isNotEmpty() -> LyricsResult(true, true, "NetEase", "netease", lines, lines.joinToString("\n") { it.text })
            plain.isNotBlank() -> LyricsResult(true, false, "NetEase", "netease", emptyList(), plain)
            else -> null
        }
    }

    private fun fetchKugou(title: String, artist: String, durationMs: Long): LyricsResult? {
        val client = ProxySupport.clientFor("kugou")
        val sUrl = "https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${enc("$artist - $title")}&duration=${durationMs.coerceAtLeast(0L)}"
        val sReq = Request.Builder().url(sUrl).header("User-Agent", "Mozilla/5.0").build()
        val pair = client.newCall(sReq).execute().use { r ->
            if (!r.isSuccessful) return null
            val root = JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject
            val cands = root.getAsJsonArray("candidates") ?: return null
            var bestPair: Pair<String?, String?>? = null
            var bestScore = -1.0
            for (el in cands) {
                val cand = el.asJsonObject
                val ct = cand.get("song")?.takeIf { !it.isJsonNull }?.asString ?: ""
                val ca = cand.get("singer")?.takeIf { !it.isJsonNull }?.asString ?: ""
                val cd = cand.get("duration")?.takeIf { !it.isJsonNull }?.asLong ?: 0L
                val sc = matchScore(title, artist, durationMs, ct, ca, cd) ?: continue
                if (sc > bestScore) {
                    bestScore = sc
                    bestPair = cand.get("id")?.asString to cand.get("accesskey")?.asString
                }
            }
            bestPair
        } ?: return null
        val id = pair.first ?: return null
        val key = pair.second ?: return null
        val dUrl = "https://krcs.kugou.com/download?ver=1&client=pc&id=$id&accesskey=$key&fmt=lrc&charset=utf8"
        val b64 = client.newCall(Request.Builder().url(dUrl).build()).execute().use { r ->
            if (!r.isSuccessful) return null
            JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject.get("content")?.asString
        } ?: return null
        val text = String(Base64.decode(b64, Base64.DEFAULT), Charsets.UTF_8)
        val (lines, plain) = parseLrc(text)
        return when {
            lines.isNotEmpty() -> LyricsResult(true, true, "Kugou", "kugou", lines, plain)
            plain.isNotBlank() -> LyricsResult(true, false, "Kugou", "kugou", emptyList(), plain)
            else -> null
        }
    }

    private fun fetchKuwo(title: String, artist: String, durationMs: Long): LyricsResult? {
        val client = ProxySupport.clientFor("kuwo")
        val sUrl = "https://search.kuwo.cn/r.s?all=${enc("$artist $title")}&ft=music&rformat=json&encoding=utf8&rn=6&pn=0"
        val rid = client.newCall(Request.Builder().url(sUrl).header("User-Agent", "Mozilla/5.0").build()).execute().use { r ->
            if (!r.isSuccessful) return null
            val raw = r.body?.string()?.replace("'", "\"") ?: return null
            val root = JsonParser.parseString(raw).asJsonObject
            val absList = root.getAsJsonArray("abslist") ?: return null
            var bestRid: String? = null
            var bestScore = -1.0
            for (el in absList) {
                val o = el.asJsonObject
                val ct = o.get("SONGNAME")?.takeIf { !it.isJsonNull }?.asString ?: ""
                val ca = o.get("ARTIST")?.takeIf { !it.isJsonNull }?.asString ?: ""
                val cd = (o.get("DURATION")?.takeIf { !it.isJsonNull }?.asString?.toLongOrNull() ?: 0L) * 1000L
                val sc = matchScore(title, artist, durationMs, ct, ca, cd) ?: continue
                if (sc > bestScore) {
                    bestScore = sc
                    bestRid = o.get("MUSICRID")?.asString?.removePrefix("MUSIC_")
                }
            }
            bestRid
        } ?: return null
        val lUrl = "https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=$rid"
        val arr = client.newCall(Request.Builder().url(lUrl).header("User-Agent", "Mozilla/5.0").build()).execute().use { r ->
            if (!r.isSuccessful) return null
            val root = JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject
            root.getAsJsonObject("data")?.getAsJsonArray("lrclist")
        } ?: return null
        val lines = mutableListOf<LyricLine>()
        val plain = mutableListOf<String>()
        for (el in arr) {
            val o = el.asJsonObject
            val sec = o.get("time")?.asString?.toDoubleOrNull() ?: continue
            val txt = o.get("lineLyric")?.asString?.trim() ?: continue
            if (txt.isEmpty()) continue
            lines.add(LyricLine((sec * 1000.0).toLong(), txt))
            plain.add(txt)
        }
        return if (lines.isNotEmpty()) LyricsResult(true, true, "Kuwo", "kuwo", lines, plain.joinToString("\n")) else null
    }

    private fun fetchLyricsOvh(title: String, artist: String): LyricsResult? {
        val url = "https://api.lyrics.ovh/v1/${encPath(artist)}/${encPath(title)}"
        val req = Request.Builder().url(url).header("User-Agent", "Unison-Android/0.2.3").build()
        val text = ProxySupport.clientFor("lyricsovh").newCall(req).execute().use { r ->
            if (!r.isSuccessful) return null
            JsonParser.parseString(r.body?.string() ?: "{}").asJsonObject.get("lyrics")?.asString
        } ?: return null
        return if (text.isNotBlank()) LyricsResult(true, false, "Lyrics.ovh", "lyricsovh", emptyList(), text.trim()) else null
    }
}
