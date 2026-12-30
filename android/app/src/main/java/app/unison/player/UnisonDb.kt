package app.unison.player

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import java.util.UUID

class UnisonDb(context: Context) : SQLiteOpenHelper(context, "unison.db", null, 1) {
    private val gson = Gson()

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)")
        db.execSQL(
            """CREATE TABLE IF NOT EXISTS accounts (
                provider TEXT PRIMARY KEY,
                token_enc TEXT NOT NULL,
                profile_json TEXT,
                updated_at INTEGER NOT NULL
            )"""
        )
        db.execSQL(
            """CREATE TABLE IF NOT EXISTS playlists (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                cover_url TEXT,
                source_provider TEXT NOT NULL DEFAULT 'local',
                external_id TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )"""
        )
        db.execSQL(
            """CREATE TABLE IF NOT EXISTS playlist_tracks (
                playlist_id TEXT NOT NULL,
                position INTEGER NOT NULL,
                uid TEXT NOT NULL,
                track_json TEXT NOT NULL,
                PRIMARY KEY (playlist_id, position)
            )"""
        )
        db.execSQL(
            """CREATE TABLE IF NOT EXISTS liked (
                uid TEXT PRIMARY KEY,
                track_json TEXT NOT NULL,
                liked_at INTEGER NOT NULL
            )"""
        )
        db.execSQL(
            """CREATE TABLE IF NOT EXISTS history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                uid TEXT NOT NULL,
                provider TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                duration_ms INTEGER NOT NULL,
                track_json TEXT NOT NULL,
                played_at INTEGER NOT NULL
            )"""
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_history_played_at ON history(played_at)")
        db.execSQL(
            """CREATE TABLE IF NOT EXISTS lyrics_cache (
                cache_key TEXT PRIMARY KEY,
                result_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )"""
        )
        db.execSQL(
            """CREATE TABLE IF NOT EXISTS custom_lyrics (
                uid TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )"""
        )
        db.execSQL(
            """CREATE TABLE IF NOT EXISTS blacklist_rules (
                uid TEXT PRIMARY KEY,
                action TEXT NOT NULL,
                original_json TEXT NOT NULL,
                replacement_json TEXT,
                note TEXT,
                updated_at INTEGER NOT NULL
            )"""
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}

    // ---- KV helpers ----
    private fun getKv(key: String): String? {
        readableDatabase.rawQuery("SELECT v FROM kv WHERE k = ?", arrayOf(key)).use { c ->
            return if (c.moveToFirst()) c.getString(0) else null
        }
    }

    private fun setKv(key: String, value: String) {
        val cv = ContentValues().apply {
            put("k", key)
            put("v", value)
        }
        writableDatabase.insertWithOnConflict("kv", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    // ---- Settings ----
    fun defaultSettings(): MutableMap<String, Any?> = linkedMapOf(
        "eq_enabled" to true,
        "eq_gains" to listOf(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0),
        "eq_preset" to "Flat",
        "preamp_db" to 0.0,
        "balance" to 0.0,
        "volume" to 0.85,
        "audio_quality" to "high",
        "auto_match_fallback" to true,
        "prefer_explicit" to true,
        "auto_replace_censored" to false,
        "uncensored_sources" to listOf("soundcloud", "youtube", "vk", "yandex"),
        "lyrics_priority" to listOf("yandex", "lrclib", "netease", "kugou", "kuwo", "lyricsovh"),
        "lyrics_auto_follow" to true,
        "proxy_enabled" to false,
        "proxy_url" to "",
        "proxy_scope" to "soundcloud",
        "theme" to "dark",
        "language" to "ru",
        "app_icon_variant" to "dark",
        "ui_scale_mul" to 1.0,
        "bh_enabled" to true,
        "bh_quality" to "low", // Battery-friendly default on Android phones
        "bh_audio_reactive" to true,
        "bh_kick_intensity" to 1.0,
        "bh_bass_tremor" to 1.0,
        "lyrics_font_scale" to 1.0,
        "crossfade_sec" to 0,
        "normalize_volume" to false,
        "close_to_tray" to true,
        "window_remember_bounds" to true,
        "window_start_maximized" to false,
        "discord_rpc_enabled" to false,
        "global_hotkeys_enabled" to false,
        "auto_update" to true,
        "last_seen_version" to "",
    )

    @Suppress("UNCHECKED_CAST")
    fun getSettings(): MutableMap<String, Any?> {
        val base = defaultSettings()
        val raw = getKv("settings") ?: return base
        return try {
            val type = object : TypeToken<Map<String, Any?>>() {}.type
            val stored: Map<String, Any?> = gson.fromJson(raw, type) ?: emptyMap()
            base.putAll(stored)
            // Migrate legacy Android settings keys seamlessly
            if (!stored.containsKey("lyrics_priority") && stored["lyrics_sources"] is List<*>) {
                base["lyrics_priority"] = stored["lyrics_sources"]
            }
            if (!stored.containsKey("auto_replace_censored") && stored.containsKey("blacklist_mode")) {
                base["auto_replace_censored"] = stored["blacklist_mode"] == true
            }
            if (!stored.containsKey("auto_update") && stored.containsKey("auto_update_enabled")) {
                base["auto_update"] = stored["auto_update_enabled"] == true
            }
            if (base["proxy_scope"] == "soundcloud_only") {
                base["proxy_scope"] = "soundcloud"
            }
            base
        } catch (_: Throwable) {
            base
        }
    }

    fun saveSettings(incoming: Map<String, Any?>): MutableMap<String, Any?> {
        val merged = defaultSettings()
        merged.putAll(getSettings())
        merged.putAll(incoming)
        if (merged["proxy_scope"] == "soundcloud_only") {
            merged["proxy_scope"] = "soundcloud"
        }
        setKv("settings", gson.toJson(merged))
        return merged
    }

    // ---- UI State ----
    fun getUiState(): Map<String, Any?> {
        val raw = getKv("ui_state")
        if (raw != null) {
            return try {
                val type = object : TypeToken<Map<String, Any?>>() {}.type
                val parsed: MutableMap<String, Any?> = (gson.fromJson<Map<String, Any?>>(raw, type) ?: emptyMap()).toMutableMap()
                if (!parsed.containsKey("repeat") && parsed.containsKey("repeat_mode")) {
                    parsed["repeat"] = parsed["repeat_mode"]?.toString()?.let { it != "off" && it.isNotBlank() } == true
                }
                parsed
            } catch (_: Throwable) {
                emptyMap()
            }
        }
        return mapOf(
            "queue" to emptyList<Any>(),
            "current_index" to -1,
            "current_time_ms" to 0,
            "shuffle" to false,
            "repeat" to false,
            "theme" to "dark",
        )
    }

    fun saveUiState(state: Map<String, Any?>): Map<String, Any?> {
        setKv("ui_state", gson.toJson(state))
        return state
    }

    fun saveUiPosition(index: Int, timeMs: Long) {
        val cur = getUiState().toMutableMap()
        cur["current_index"] = index
        cur["current_time_ms"] = timeMs
        saveUiState(cur)
    }

    // ---- Accounts (Keystore AES-GCM encrypted tokens) ----
    fun saveAccount(provider: String, token: String, profile: AccountProfile) {
        val cv = ContentValues().apply {
            put("provider", provider)
            put("token_enc", KeystoreCrypto.encrypt(token))
            put("profile_json", gson.toJson(profile))
            put("updated_at", System.currentTimeMillis() / 1000L)
        }
        writableDatabase.insertWithOnConflict("accounts", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getAccountToken(provider: String): String? {
        readableDatabase.rawQuery("SELECT token_enc FROM accounts WHERE provider = ?", arrayOf(provider)).use { c ->
            return if (c.moveToFirst()) KeystoreCrypto.decrypt(c.getString(0)) else null
        }
    }

    fun getAccountProfile(provider: String): AccountProfile? {
        readableDatabase.rawQuery("SELECT profile_json FROM accounts WHERE provider = ?", arrayOf(provider)).use { c ->
            if (!c.moveToFirst()) return null
            val raw = c.getString(0) ?: return null
            return runCatching { gson.fromJson(raw, AccountProfile::class.java) }.getOrNull()
        }
    }

    fun deleteAccount(provider: String) {
        writableDatabase.delete("accounts", "provider = ?", arrayOf(provider))
    }

    // ---- Playlists ----
    fun listPlaylists(): List<PlaylistSummary> {
        val out = mutableListOf<PlaylistSummary>()
        val sql = """
            SELECT p.id, p.name, p.description, p.cover_url, p.source_provider, p.external_id,
                   p.created_at, p.updated_at,
                   (SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id = p.id) AS cnt
            FROM playlists p
            ORDER BY p.updated_at DESC
        """.trimIndent()
        readableDatabase.rawQuery(sql, null).use { c ->
            while (c.moveToNext()) {
                out.add(
                    PlaylistSummary(
                        id = c.getString(0),
                        name = c.getString(1),
                        description = c.getString(2) ?: "",
                        cover_url = c.getString(3),
                        source_provider = c.getString(4) ?: "local",
                        external_id = c.getString(5),
                        created_at = c.getLong(6),
                        updated_at = c.getLong(7),
                        track_count = c.getInt(8),
                    )
                )
            }
        }
        return out
    }

    fun createPlaylist(
        name: String,
        description: String = "",
        coverUrl: String? = null,
        sourceProvider: String = "local",
        externalId: String? = null
    ): PlaylistDetail {
        val id = UUID.randomUUID().toString()
        val now = System.currentTimeMillis() / 1000L
        val cv = ContentValues().apply {
            put("id", id)
            put("name", name.trim().ifEmpty { I18n.tr("Без названия", "Untitled") })
            put("description", description)
            put("cover_url", coverUrl)
            put("source_provider", sourceProvider)
            put("external_id", externalId)
            put("created_at", now)
            put("updated_at", now)
        }
        writableDatabase.insert("playlists", null, cv)
        return PlaylistDetail(
            id = id,
            name = cv.getAsString("name"),
            description = description,
            cover_url = coverUrl,
            source_provider = sourceProvider,
            external_id = externalId,
            track_count = 0,
            tracks = emptyList(),
            created_at = now,
            updated_at = now,
        )
    }

    fun getPlaylist(id: String): PlaylistDetail? {
        var summary: PlaylistSummary? = null
        readableDatabase.rawQuery(
            "SELECT id, name, description, cover_url, source_provider, external_id, created_at, updated_at FROM playlists WHERE id = ?",
            arrayOf(id)
        ).use { c ->
            if (c.moveToFirst()) {
                summary = PlaylistSummary(
                    id = c.getString(0),
                    name = c.getString(1),
                    description = c.getString(2) ?: "",
                    cover_url = c.getString(3),
                    source_provider = c.getString(4) ?: "local",
                    external_id = c.getString(5),
                    created_at = c.getLong(6),
                    updated_at = c.getLong(7),
                )
            }
        }
        val s = summary ?: return null
        val tracks = mutableListOf<Track>()
        readableDatabase.rawQuery(
            "SELECT track_json FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC",
            arrayOf(id)
        ).use { c ->
            while (c.moveToNext()) {
                runCatching { gson.fromJson(c.getString(0), Track::class.java) }.getOrNull()?.let { tracks.add(it) }
            }
        }
        return PlaylistDetail(
            id = s.id,
            name = s.name,
            description = s.description,
            cover_url = s.cover_url ?: tracks.firstOrNull { !it.artwork_url.isNullOrBlank() }?.artwork_url,
            source_provider = s.source_provider,
            external_id = s.external_id,
            track_count = tracks.size,
            tracks = tracks,
            created_at = s.created_at,
            updated_at = s.updated_at,
        )
    }

    fun renamePlaylist(id: String, name: String, description: String? = null): PlaylistDetail? {
        val now = System.currentTimeMillis() / 1000L
        val cv = ContentValues().apply {
            put("name", name.trim())
            if (description != null) put("description", description)
            put("updated_at", now)
        }
        val rows = writableDatabase.update("playlists", cv, "id = ?", arrayOf(id))
        return if (rows > 0) getPlaylist(id) else null
    }

    fun deletePlaylist(id: String): Boolean {
        val db = writableDatabase
        db.delete("playlist_tracks", "playlist_id = ?", arrayOf(id))
        return db.delete("playlists", "id = ?", arrayOf(id)) > 0
    }

    fun addTrackToPlaylist(id: String, track: Track): PlaylistDetail? {
        val existing = getPlaylist(id) ?: return null
        val nextPos = existing.tracks.size
        val cv = ContentValues().apply {
            put("playlist_id", id)
            put("position", nextPos)
            put("uid", track.uid)
            put("track_json", gson.toJson(track))
        }
        writableDatabase.insert("playlist_tracks", null, cv)
        touchPlaylist(id)
        return getPlaylist(id)
    }

    fun removeTrackFromPlaylist(id: String, provider: String, trackId: String): PlaylistDetail? {
        val cur = getPlaylist(id) ?: return null
        val uid = "$provider:$trackId"
        val idx = cur.tracks.indexOfFirst { it.uid == uid }
        if (idx >= 0) {
            val updated = cur.tracks.toMutableList().apply { removeAt(idx) }
            replacePlaylistTracks(id, updated)
        }
        return getPlaylist(id)
    }

    fun replacePlaylistTracks(id: String, tracks: List<Track>): PlaylistDetail? {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("playlist_tracks", "playlist_id = ?", arrayOf(id))
            tracks.forEachIndexed { idx, t ->
                val cv = ContentValues().apply {
                    put("playlist_id", id)
                    put("position", idx)
                    put("uid", t.uid)
                    put("track_json", gson.toJson(t))
                }
                db.insert("playlist_tracks", null, cv)
            }
            touchPlaylist(id)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return getPlaylist(id)
    }

    private fun touchPlaylist(id: String) {
        val cv = ContentValues().apply { put("updated_at", System.currentTimeMillis() / 1000L) }
        writableDatabase.update("playlists", cv, "id = ?", arrayOf(id))
    }

    // ---- Liked ----
    fun getLiked(): List<Track> {
        val out = mutableListOf<Track>()
        readableDatabase.rawQuery("SELECT track_json FROM liked ORDER BY liked_at DESC", null).use { c ->
            while (c.moveToNext()) {
                runCatching { gson.fromJson(c.getString(0), Track::class.java) }.getOrNull()?.let { out.add(it) }
            }
        }
        return out
    }

    fun toggleLiked(track: Track): Boolean {
        val exists = readableDatabase.rawQuery("SELECT 1 FROM liked WHERE uid = ?", arrayOf(track.uid)).use { it.moveToFirst() }
        if (exists) {
            writableDatabase.delete("liked", "uid = ?", arrayOf(track.uid))
            return false
        }
        val cv = ContentValues().apply {
            put("uid", track.uid)
            put("track_json", gson.toJson(track))
            put("liked_at", System.currentTimeMillis() / 1000L)
        }
        writableDatabase.insertWithOnConflict("liked", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        return true
    }

    // ---- History & Stats ----
    fun recordHistory(track: Track) {
        val cv = ContentValues().apply {
            put("uid", track.uid)
            put("provider", track.provider)
            put("title", track.title)
            put("artist", track.artists.joinToString(", "))
            put("duration_ms", track.duration_ms.coerceAtLeast(0L))
            put("track_json", gson.toJson(track))
            put("played_at", System.currentTimeMillis() / 1000L)
        }
        writableDatabase.insert("history", null, cv)
    }

    fun getHistory(limit: Int = 80): List<Track> {
        val out = mutableListOf<Track>()
        readableDatabase.rawQuery(
            "SELECT track_json FROM history ORDER BY played_at DESC LIMIT ?",
            arrayOf(limit.toString())
        ).use { c ->
            while (c.moveToNext()) {
                runCatching { gson.fromJson(c.getString(0), Track::class.java) }.getOrNull()?.let { out.add(it) }
            }
        }
        return out
    }

    fun getStats(period: String): Map<String, Any?> {
        val now = System.currentTimeMillis() / 1000L
        val daysCount = when (period) {
            "7d" -> 7
            "30d" -> 14
            else -> 14
        }
        val since = when (period) {
            "7d" -> now - 7L * 86400L
            "30d" -> now - 30L * 86400L
            else -> 0L
        }
        var totalPlays = 0
        var totalMs = 0L
        val byTrack = mutableMapOf<String, Pair<Track, Int>>()
        val byArtist = mutableMapOf<String, Triple<Int, Long, String?>>()
        val byProvider = mutableMapOf<String, Int>()
        val byHour = IntArray(24)
        val byDayCounts = mutableMapOf<String, Int>()
        val dateFmt = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)
        val labelFmt = java.text.SimpleDateFormat("dd.MM", java.util.Locale.US)
        val cal = java.util.Calendar.getInstance()

        readableDatabase.rawQuery(
            "SELECT track_json, provider, artist, duration_ms, played_at FROM history WHERE played_at >= ?",
            arrayOf(since.toString())
        ).use { c ->
            while (c.moveToNext()) {
                val track = runCatching { gson.fromJson(c.getString(0), Track::class.java) }.getOrNull() ?: continue
                val prov = c.getString(1) ?: track.provider
                val dur = c.getLong(3).coerceAtLeast(0L)
                val ts = c.getLong(4)
                totalPlays++
                totalMs += dur
                val prev = byTrack[track.uid]
                byTrack[track.uid] = track to ((prev?.second ?: 0) + 1)
                val mainArtist = track.artists.firstOrNull()?.takeIf { it.isNotBlank() } ?: "Unknown"
                val pa = byArtist[mainArtist]
                val artUrl = pa?.third ?: track.artwork_url
                byArtist[mainArtist] = Triple((pa?.first ?: 0) + 1, (pa?.second ?: 0L) + dur, artUrl)
                byProvider[prov] = (byProvider[prov] ?: 0) + 1
                cal.timeInMillis = ts * 1000L
                byHour[cal.get(java.util.Calendar.HOUR_OF_DAY)]++
                val dayKey = dateFmt.format(cal.time)
                byDayCounts[dayKey] = (byDayCounts[dayKey] ?: 0) + 1
            }
        }

        val byDay = mutableListOf<Map<String, Any>>()
        val dayCal = java.util.Calendar.getInstance()
        dayCal.add(java.util.Calendar.DAY_OF_YEAR, -(daysCount - 1))
        for (i in 0 until daysCount) {
            val dKey = dateFmt.format(dayCal.time)
            val dLbl = labelFmt.format(dayCal.time)
            byDay.add(mapOf("date" to dKey, "label" to dLbl, "count" to (byDayCounts[dKey] ?: 0)))
            dayCal.add(java.util.Calendar.DAY_OF_YEAR, 1)
        }

        val byHourList = (0..23).map { h -> mapOf("hour" to h, "count" to byHour[h]) }

        val topTracks = byTrack.values.sortedByDescending { it.second }.take(15).map { (t, cnt) ->
            mapOf("track" to t, "plays" to cnt)
        }
        val topArtists = byArtist.entries.sortedByDescending { it.value.first }.take(12).map { (name, trp) ->
            mapOf("name" to name, "plays" to trp.first, "total_ms" to trp.second, "artwork_url" to trp.third)
        }
        val providers = byProvider.entries.sortedByDescending { it.value }.map { (p, cnt) ->
            mapOf("provider" to p, "plays" to cnt)
        }
        return mapOf(
            "period" to period,
            "total_plays" to totalPlays,
            "total_ms" to totalMs,
            "unique_tracks" to byTrack.size,
            "unique_artists" to byArtist.size,
            "top_tracks" to topTracks,
            "top_artists" to topArtists,
            "by_provider" to providers,
            "by_day" to byDay,
            "by_hour" to byHourList,
        )
    }

    // ---- Lyrics cache & custom ----
    fun getCachedLyrics(key: String): LyricsResult? {
        readableDatabase.rawQuery(
            "SELECT result_json FROM lyrics_cache WHERE cache_key = ?",
            arrayOf(key)
        ).use { c ->
            if (!c.moveToFirst()) return null
            return runCatching { gson.fromJson(c.getString(0), LyricsResult::class.java) }.getOrNull()
        }
    }

    fun putCachedLyrics(key: String, res: LyricsResult) {
        val cv = ContentValues().apply {
            put("cache_key", key)
            put("result_json", gson.toJson(res))
            put("updated_at", System.currentTimeMillis() / 1000L)
        }
        writableDatabase.insertWithOnConflict("lyrics_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun clearLyricsCache(): Int = writableDatabase.delete("lyrics_cache", null, null)

    fun saveCustomLyrics(provider: String, trackId: String, text: String) {
        val uid = "$provider:$trackId"
        val cv = ContentValues().apply {
            put("uid", uid)
            put("text", text)
            put("updated_at", System.currentTimeMillis() / 1000L)
        }
        writableDatabase.insertWithOnConflict("custom_lyrics", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getCustomLyrics(provider: String, trackId: String): String? {
        val uid = "$provider:$trackId"
        readableDatabase.rawQuery("SELECT text FROM custom_lyrics WHERE uid = ?", arrayOf(uid)).use { c ->
            return if (c.moveToFirst()) c.getString(0) else null
        }
    }

    fun deleteCustomLyrics(provider: String, trackId: String): Boolean {
        return writableDatabase.delete("custom_lyrics", "uid = ?", arrayOf("$provider:$trackId")) > 0
    }

    fun hasCachedLyrics(provider: String, trackId: String): String {
        val uid = "$provider:$trackId"
        if (getCustomLyrics(provider, trackId) != null) return "plain"
        readableDatabase.rawQuery(
            "SELECT result_json FROM lyrics_cache WHERE cache_key LIKE ? OR cache_key LIKE ? LIMIT 1",
            arrayOf("v4:$uid:%", "$uid:%")
        ).use { c ->
            if (c.moveToFirst()) {
                val res = runCatching { gson.fromJson(c.getString(0), LyricsResult::class.java) }.getOrNull()
                if (res?.found == true) return if (res.synced) "synced" else "plain"
            }
        }
        return "unknown"
    }

    // ---- BLACK LIST rules ----
    fun getBlacklistRules(): List<Map<String, Any?>> {
        val out = mutableListOf<Map<String, Any?>>()
        readableDatabase.rawQuery(
            "SELECT uid, action, original_json, replacement_json, note, updated_at FROM blacklist_rules ORDER BY updated_at DESC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                val uid = c.getString(0)
                val ts = c.getLong(5)
                val orig = runCatching { gson.fromJson(c.getString(2), Track::class.java) }.getOrNull()
                val repl = c.getString(3)?.let { runCatching { gson.fromJson(it, Track::class.java) }.getOrNull() }
                out.add(
                    mapOf(
                        "original_uid" to uid,
                        "uid" to uid,
                        "action" to c.getString(1),
                        "original_track" to orig,
                        "replacement_track" to repl,
                        "note" to c.getString(4),
                        "created_at" to ts.toString(),
                        "updated_at" to ts,
                    )
                )
            }
        }
        return out
    }

    fun getBlacklistRule(uid: String): Map<String, Any?>? {
        readableDatabase.rawQuery(
            "SELECT uid, action, original_json, replacement_json, note, updated_at FROM blacklist_rules WHERE uid = ?",
            arrayOf(uid)
        ).use { c ->
            if (!c.moveToFirst()) return null
            val rowUid = c.getString(0)
            val ts = c.getLong(5)
            val orig = runCatching { gson.fromJson(c.getString(2), Track::class.java) }.getOrNull()
            val repl = c.getString(3)?.let { runCatching { gson.fromJson(it, Track::class.java) }.getOrNull() }
            return mapOf(
                "original_uid" to rowUid,
                "uid" to rowUid,
                "action" to c.getString(1),
                "original_track" to orig,
                "replacement_track" to repl,
                "note" to c.getString(4),
                "created_at" to ts.toString(),
                "updated_at" to ts,
            )
        }
    }

    fun saveBlacklistRule(
        uid: String,
        action: String,
        original: Track,
        replacement: Track?,
        note: String?
    ): Map<String, Any?> {
        val now = System.currentTimeMillis() / 1000L
        val cv = ContentValues().apply {
            put("uid", uid)
            put("action", action)
            put("original_json", gson.toJson(original))
            put("replacement_json", replacement?.let { gson.toJson(it) })
            put("note", note)
            put("updated_at", now)
        }
        writableDatabase.insertWithOnConflict("blacklist_rules", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        return mapOf(
            "original_uid" to uid,
            "uid" to uid,
            "action" to action,
            "original_track" to original,
            "replacement_track" to replacement,
            "note" to note,
            "created_at" to now.toString(),
            "updated_at" to now,
        )
    }

    fun deleteBlacklistRule(uid: String): Boolean {
        return writableDatabase.delete("blacklist_rules", "uid = ?", arrayOf(uid)) > 0
    }
}
