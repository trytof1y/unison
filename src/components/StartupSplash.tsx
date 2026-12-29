import { useLayoutEffect, useRef, useState } from 'react';
import { playStartupSound } from '../lib/startupSound';
import { tr } from '../lib/i18n';

interface StartupSplashProps {
  theme: 'light' | 'dark';
  volume: number;
  waitForWindowShown?: boolean;
  onComplete: () => void;
}

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
const easeInOutCubic = (x: number) => {
  const v = clamp(x);
  return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
};
const easeOutQuart = (x: number) => 1 - Math.pow(1 - clamp(x), 4);

/**
 * Ultra-smooth GPU-composited 4-stage Unison startup animation (~4.1s):
 *   Uses ONLY transform + opacity (zero animated boxShadow / blur on scaled layers!)
 *   and clamped dt integration so WebGL shader compilation never skips frames.
 */
export function StartupSplash({
  theme,
  volume,
  waitForWindowShown = false,
  onComplete,
}: StartupSplashProps) {
  // Lock initial theme so async ui_state hydration never restarts or flashes the splash
  const [lockedTheme] = useState<'light' | 'dark'>(theme);
  const logoRef = useRef<HTMLDivElement | null>(null);
  const dotRef = useRef<HTMLSpanElement | null>(null);
  const wordRef = useRef<HTMLSpanElement | null>(null);
  const horizonRef = useRef<HTMLDivElement | null>(null);
  const photonRingRef = useRef<HTMLDivElement | null>(null);
  const shockRingRef = useRef<HTMLDivElement | null>(null);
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

    let raf = 0;
    let bootTimer = 0;
    let cancelled = false;
    let simSec = 0;
    let lastTs = 0;
    let dotShiftX = -68;
    const TOTAL_SEC = 4.15;

    const measure = () => {
      const logoEl = logoRef.current;
      const dotEl = dotRef.current;
      if (!logoEl || !dotEl) return;
      const lr = logoEl.getBoundingClientRect();
      const dr = dotEl.getBoundingClientRect();
      dotShiftX = lr.left + lr.width * 0.5 - (dr.left + dr.width * 0.5);
    };
    measure();

    const frame = (now: number) => {
      if (cancelled) return;
      if (lastTs === 0) lastTs = now;
      // Clamp dt to <= 32ms so initial WebGL/network stalls never jump the timeline forward
      const dt = Math.min(0.032, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      simSec += dt;

      const s = simSec;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const m = Math.min(w, h);
      const mobileScale = w < h ? 1.5 : 1.0;
      const targetDiameter = 2 * 0.22 * m * mobileScale; // Exact match to BlackHoleCanvas
      const offsetY = -0.01 * m * mobileScale; // Exact vertical center match to BlackHoleCanvas
      const baseDotPx = 16;

      // 1. Logo gently appears centered (0.00 -> 0.85s)
      const logoIn = easeOutCubic(s / 0.78);

      // 2. Logo glides left so its dot lands dead-center on the black hole axis (0.85 -> 1.75s)
      const slide = easeInOutCubic((s - 0.85) / 0.88);
      const wordFade = 1 - easeInOutCubic((s - 0.92) / 0.52);

      // Fire signature FL-style chime right when dot locks center and starts expanding
      if (!soundPlayedRef.current && s >= 1.72) {
        soundPlayedRef.current = true;
        playStartupSound(volumeRef.current);
      }

      // 3. Dot expands smoothly to exact black hole radius (1.72 -> 2.88s)
      const expand = easeOutQuart((s - 1.72) / 1.12);
      const startRatio = baseDotPx / Math.max(1, targetDiameter);
      const horizonScale = startRatio + (1 - startRatio) * expand;
      const useExpandedLayer = s >= 1.72;

      // 4. Quiet velvet dissolution revealing the live WebGL black hole & UI (2.82 -> 4.15s)
      const dissolve = easeInOutCubic((s - 2.82) / 1.25);

      if (logoRef.current) {
        logoRef.current.style.opacity = String(useExpandedLayer ? 0 : logoIn);
        logoRef.current.style.transform = `translate3d(${(dotShiftX * slide).toFixed(2)}px, ${(offsetY * slide).toFixed(2)}px, 0)`;
      }
      if (wordRef.current) {
        wordRef.current.style.opacity = String(wordFade);
        wordRef.current.style.transform = `translate3d(${(-slide * 18).toFixed(2)}px, 0, 0)`;
      }
      if (horizonRef.current) {
        horizonRef.current.style.width = `${targetDiameter}px`;
        horizonRef.current.style.height = `${targetDiameter}px`;
        horizonRef.current.style.opacity = String(useExpandedLayer ? 1 - dissolve : 0);
        horizonRef.current.style.transform = `translate3d(-50%, -50%, 0) translate3d(0, ${offsetY.toFixed(2)}px, 0) scale(${horizonScale.toFixed(4)})`;
      }
      if (photonRingRef.current) {
        const ringSize = targetDiameter * 1.035;
        photonRingRef.current.style.width = `${ringSize}px`;
        photonRingRef.current.style.height = `${ringSize}px`;
        const ringFadeIn = easeOutCubic((s - 1.78) / 0.55);
        photonRingRef.current.style.opacity = String(useExpandedLayer ? ringFadeIn * (1 - dissolve) : 0);
        photonRingRef.current.style.transform = `translate3d(-50%, -50%, 0) translate3d(0, ${offsetY.toFixed(2)}px, 0) scale(${(horizonScale * 0.995 + 0.005).toFixed(4)})`;
      }
      if (shockRingRef.current) {
        const sp = clamp((s - 1.76) / 1.45);
        const sScale = 0.28 + easeOutCubic(sp) * 1.15;
        const sAlpha = sp > 0 ? Math.sin(sp * Math.PI) * 0.34 : 0;
        shockRingRef.current.style.opacity = String(sAlpha);
        shockRingRef.current.style.transform = `translate3d(-50%, -50%, 0) translate3d(0, ${offsetY.toFixed(2)}px, 0) scale(${sScale.toFixed(4)})`;
      }
      if (backdropRef.current) {
        backdropRef.current.style.opacity = String(1 - dissolve);
      }

      if (simSec >= TOTAL_SEC) {
        setDone(true);
        onCompleteRef.current();
        return;
      }
      raf = requestAnimationFrame(frame);
    };

    const startClock = () => {
      if (cancelled) return;
      raf = requestAnimationFrame(() => {
        if (cancelled) return;
        measure();
        lastTs = 0;
        raf = requestAnimationFrame(frame);
      });
    };

    let shownHandler: (() => void) | null = null;
    const w = window as Window & { __unisonWindowShown?: boolean };

    if (waitForWindowShown && !w.__unisonWindowShown) {
      let started = false;
      const launchOnce = () => {
        if (started || cancelled) return;
        started = true;
        if (shownHandler) {
          window.removeEventListener('unison-window-shown', shownHandler);
          shownHandler = null;
        }
        window.clearTimeout(bootTimer);
        // Tiny beat after native window reveal so first visible frame stays silky 60fps
        bootTimer = window.setTimeout(startClock, 40);
      };
      shownHandler = launchOnce;
      window.addEventListener('unison-window-shown', launchOnce);
      // Fallback only for plain browser/Android mode; in desktop native shells wait for real window reveal
      const isDesktopNative =
        window.__UNISON_RUNTIME__ !== 'android' && Boolean(window.pywebview?.api?.app_ready);
      bootTimer = window.setTimeout(launchOnce, isDesktopNative ? 15000 : 120);
    } else {
      // Wait briefly so WebGL shaders and initial layout settle before starting the animation clock
      bootTimer = window.setTimeout(startClock, 160);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(bootTimer);
      if (shownHandler) window.removeEventListener('unison-window-shown', shownHandler);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [waitForWindowShown]);

  if (done) return null;

  const isDark = lockedTheme === 'dark';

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
      aria-label={tr('Запуск Unison', 'Launching Unison')}
    >
      {/* Solid theme backdrop fading smoothly to reveal live WebGL cosmos */}
      <div
        ref={backdropRef}
        className="pointer-events-none absolute inset-0 will-change-[opacity]"
        style={{ backgroundColor: isDark ? '#0a0a0c' : '#f7f6f3' }}
      />

      {/* Expanding subtle shockwave ring (transform + opacity only) */}
      <div
        ref={shockRingRef}
        className="pointer-events-none absolute left-1/2 top-1/2 rounded-full opacity-0 will-change-[transform,opacity]"
        style={{
          width: 'min(92vw, 92vh)',
          height: 'min(92vw, 92vh)',
          border: `1px solid ${isDark ? 'rgba(247,246,243,0.48)' : 'rgba(10,10,12,0.22)'}`,
        }}
      />

      {/* Full-resolution black hole sphere layer (scaled down at start, zero raster lag!) */}
      <div
        ref={horizonRef}
        className="pointer-events-none absolute left-1/2 top-1/2 rounded-full opacity-0 will-change-[transform,opacity]"
        style={{ backgroundColor: '#030305' }}
      />

      {/* Crisp luminous photon ring layer (independent of sphere, zero animated box-shadow!) */}
      <div
        ref={photonRingRef}
        className="pointer-events-none absolute left-1/2 top-1/2 rounded-full opacity-0 will-change-[transform,opacity]"
        style={{
          border: isDark ? '2px solid rgba(247,246,243,0.9)' : '1.5px solid rgba(247,246,243,0.92)',
        }}
      />

      {/* Phase 1 & 2 logo: dot slides to exact center of the black hole */}
      <div
        ref={logoRef}
        className="pointer-events-none relative flex items-center gap-4 opacity-0 will-change-[transform,opacity]"
        style={{ color: isDark ? '#f7f6f3' : '#0a0a0c' }}
      >
        <span
          ref={dotRef}
          className="inline-block h-4 w-4 shrink-0 rounded-full"
          style={{
            backgroundColor: isDark ? '#050507' : '#0a0a0c',
            border: isDark ? '1.5px solid rgba(247,246,243,0.88)' : 'none',
          }}
        />
        <span
          ref={wordRef}
          className="text-xl font-extrabold uppercase tracking-[0.24em] will-change-[transform,opacity] sm:text-3xl sm:tracking-[0.28em]"
        >
          Unison
        </span>
      </div>
    </div>
  );
}
