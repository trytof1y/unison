/**
 * Signature Unison startup chime synthesized procedurally via Web Audio API.
 * Inspired by FL Studio's iconic instant sonic stamp, tailored to a monochrome
 * deep-space aesthetic: subtle glass tick -> warm sub-drop bloom -> velvet fifth chord.
 */
let lastCtx: AudioContext | null = null;

export function playStartupSound(masterVolume = 0.8): void {
  if (typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = lastCtx && lastCtx.state !== 'closed' ? lastCtx : new AudioCtx();
    lastCtx = ctx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const now = ctx.currentTime + 0.02;
    const gainScale = Math.max(0.08, Math.min(1, masterVolume)) * 0.42;

    const master = ctx.createGain();
    master.gain.setValueAtTime(gainScale, now);

    // Gentle lowpass warmth so it never sounds harsh or digital
    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.setValueAtTime(420, now);
    toneFilter.frequency.exponentialRampToValueAtTime(2400, now + 0.45);
    toneFilter.frequency.exponentialRampToValueAtTime(920, now + 2.4);
    toneFilter.Q.value = 0.9;

    // Soft feedback delay tail for deep-space air
    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.28;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const wet = ctx.createGain();
    wet.gain.value = 0.26;
    const delayLp = ctx.createBiquadFilter();
    delayLp.type = 'lowpass';
    delayLp.frequency.value = 1400;

    toneFilter.connect(master);
    toneFilter.connect(delay);
    delay.connect(delayLp);
    delayLp.connect(fb);
    fb.connect(delay);
    delayLp.connect(wet);
    wet.connect(master);
    master.connect(ctx.destination);

    // 1. Subtle crystalline focus tick when the logo dot locks at center
    const tickOsc = ctx.createOscillator();
    const tickGain = ctx.createGain();
    tickOsc.type = 'sine';
    tickOsc.frequency.setValueAtTime(1180, now);
    tickOsc.frequency.exponentialRampToValueAtTime(780, now + 0.09);
    tickGain.gain.setValueAtTime(0.0001, now);
    tickGain.gain.linearRampToValueAtTime(0.11, now + 0.008);
    tickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    tickOsc.connect(tickGain);
    tickGain.connect(toneFilter);
    tickOsc.start(now);
    tickOsc.stop(now + 0.22);

    // 2. Warm sub-bass "gravity bloom" as the dot expands into the black hole
    const bloomStart = now + 0.06;
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(112, bloomStart);
    subOsc.frequency.exponentialRampToValueAtTime(43.65, bloomStart + 0.58); // F1
    subGain.gain.setValueAtTime(0.0001, bloomStart);
    subGain.gain.linearRampToValueAtTime(0.55, bloomStart + 0.06);
    subGain.gain.exponentialRampToValueAtTime(0.0001, bloomStart + 1.85);
    subOsc.connect(subGain);
    subGain.connect(master);
    subOsc.start(bloomStart);
    subOsc.stop(bloomStart + 2.0);

    // 3. Signature velvet monochrome chord (Fmaj9 voicing: F2, C3, G3, A3, E4)
    const chordStart = now + 0.09;
    const notes: { freq: number; detune: number; amp: number; type: OscillatorType; dur: number }[] = [
      { freq: 87.31, detune: 0, amp: 0.28, type: 'triangle', dur: 2.3 },
      { freq: 130.81, detune: -4, amp: 0.22, type: 'sine', dur: 2.2 },
      { freq: 196.0, detune: 5, amp: 0.16, type: 'sine', dur: 2.1 },
      { freq: 220.0, detune: -3, amp: 0.13, type: 'triangle', dur: 1.95 },
      { freq: 329.63, detune: 4, amp: 0.11, type: 'sine', dur: 2.0 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = n.type;
      osc.frequency.setValueAtTime(n.freq, chordStart);
      osc.detune.setValueAtTime(n.detune, chordStart);
      g.gain.setValueAtTime(0.0001, chordStart);
      g.gain.linearRampToValueAtTime(n.amp, chordStart + 0.11);
      g.gain.exponentialRampToValueAtTime(0.0001, chordStart + n.dur);
      osc.connect(g);
      g.connect(toneFilter);
      osc.start(chordStart);
      osc.stop(chordStart + n.dur + 0.15);
    }

    // 4. Tiny shimmering upper overtone breathing out with the photon ring
    const shimOsc = ctx.createOscillator();
    const shimGain = ctx.createGain();
    shimOsc.type = 'sine';
    shimOsc.frequency.setValueAtTime(659.25, chordStart + 0.06); // E5
    shimOsc.frequency.exponentialRampToValueAtTime(655.0, chordStart + 1.8);
    shimGain.gain.setValueAtTime(0.0001, chordStart + 0.06);
    shimGain.gain.linearRampToValueAtTime(0.045, chordStart + 0.28);
    shimGain.gain.exponentialRampToValueAtTime(0.0001, chordStart + 1.85);
    shimOsc.connect(shimGain);
    shimGain.connect(toneFilter);
    shimOsc.start(chordStart + 0.06);
    shimOsc.stop(chordStart + 2.0);

    // Cleanly disconnect temporary graph after tail finishes
    window.setTimeout(() => {
      try {
        master.disconnect();
      } catch {
        // ignore
      }
    }, 3200);
  } catch {
    // Autoplay or audio device unavailable — fail silently
  }
}
