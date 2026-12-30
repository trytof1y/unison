package app.unison.player

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.audiofx.DynamicsProcessing
import android.media.audiofx.Equalizer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import kotlin.math.pow

@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {

    companion object {
        @Volatile var instance: PlaybackService? = null
        @Volatile var onStateCallback: ((Map<String, Any?>) -> Unit)? = null
        @Volatile var onEnergyCallback: ((Int, Int, Int) -> Unit)? = null
        @Volatile var onMediaActionCallback: ((String) -> Unit)? = null

        // Pending state applied in onCreate() to avoid startup race conditions
        @Volatile var pendingLoad: Triple<String, Boolean, Long>? = null
        @Volatile var pendingVolume: Float? = null
        @Volatile var pendingEq: Triple<Boolean, List<Double>, Double>? = null
        @Volatile var pendingNormalize: Boolean? = null
        @Volatile var pendingBalance: Float? = null
        @Volatile var pendingMetadata: List<String?>? = null

        private var cachedState: Map<String, Any?> = mapOf(
            "position_ms" to 0L,
            "duration_ms" to 0L,
            "playing" to false,
            "buffering" to false,
            "loaded" to false,
            "ended" to false,
            "error" to null,
            "generation" to 0L,
        )

        fun getLastState(): Map<String, Any?> = cachedState
    }

    private lateinit var player: ExoPlayer
    private lateinit var sessionPlayer: ForwardingPlayer
    private var mediaSession: MediaSession? = null
    private lateinit var energyProcessor: BassEnergyAudioProcessor
    private var dynamicsProcessing: DynamicsProcessing? = null
    private var legacyEq: Equalizer? = null

    private data class DelayedEnergy(val dueMs: Long, val sub: Int, val kick: Int, val mid: Int)

    private val mainHandler = Handler(Looper.getMainLooper())
    private val energyQueue = ArrayDeque<DelayedEnergy>()
    private val energyLock = Any()
    private val energyDelayMs = 230L
    @Volatile private var audibleBands = intArrayOf(0, 0, 0)
    @Volatile private var playerPlayingFlag = false
    private var generation = 0L
    private var eqEnabled = true
    private var eqGains = DoubleArray(10)
    private var preampDb = 0.0
    private var balance = 0.0f // -1.0 (left) .. 1.0 (right)
    private var normalizeEnabled = false
    private var volume = 0.85f
    private var fade = 1.0f
    private var lastTitle = "Unison"
    private var lastArtist = ""
    private var lastAlbum = ""
    private var lastArt: String? = null
    private var currentMetadata: MediaMetadata = MediaMetadata.Builder().setTitle("Unison").build()

    private val energyTickRunnable = object : Runnable {
        override fun run() {
            val now = android.os.SystemClock.elapsedRealtime()
            var latest: DelayedEnergy? = null
            synchronized(energyLock) {
                while (energyQueue.isNotEmpty() && energyQueue.first().dueMs <= now) {
                    latest = energyQueue.removeFirst()
                }
            }
            if (latest != null && playerPlayingFlag) {
                val e = latest!!
                audibleBands = intArrayOf(e.sub, e.kick, e.mid)
                onEnergyCallback?.invoke(e.sub, e.kick, e.mid)
            }
            if (playerPlayingFlag) {
                mainHandler.postDelayed(this, 35L)
            }
        }
    }

    private fun clearEnergyQueue() {
        synchronized(energyLock) {
            energyQueue.clear()
        }
        audibleBands = intArrayOf(0, 0, 0)
        onEnergyCallback?.invoke(0, 0, 0)
    }

    private val tickRunnable = object : Runnable {
        override fun run() {
            if (::player.isInitialized && (player.isPlaying || player.playbackState == Player.STATE_BUFFERING)) {
                emitState()
            }
            mainHandler.postDelayed(this, 350L)
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this

        energyProcessor = BassEnergyAudioProcessor { sub, kick, mid ->
            if (!playerPlayingFlag) return@BassEnergyAudioProcessor
            val due = android.os.SystemClock.elapsedRealtime() + energyDelayMs
            synchronized(energyLock) {
                if (energyQueue.size > 48) energyQueue.removeFirst()
                energyQueue.addLast(DelayedEnergy(due, sub, kick, mid))
            }
        }

        val renderersFactory = object : DefaultRenderersFactory(this) {
            override fun buildAudioSink(
                context: Context,
                enableFloatOutput: Boolean,
                enableAudioTrackPlaybackParams: Boolean
            ): AudioSink {
                return DefaultAudioSink.Builder(context)
                    .setAudioProcessors(arrayOf<AudioProcessor>(energyProcessor))
                    .build()
            }
        }

        val attrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        player = ExoPlayer.Builder(this, renderersFactory)
            .setAudioAttributes(attrs, true)
            .setHandleAudioBecomingNoisy(true)
            .build()

        pendingVolume?.let { volume = it; pendingVolume = null }
        pendingEq?.let { (en, g, p) ->
            eqEnabled = en
            preampDb = p.coerceIn(-12.0, 12.0)
            for (i in 0 until 10) eqGains[i] = g.getOrElse(i) { 0.0 }.coerceIn(-12.0, 12.0)
            pendingEq = null
        }
        pendingNormalize?.let { normalizeEnabled = it; pendingNormalize = null }
        pendingBalance?.let { balance = it.coerceIn(-1f, 1f); pendingBalance = null }
        pendingMetadata?.let { m ->
            lastTitle = m.getOrNull(0) ?: "Unison"
            lastArtist = m.getOrNull(1) ?: ""
            lastAlbum = m.getOrNull(2) ?: ""
            lastArt = m.getOrNull(3)
            currentMetadata = buildMediaMetadata(lastTitle, lastArtist, lastAlbum, lastArt)
            pendingMetadata = null
        }

        player.volume = volume * fade
        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                emitState(ended = playbackState == Player.STATE_ENDED)
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playerPlayingFlag = isPlaying
                mainHandler.removeCallbacks(energyTickRunnable)
                if (isPlaying) {
                    mainHandler.postDelayed(energyTickRunnable, 35L)
                } else {
                    clearEnergyQueue()
                }
                emitState()
            }

            override fun onPlayerError(error: PlaybackException) {
                emitState(error = error.message ?: I18n.tr("Ошибка воспроизведения", "Playback error"))
            }

            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                if (audioSessionId != C.AUDIO_SESSION_ID_UNSET && audioSessionId > 0) {
                    setupAudioEffects(audioSessionId)
                }
            }
        })

        // Wrap ExoPlayer so system notification / lockscreen / Bluetooth expose Next & Previous commands
        sessionPlayer = object : ForwardingPlayer(player) {
            override fun getAvailableCommands(): Player.Commands {
                return super.getAvailableCommands().buildUpon()
                    .add(Player.COMMAND_SEEK_TO_NEXT)
                    .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                    .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                    .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                    .add(Player.COMMAND_GET_METADATA)
                    .build()
            }

            override fun isCommandAvailable(command: Int): Boolean {
                return when (command) {
                    Player.COMMAND_SEEK_TO_NEXT,
                    Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                    Player.COMMAND_SEEK_TO_PREVIOUS,
                    Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
                    Player.COMMAND_GET_METADATA -> true
                    else -> super.isCommandAvailable(command)
                }
            }

            override fun hasNextMediaItem(): Boolean = true
            override fun hasPreviousMediaItem(): Boolean = true

            override fun seekToNext() {
                onMediaActionCallback?.invoke("next")
            }

            override fun seekToNextMediaItem() {
                onMediaActionCallback?.invoke("next")
            }

            override fun seekToPrevious() {
                onMediaActionCallback?.invoke("prev")
            }

            override fun seekToPreviousMediaItem() {
                onMediaActionCallback?.invoke("prev")
            }

            override fun getMediaMetadata(): MediaMetadata = currentMetadata
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(this, 0, openIntent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        mediaSession = MediaSession.Builder(this, sessionPlayer)
            .setSessionActivity(pi)
            .build()

        pendingLoad?.let { (url, auto, startMs) ->
            pendingLoad = null
            load(url, auto, startMs)
        }

        mainHandler.post(tickRunnable)
    }

    private fun buildMediaMetadata(title: String, artist: String, album: String, artUrl: String?): MediaMetadata {
        return MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(album)
            .apply {
                artUrl?.takeIf { it.startsWith("http") }?.let { setArtworkUri(Uri.parse(it)) }
            }
            .build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = mediaSession

    private fun setupAudioEffects(sessionId: Int) {
        releaseEffects()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            runCatching {
                val cfg = DynamicsProcessing.Config.Builder(
                    DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
                    2,
                    true, 10,
                    false, 0,
                    false, 0,
                    true
                ).build()
                dynamicsProcessing = DynamicsProcessing(0, sessionId, cfg).also {
                    it.enabled = true
                }
                applyDsp()
                return
            }
        }
        runCatching {
            legacyEq = Equalizer(0, sessionId).also {
                it.enabled = eqEnabled
            }
            applyDsp()
        }
    }

    private fun applyDsp() {
        val effPreamp = if (eqEnabled) preampDb else 0.0
        val leftGain = effPreamp + if (balance > 0f) (-18f * balance).toDouble() else 0.0
        val rightGain = effPreamp + if (balance < 0f) (18f * balance).toDouble() else 0.0
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && dynamicsProcessing != null) {
            val dp = dynamicsProcessing ?: return
            runCatching {
                dp.setInputGainbyChannel(0, leftGain.toFloat())
                dp.setInputGainbyChannel(1, rightGain.toFloat())
                // Upper cutoff frequencies (geometric midpoints between 32..16000 Hz bands)
                val cutoffs = floatArrayOf(45f, 90f, 177f, 354f, 707f, 1414f, 2828f, 5657f, 11314f, 20000f)
                val eq = DynamicsProcessing.Eq(true, true, 10)
                for (i in 0 until 10) {
                    val g = if (eqEnabled) eqGains.getOrElse(i) { 0.0 }.toFloat() else 0f
                    eq.setBand(i, DynamicsProcessing.EqBand(true, cutoffs[i], g))
                }
                dp.setPreEqAllChannelsTo(eq)
                val lim = DynamicsProcessing.Limiter(
                    true, normalizeEnabled, 0, 10f, 60f, 4f, if (normalizeEnabled) -12f else -1f, if (normalizeEnabled) 3f else 0f
                )
                dp.setLimiterAllChannelsTo(lim)
            }
            return
        }
        legacyEq?.let { eq ->
            runCatching {
                eq.enabled = eqEnabled
                val num = eq.numberOfBands.toInt()
                val range = eq.bandLevelRange
                val minL = range[0].toInt()
                val maxL = range[1].toInt()
                for (b in 0 until num) {
                    val idx = ((b.toFloat() / num) * 10f).toInt().coerceIn(0, 9)
                    val db = eqGains.getOrElse(idx) { 0.0 } + preampDb
                    val mb = (db * 100.0).toInt().coerceIn(minL, maxL).toShort()
                    eq.setBandLevel(b.toShort(), mb)
                }
            }
        }
    }

    private fun releaseEffects() {
        runCatching { dynamicsProcessing?.release() }
        dynamicsProcessing = null
        runCatching { legacyEq?.release() }
        legacyEq = null
    }

    private fun emitState(ended: Boolean = false, error: String? = null) {
        val state = mapOf(
            "position_ms" to player.currentPosition.coerceAtLeast(0L),
            "duration_ms" to player.duration.coerceAtLeast(0L),
            "playing" to player.isPlaying,
            "buffering" to (player.playbackState == Player.STATE_BUFFERING),
            "loaded" to (player.playbackState != Player.STATE_IDLE),
            "ended" to ended,
            "error" to error,
            "generation" to generation,
        )
        cachedState = state
        onStateCallback?.invoke(state)
    }

    fun load(url: String, autoplay: Boolean, startMs: Long) {
        val nextGen = ++generation
        val start = startMs.coerceAtLeast(0L)
        cachedState = mapOf(
            "position_ms" to start,
            "duration_ms" to 0L,
            "playing" to autoplay,
            "buffering" to true,
            "loaded" to false,
            "ended" to false,
            "error" to null,
            "generation" to nextGen,
        )
        mainHandler.post {
            if (nextGen != generation) return@post
            currentMetadata = buildMediaMetadata(lastTitle, lastArtist, lastAlbum, lastArt)
            val item = MediaItem.Builder()
                .setUri(url)
                .setMediaMetadata(currentMetadata)
                .build()
            player.stop()
            clearEnergyQueue()
            player.setMediaItem(item, start)
            player.playWhenReady = autoplay
            player.prepare()
            if (autoplay) player.play()
            emitState()
        }
    }

    fun play() = mainHandler.post { player.play(); emitState() }
    fun pause() = mainHandler.post { player.pause(); clearEnergyQueue(); emitState() }
    fun stopPlayback() = mainHandler.post { player.stop(); clearEnergyQueue(); emitState() }
    fun seekTo(ms: Long) = mainHandler.post { clearEnergyQueue(); player.seekTo(ms.coerceAtLeast(0L)); emitState() }

    fun setVolumeLevel(v: Float) = mainHandler.post {
        volume = v.coerceIn(0f, 1f)
        player.volume = (volume * fade).coerceIn(0f, 1f)
    }

    fun setFadeLevel(f: Float) = mainHandler.post {
        fade = f.coerceIn(0f, 1f)
        player.volume = (volume * fade).coerceIn(0f, 1f)
    }

    fun setEqConfig(enabled: Boolean, gains: List<Double>, preamp: Double) = mainHandler.post {
        eqEnabled = enabled
        preampDb = preamp.coerceIn(-12.0, 12.0)
        for (i in 0 until 10) {
            eqGains[i] = gains.getOrElse(i) { 0.0 }.coerceIn(-12.0, 12.0)
        }
        applyDsp()
    }

    fun setBalanceConfig(bal: Float) = mainHandler.post {
        balance = bal.coerceIn(-1f, 1f)
        applyDsp()
    }

    fun setNormalizeConfig(enabled: Boolean) = mainHandler.post {
        normalizeEnabled = enabled
        applyDsp()
    }

    fun setAnalyserActive(active: Boolean) {
        energyProcessor.analyserActive = active
    }

    fun getEnergyBands(): IntArray = if (playerPlayingFlag) audibleBands else intArrayOf(0, 0, 0)

    fun updateMetadata(title: String, artist: String, album: String, artUrl: String?) = mainHandler.post {
        lastTitle = title
        lastArtist = artist
        lastAlbum = album
        lastArt = artUrl
        currentMetadata = buildMediaMetadata(title, artist, album, artUrl)
        // Update MediaItem metadata without interrupting active playback
        val cur = player.currentMediaItem
        if (cur != null && player.playbackState != Player.STATE_IDLE && !player.isPlaying) {
            player.replaceMediaItem(player.currentMediaItemIndex, cur.buildUpon().setMediaMetadata(currentMetadata).build())
        } else {
            runCatching { player.setPlaylistMetadata(currentMetadata) }
        }
    }

    @Suppress("unused")
    private fun preampLinear(db: Double): Double = 10.0.pow(db / 20.0)

    override fun onDestroy() {
        mainHandler.removeCallbacks(tickRunnable)
        mainHandler.removeCallbacks(energyTickRunnable)
        releaseEffects()
        mediaSession?.release()
        mediaSession = null
        player.release()
        instance = null
        super.onDestroy()
    }
}
