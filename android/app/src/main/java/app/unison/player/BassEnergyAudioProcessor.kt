package app.unison.player

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sqrt

/**
 * Custom ExoPlayer AudioProcessor that computes real-time [sub, kick, mid] energy (0..255)
 * directly from decoded PCM samples with ZERO RECORD_AUDIO microphone permission.
 * Pushes at ~25 Hz ONLY when analyserActive is true.
 */
@UnstableApi
class BassEnergyAudioProcessor(
    private val onEnergy: (sub: Int, kick: Int, mid: Int) -> Unit
) : BaseAudioProcessor() {

    @Volatile var analyserActive: Boolean = false
    @Volatile var lastBands: IntArray = intArrayOf(0, 0, 0)

    private val winSize = 512
    private val monoBuf = FloatArray(winSize)
    private var bufPos = 0
    private var sampleRate = 48_000
    private var channels = 2
    private var lastEmitMs = 0L

    private var smoothSub = 0.0
    private var smoothKick = 0.0
    private var smoothMid = 0.0

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        sampleRate = inputAudioFormat.sampleRate.coerceAtLeast(8000)
        channels = inputAudioFormat.channelCount.coerceAtLeast(1)
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT && inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        return inputAudioFormat
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val pos = inputBuffer.position()
        val limit = inputBuffer.limit()
        val size = limit - pos
        if (size <= 0) return

        // Always pass audio through unmodified
        val out = replaceOutputBuffer(size)
        val readView = inputBuffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        out.put(inputBuffer)
        out.flip()

        if (!analyserActive) return

        val encoding = inputAudioFormat.encoding
        if (encoding == C.ENCODING_PCM_16BIT) {
            val frameBytes = channels * 2
            var i = pos
            while (i + frameBytes <= limit) {
                var sum = 0f
                for (c in 0 until channels) {
                    sum += readView.getShort(i + c * 2).toFloat() / 32768f
                }
                monoBuf[bufPos++] = sum / channels
                if (bufPos >= winSize) {
                    computeAndEmit()
                    bufPos = 0
                }
                i += frameBytes
            }
        } else if (encoding == C.ENCODING_PCM_FLOAT) {
            val frameBytes = channels * 4
            var i = pos
            while (i + frameBytes <= limit) {
                var sum = 0f
                for (c in 0 until channels) {
                    sum += readView.getFloat(i + c * 4)
                }
                monoBuf[bufPos++] = sum / channels
                if (bufPos >= winSize) {
                    computeAndEmit()
                    bufPos = 0
                }
                i += frameBytes
            }
        }
    }

    override fun onFlush() {
        bufPos = 0
        smoothSub = 0.0
        smoothKick = 0.0
        smoothMid = 0.0
        lastBands = intArrayOf(0, 0, 0)
    }

    override fun onReset() {
        onFlush()
    }

    private fun computeAndEmit() {
        val now = android.os.SystemClock.elapsedRealtime()
        if (now - lastEmitMs < 40L) return
        lastEmitMs = now

        val sub = ((goertzel(45.0) + goertzel(65.0)) * 0.5 * 520.0).coerceIn(0.0, 255.0)
        val kick = ((goertzel(95.0) + goertzel(135.0)) * 0.5 * 460.0).coerceIn(0.0, 255.0)
        val mid = ((goertzel(320.0) + goertzel(700.0)) * 0.5 * 420.0).coerceIn(0.0, 255.0)

        smoothSub = smoothSub * 0.45 + sub * 0.55
        smoothKick = smoothKick * 0.45 + kick * 0.55
        smoothMid = smoothMid * 0.5 + mid * 0.5

        val b0 = smoothSub.toInt().coerceIn(0, 255)
        val b1 = smoothKick.toInt().coerceIn(0, 255)
        val b2 = smoothMid.toInt().coerceIn(0, 255)
        lastBands = intArrayOf(b0, b1, b2)
        onEnergy(b0, b1, b2)
    }

    private fun goertzel(targetHz: Double): Double {
        val n = winSize
        val omega = 2.0 * PI * targetHz / sampleRate
        val coeff = 2.0 * cos(omega)
        var s1 = 0.0
        var s2 = 0.0
        for (i in 0 until n) {
            val s0 = monoBuf[i] + coeff * s1 - s2
            s2 = s1
            s1 = s0
        }
        val p = s1 * s1 + s2 * s2 - coeff * s1 * s2
        return sqrt(p.coerceAtLeast(0.0)) / (n * 0.5)
    }
}
