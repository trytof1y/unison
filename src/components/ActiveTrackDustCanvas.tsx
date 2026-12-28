import { useEffect, useRef } from 'react';
import { usePlaybackProgress } from '../lib/playerActions';
import { isWindowVisible, onWindowVisibleChange } from '../lib/windowVisibility';

function seeded(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// Fine cosmic film-grain dust matching the WebGL black hole aesthetic
const PARTICLES = Array.from({ length: 420 }, (_, i) => {
  const s = seeded(i * 3 + 3);
  return {
    x: seeded(i * 3 + 1),
    y: seeded(i * 3 + 2),
    size: 0.7 + Math.pow(s, 2.4) * 0.9,
    alpha: (i % 2 === 0 ? 0.09 : 0.14) + Math.pow(seeded(i * 5 + 13), 1.6) * 0.24,
    speed: 0.005 + seeded(i * 5 + 7) * 0.018,
    layer: i % 2,
    tinted: i % 3 === 0,
  };
});

type Rgb = [number, number, number];
const DEFAULT_PALETTE: { a: Rgb; b: Rgb } = { a: [10, 10, 12], b: [10, 10, 12] };
const PALETTE_CACHE = new Map<string, { a: Rgb; b: Rgb }>();

function clampChannel(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function darkenForLightBg([r, g, b]: Rgb, factor = 0.68): Rgb {
  return [clampChannel(r * factor), clampChannel(g * factor), clampChannel(b * factor)];
}

function extractCoverPalette(url: string): Promise<{ a: Rgb; b: Rgb }> {
  const cached = PALETTE_CACHE.get(url);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 16;
        const ctx = c.getContext('2d');
        if (!ctx) {
          resolve(DEFAULT_PALETTE);
          return;
        }
        ctx.drawImage(img, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        let ar = 0, ag = 0, ab = 0, aw = 0;
        let br = 0, bg = 0, bb = 0, bw = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const alpha = data[i + 3];
          if (alpha < 128) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max > 0 ? (max - min) / max : 0;
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

          // Ignore pure white/near-black extremes when picking accents
          const midWeight = 1 - Math.abs(lum - 0.45) * 1.3;
          const w = Math.max(0.05, midWeight) * (0.25 + sat * 1.6);

          const pxIdx = i / 4;
          if (pxIdx % 16 < 8) {
            ar += r * w; ag += g * w; ab += b * w; aw += w;
          } else {
            br += r * w; bg += g * w; bb += b * w; bw += w;
          }
        }

        const cA: Rgb = aw > 0 ? [ar / aw, ag / aw, ab / aw] : [10, 10, 12];
        const cB: Rgb = bw > 0 ? [br / bw, bg / bw, bb / bw] : cA;
        const result = {
          a: darkenForLightBg(cA, 0.72),
          b: darkenForLightBg(cB, 0.62),
        };
        PALETTE_CACHE.set(url, result);
        resolve(result);
      } catch {
        resolve(DEFAULT_PALETTE);
      }
    };
    img.onerror = () => resolve(DEFAULT_PALETTE);
    img.src = url;
  });
}

/**
 * Variant D ("Параллакс + дымка") with subtle cover-derived color accents
 * and silky 60fps progress driven straight from the HTMLAudioElement clock.
 */
