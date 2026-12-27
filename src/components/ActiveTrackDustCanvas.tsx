import { useEffect, useRef } from 'react';
import { usePlaybackProgress } from '../lib/playerActions';

function seeded(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

const PARTICLES = Array.from({ length: 240 }, (_, i) => ({
  x: seeded(i * 3 + 1),
  y: seeded(i * 3 + 2),
  s: seeded(i * 3 + 3),
  speed: 0.008 + seeded(i * 5 + 7) * 0.025,
  layer: i % 2,
}));

/**
 * Variant D ("Параллакс + дымка"): two parallax layers of monochrome dust particles
 * drifting inside the played region on a soft ink wash, plus a crisp 1.5px bottom line.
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
    pct: 0,
    isPlaying,
  });

  const dur = progress.durationMs || fallbackDurationMs || 0;
  stateRef.current.pct = dur > 0 ? Math.min(100, Math.max(0, (progress.currentTimeMs / dur) * 100)) : 0;
  stateRef.current.isPlaying = isPlaying;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let simTime = 0;
    let last = performance.now();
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

      const frontX = (stateRef.current.pct / 100) * cw;

      if (frontX > 0.5) {
        // Soft ink wash
        const g = ctx.createLinearGradient(0, 0, frontX, 0);
        g.addColorStop(0, 'rgba(10,10,12,0.025)');
        g.addColorStop(1, 'rgba(10,10,12,0.062)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, frontX, ch);

        // Two parallax dust layers inside [0, frontX]
        for (let i = 0; i < PARTICLES.length; i++) {
          const p = PARTICLES[i];
          const px =
            ((p.x + simTime * p.speed * (p.layer ? 1.5 : 0.6)) % 1) * cw;
          if (px > frontX) continue;
          const py = p.y * ch;
          const radius = p.layer === 0 ? 0.6 + p.s * 0.5 : 1.0 + p.s * 0.9;
          const alpha = p.layer === 0 ? 0.08 + p.s * 0.1 : 0.1 + p.s * 0.18;
          ctx.fillStyle = `rgba(10, 10, 12, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, radius, 0, Math.PI * 2);
          ctx.fill();
        }

        // Crisp 1.5px bottom hairline
        ctx.fillStyle = 'rgba(10, 10, 12, 0.58)';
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
