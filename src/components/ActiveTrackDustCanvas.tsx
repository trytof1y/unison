import { useEffect, useRef } from 'react';
import { usePlaybackProgress } from '../lib/playerActions';

function seeded(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// Fine cosmic film-grain dust matching the WebGL black hole aesthetic (no big bubbles)
const PARTICLES = Array.from({ length: 420 }, (_, i) => {
  const s = seeded(i * 3 + 3);
  return {
    x: seeded(i * 3 + 1),
    y: seeded(i * 3 + 2),
    // Heavily bias toward sub-pixel/1px sharp specks
    size: 0.7 + Math.pow(s, 2.4) * 0.9,
    alpha: (i % 2 === 0 ? 0.09 : 0.14) + Math.pow(seeded(i * 5 + 13), 1.6) * 0.24,
    speed: 0.005 + seeded(i * 5 + 7) * 0.018,
    layer: i % 2,
  };
});

/**
 * Variant D ("Параллакс + дымка"): two parallax layers of fine monochrome cosmic dust
 * drifting smoothly at 60fps straight off the HTMLAudioElement clock.
 */
export function ActiveTrackDustCanvas({
  isPlaying,
  fallbackDurationMs,
}: {
  isPlaying: boolean;
  fallbackDurationMs: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progress = usePlaybackProgress();
  const stateRef = useRef({
    durationMs: fallbackDurationMs,
    fallbackTimeMs: progress.currentTimeMs,
    getLiveTimeMs: progress.getLiveTimeMs,
    isPlaying,
  });

  stateRef.current.durationMs = progress.durationMs || fallbackDurationMs || 0;
  stateRef.current.fallbackTimeMs = progress.currentTimeMs;
  stateRef.current.getLiveTimeMs = progress.getLiveTimeMs;
  stateRef.current.isPlaying = isPlaying;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let simTime = 0;
    let last = performance.now();
    let smoothedFront = -1;
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (stateRef.current.isPlaying && !reduceMotion) {
        simTime += dt;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = canvas.clientWidth || 320;
      const ch = canvas.clientHeight || 56;
      const tw = Math.round(cw * dpr);
      const th = Math.round(ch * dpr);
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      const dur = stateRef.current.durationMs;
      const liveMs = stateRef.current.getLiveTimeMs
        ? stateRef.current.getLiveTimeMs()
        : stateRef.current.fallbackTimeMs;
      const pct = dur > 0 ? Math.min(1, Math.max(0, liveMs / dur)) : 0;
      const targetFront = pct * cw;

      // Instant jump on seek, silky interpolation during normal playback
      if (smoothedFront < 0 || Math.abs(targetFront - smoothedFront) > 24) {
        smoothedFront = targetFront;
      } else {
        smoothedFront += (targetFront - smoothedFront) * Math.min(1, dt * 16);
      }

      const frontX = smoothedFront;

      if (frontX > 0.5) {
        // Soft ink wash
        const g = ctx.createLinearGradient(0, 0, frontX, 0);
        g.addColorStop(0, 'rgba(10,10,12,0.02)');
        g.addColorStop(1, 'rgba(10,10,12,0.058)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, frontX, ch);

        // Two parallax layers of crisp monochrome grain specks (no bubbles)
        for (let i = 0; i < PARTICLES.length; i++) {
          const p = PARTICLES[i];
          const px = ((p.x + simTime * p.speed * (p.layer ? 1.4 : 0.55)) % 1) * cw;
          if (px > frontX) continue;
          const py = p.y * ch;
          const edgeFade = Math.min(1, (frontX - px) / 14);
          ctx.fillStyle = `rgba(10, 10, 12, ${(p.alpha * edgeFade).toFixed(3)})`;
          ctx.fillRect(px, py, p.size, p.size);
        }

        // Crisp 1.5px bottom hairline fading subtly from left to right
        const lg = ctx.createLinearGradient(0, 0, frontX, 0);
        lg.addColorStop(0, 'rgba(10, 10, 12, 0.14)');
        lg.addColorStop(1, 'rgba(10, 10, 12, 0.62)');
        ctx.fillStyle = lg;
        ctx.fillRect(0, ch - 1.5, frontX, 1.5);
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