export function ActiveTrackDustCanvas({
  isPlaying,
  fallbackDurationMs,
  artworkUrl,
}: {
  isPlaying: boolean;
  fallbackDurationMs: number;
  artworkUrl?: string | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progress = usePlaybackProgress();
  const paletteRef = useRef<{ a: Rgb; b: Rgb }>(DEFAULT_PALETTE);
  const redrawPausedRef = useRef<(() => void) | null>(null);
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
    let cancelled = false;
    if (!artworkUrl) {
      paletteRef.current = DEFAULT_PALETTE;
      return;
    }
    const cached = PALETTE_CACHE.get(artworkUrl);
    if (cached) {
      paletteRef.current = cached;
      return;
    }
    void extractCoverPalette(artworkUrl).then((pal) => {
      if (!cancelled) paletteRef.current = pal;
    });
    return () => {
      cancelled = true;
    };
  }, [artworkUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let simTime = 0;
    let last = performance.now();
    let lastDraw = 0;
    let smoothedFront = -1;
    let disposed = false;
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const render = (now: number) => {
      const dt = Math.min(0.08, Math.max(0.001, (now - last) / 1000));
      last = now;
      lastDraw = now;
      if (stateRef.current.isPlaying && !reduceMotion) {
        simTime += dt;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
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

      if (smoothedFront < 0 || Math.abs(targetFront - smoothedFront) > 24) {
        smoothedFront = targetFront;
      } else {
        smoothedFront += (targetFront - smoothedFront) * Math.min(1, dt * 16);
      }

      const frontX = smoothedFront;
      const { a, b } = paletteRef.current;
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      const inkRgb: Rgb = isDark ? [247, 246, 243] : [10, 10, 12];
      const washA: Rgb = isDark ? [247, 246, 243] : a;
      const washB: Rgb = isDark ? [230, 230, 235] : b;

      if (frontX > 0.5) {
        // Subtle cover-tinted wash
        const g = ctx.createLinearGradient(0, 0, frontX, 0);
        g.addColorStop(0, `rgba(${washA[0]}, ${washA[1]}, ${washA[2]}, 0.04)`);
        g.addColorStop(1, `rgba(${washB[0]}, ${washB[1]}, ${washB[2]}, ${isDark ? 0.095 : 0.115})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, frontX, ch);

        // Batch grain specks into 2 fillStyle passes (dramatically less CPU/GC per frame)
        ctx.fillStyle = `rgba(${inkRgb[0]}, ${inkRgb[1]}, ${inkRgb[2]}, 0.2)`;
        for (let i = 0; i < PARTICLES.length; i++) {
          const p = PARTICLES[i];
          if (p.tinted) continue;
          const px = ((p.x + simTime * p.speed * (p.layer ? 1.4 : 0.55)) % 1) * cw;
          if (px > frontX) continue;
          ctx.fillRect(px, p.y * ch, p.size, p.size);
        }
        ctx.fillStyle = `rgba(${washB[0]}, ${washB[1]}, ${washB[2]}, 0.24)`;
        for (let i = 0; i < PARTICLES.length; i++) {
          const p = PARTICLES[i];
          if (!p.tinted) continue;
          const px = ((p.x + simTime * p.speed * (p.layer ? 1.4 : 0.55)) % 1) * cw;
          if (px > frontX) continue;
          ctx.fillRect(px, p.y * ch, p.size, p.size);
        }

        // Crisp 2px bottom hairline carrying the cover's color gradient
        const lg = ctx.createLinearGradient(0, 0, frontX, 0);
        lg.addColorStop(0, `rgba(${washA[0]}, ${washA[1]}, ${washA[2]}, 0.25)`);
        lg.addColorStop(1, `rgba(${washB[0]}, ${washB[1]}, ${washB[2]}, 0.85)`);
        ctx.fillStyle = lg;
        ctx.fillRect(0, ch - 2, frontX, 2);
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      if (disposed || !isWindowVisible() || !stateRef.current.isPlaying) return;
      const minInterval =
        typeof document.hasFocus === 'function' && !document.hasFocus() ? 110 : 42;
      if (lastDraw === 0 || now - lastDraw >= minInterval) {
        render(now);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (!isWindowVisible()) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (stateRef.current.isPlaying && !rafId && !disposed) {
        last = performance.now();
        lastDraw = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    redrawPausedRef.current = () => {
      if (!stateRef.current.isPlaying && isWindowVisible()) render(performance.now());
    };
    const unsubVis = onWindowVisibleChange(onVisibility);
    if (isPlaying && isWindowVisible()) {
      rafId = window.requestAnimationFrame(tick);
    } else if (isWindowVisible()) {
      render(performance.now());
    }
    return () => {
      disposed = true;
      redrawPausedRef.current = null;
      unsubVis();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying]);

  useEffect(() => {
    if (!isPlaying) redrawPausedRef.current?.();
  }, [isPlaying, progress.currentTimeMs]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
