import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { playStartupSound } from '../lib/startupSound';

interface StartupSplashProps {
  theme: 'light' | 'dark';
  volume: number;
  onComplete: () => void;
}

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
const easeInOutCubic = (x: number) => {
  const v = clamp(x);
  return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
};
const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp(x)));

/**
 * 4-stage cinematic Unison startup animation:
 *   1. Logo `● UNISON` gently appears centered.
 *   2. Logo slides left so its dot lands dead-center on the black hole axis while wordmark fades.
 *   3. Dot expands smoothly to exact WebGL black hole radius while the signature FL-style chime plays.
 *   4. Quiet fade reveals the live monochrome WebGL black hole & UI chrome.
 * Fully adapts to both light (#f7f6f3) and dark (#0a0a0c) themes.
 */
export function StartupSplash({ theme, volume, onComplete }: StartupSplashProps) {
  const logoRef = useRef<HTMLDivElement | null>(null);
  const dotRef = useRef<HTMLSpanElement | null>(null);
  const wordRef = useRef<HTMLSpanElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const [done, setDone] = useState(false);
  const soundPlayedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  const volumeRef = useRef(volume);
  onCompleteRef.current = onComplete;
  volumeRef.current = volume;

  useLayoutEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setDone(true);
      onCompleteRef.current();
      return;
    }

    const startTs = performance.now();
    const TOTAL_MS = 3050;
    let raf = 0;

    // Measure offset from logo center to dot center so the dot lands pixel-exact at window center
    let dotShiftX = -68;
    const measure = () => {
      const logoEl = logoRef.current;
      const dotEl = dotRef.current;
      if (!logoEl || !dotEl) return;
      const lr = logoEl.getBoundingClientRect();
      const dr = dotEl.getBoundingClientRect();
      const logoCx = lr.left + lr.width * 0.5;
      const dotCx = dr.left + dr.width * 0.5;
      dotShiftX = logoCx - dotCx;
    };
    measure();

    const frame = (now: number) => {
      const elapsed = now - startTs;
      const s = elapsed / 1000;

      const w = window.innerWidth;
      const h = window.innerHeight;
      const m = Math.min(w, h);
      const targetDotDiameter = 2 * 0.22 * m; // Exact match to BlackHoleCanvas / BlackHoleLauncher
      const dotTargetOffsetY = -0.01 * m; // Exact vertical axis match to BlackHoleCanvas
      const baseDotPx = dotRef.current ? dotRef.current.offsetWidth || 16 : 16;
      const targetScale = Math.max(1, targetDotDiameter / baseDotPx);

      // Phase 1: logo appears (0.00 -> 0.58s)
      const logoIn = easeOutCubic(s / 0.52);

      // Phase 2: logo glides so dot lands dead-center (0.58 -> 1.18s)
      const slide = easeInOutCubic((s - 0.58) / 0.58);
      const wordFade = 1 - easeInOutCubic((s - 0.62) / 0.36);

      // Trigger signature chime right as the dot locks center and begins expanding
      if (!soundPlayedRef.current && s >= 1.12) {
        soundPlayedRef.current = true;
        playStartupSound(volumeRef.current);
      }

      // Phase 3: dot blooms into exact black hole radius (1.12 -> 1.92s)
      const expand = easeOutExpo((s - 1.12) / 0.8);
      const curScale = 1 + (targetScale - 1) * expand;
      const curY = dotTargetOffsetY * Math.max(slide, expand);

      // Phase 4: quiet dissolution revealing live WebGL black hole & UI (1.92 -> 3.05s)
      const dissolve = easeInOutCubic((s - 1.92) / 1.05);

      if (logoRef.current) {
        logoRef.current.style.opacity = String(logoIn * (1 - dissolve));
        logoRef.current.style.transform = `translate3d(${dotShiftX * slide}px, ${curY}px, 0)`;
      }
      if (wordRef.current) {
        wordRef.current.style.opacity = String(wordFade);
        wordRef.current.style.transform = `translate3d(${-slide * 14}px, 0, 0)`;
      }
      if (dotRef.current) {
        dotRef.current.style.transform = `scale(${curScale.toFixed(4)})`;
        const ringGlow = clamp((s - 1.14) / 0.38) * (1 - dissolve * 0.4);
        if (theme === 'dark') {
          // On dark obsidian bg, core stays pure black with luminous silver-white horizon edge
          dotRef.current.style.boxShadow = `0 0 0 ${Math.max(0.5, 2.2 / Math.max(1, curScale * 0.14))}px rgba(247,246,243,${(0.75 + ringGlow * 0.25).toFixed(3)}), 0 0 ${Math.round(18 + ringGlow * 28)}px rgba(247,246,243,${(0.28 * ringGlow).toFixed(3)})`;
        } else {
          // On light warm white bg, pure obsidian dot blooms with subtle bright photon edge
          dotRef.current.style.boxShadow = `0 0 0 ${Math.max(0.5, 2.0 / Math.max(1, curScale * 0.14))}px rgba(247,246,243,${(ringGlow * 0.9).toFixed(3)}), 0 0 ${Math.round(14 + ringGlow * 26)}px rgba(10,10,12,${(0.18 * ringGlow).toFixed(3)})`;
        }
      }
      if (ringRef.current) {
        const ringP = clamp((s - 1.14) / 0.95);
        const ringScale = 0.25 + easeOutCubic(ringP) * 1.15;
        const ringAlpha = ringP > 0 ? Math.sin(ringP * Math.PI) * 0.35 : 0;
        ringRef.current.style.opacity = String(ringAlpha);
        ringRef.current.style.transform = `translate(-50%, -50%) translateY(${dotTargetOffsetY}px) scale(${ringScale.toFixed(4)})`;
      }
      if (backdropRef.current) {
        backdropRef.current.style.opacity = String(1 - dissolve);
      }

      if (elapsed >= TOTAL_MS) {
        setDone(true);
        onCompleteRef.current();
        return;
      }
      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [theme]);

  if (done) return null;

  const isDark = theme === 'dark';

  return (
    <div
      onClick={() => {
        if (!soundPlayedRef.current) {
          soundPlayedRef.current = true;
          playStartupSound(volumeRef.current);
        }
        setDone(true);
        onCompleteRef.current();
      }}
      className="fixed inset-0 z-[9999] flex cursor-pointer select-none items-center justify-center overflow-hidden"
      aria-label="Запуск Unison"
    >
      {/* Solid theme backdrop that fades away quietly to reveal the live WebGL cosmos */}
      <div
        ref={backdropRef}
        className="pointer-events-none absolute inset-0"
        style={{ backgroundColor: isDark ? '#0a0a0c' : '#f7f6f3' }}
      />

      {/* Delicate expanding shockwave ring synced to the chime bloom */}
      <div
        ref={ringRef}
        className="pointer-events-none absolute left-1/2 top-1/2 rounded-full opacity-0"
        style={{
          width: 'min(92vw, 92vh)',
          height: 'min(92vw, 92vh)',
          border: `1px solid ${isDark ? 'rgba(247,246,243,0.45)' : 'rgba(10,10,12,0.22)'}`,
        }}
      />

      {/* Logo wrapper whose black/obsidian dot slides to center and becomes the black hole */}
      <div
        ref={logoRef}
        className="pointer-events-none relative flex items-center gap-4 opacity-0 will-change-transform"
        style={{ color: isDark ? '#f7f6f3' : '#0a0a0c' }}
      >
        <span
          ref={dotRef}
          className="inline-block h-4 w-4 shrink-0 rounded-full will-change-transform"
          style={{
            backgroundColor: isDark ? '#050507' : '#0a0a0c',
            border: isDark ? '1.5px solid rgba(247,246,243,0.88)' : 'none',
          }}
        />
        <span
          ref={wordRef}
          className="text-2xl font-extrabold uppercase tracking-[0.28em] will-change-[transform,opacity] sm:text-3xl"
        >
          Unison
        </span>
      </div>
    </div>
  );
}
