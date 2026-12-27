import { useEffect, useRef, useState } from 'react';
import type { ProviderId, WaveSourceId } from '../types';
import { ProviderIcon } from './ProviderBadge';

const WAVE_SOURCES: Array<{ id: WaveSourceId; label: string }> = [
  { id: 'yandex', label: 'Моя волна' },
  { id: 'mix', label: 'Микс Unison' },
  { id: 'vk', label: 'VK Микс' },
  { id: 'spotify', label: 'Spotify' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'soundcloud', label: 'SoundCloud' },
];

// Lower arc strictly INSIDE the black hole event horizon core
const ARC_ANGLES_DEG = [154, 128, 102, 78, 52, 26];

interface VortexParticle {
  kind: 'viscous' | 'fast';
  angle: number;
  r: number; // normalized [0..1] of core radius
  speedR: number;
  angSpeed: number;
  thick: number;
  alpha: number;
  seed: number;
  wait: number; // stagger delay for fast darts so they arrive in organic bursts
}

interface GlyphMeasure {
  char: string;
  offsetS: number; // arc offset from center in px
  normIdx: number; // 0..1 from first to last letter
}

function makeViscousParticle(randomStart = false): VortexParticle {
  return {
    kind: 'viscous',
    angle: Math.random() * Math.PI * 2,
    r: randomStart ? 0.14 + Math.random() * 0.84 : 0.9 + Math.random() * 0.1,
    speedR: 0.042 + Math.random() * 0.048, // slow, heavy, syrupy pull
    angSpeed: 0.24 + Math.random() * 0.18,
    thick: 1.5 + Math.random() * 1.45,
    alpha: 0.09 + Math.random() * 0.14,
    seed: Math.random(),
    wait: 0,
  };
}

function makeFastParticle(randomStart = false): VortexParticle {
  return {
    kind: 'fast',
    angle: Math.random() * Math.PI * 2,
    r: randomStart ? 0.18 + Math.random() * 0.8 : 0.93 + Math.random() * 0.07,
    speedR: 0.42 + Math.random() * 0.4, // brisk, sharp plunge into the core
    angSpeed: 0.85 + Math.random() * 0.95,
    thick: 0.55 + Math.random() * 0.45,
    alpha: 0.36 + Math.random() * 0.46,
    seed: Math.random(),
    wait: randomStart ? Math.random() * 1.2 : 0.15 + Math.random() * 1.4,
  };
}

function measureCurvedLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontPx: number,
): GlyphMeasure[] {
  ctx.font = `500 ${fontPx}px "Golos Text", system-ui, sans-serif`;
  const tracking = Math.max(1.4, fontPx * 0.09);
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalLen =
    widths.reduce((sum, w) => sum + w, 0) + Math.max(0, chars.length - 1) * tracking;
  let cursor = -totalLen * 0.5;
  const denom = Math.max(1, chars.length - 1);
  return chars.map((char, i) => {
    const w = widths[i];
    const offsetS = cursor + w * 0.5;
    cursor += w + tracking;
    return {
      char,
      offsetS,
      normIdx: i / denom,
    };
  });
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Dual-canvas in-core renderer:
 * 1) Bottom canvas (`particlesRef`): destination-out trail decay for ultra-viscous
 *    slow ribbons + fast darting streaks plunging through them. Zero pulsing rings.
 * 2) Top canvas (`textRef`): crisp Retina curved "Моя волна" label very slowly
 *    corkscrewing inward into the singularity in an endless overlapping cycle.
 */
function CoreVortexCanvas({
  diameter,
  label,
  active,
  loading,
}: {
  diameter: number;
  label: string;
  active: boolean;
  loading: boolean;
}) {
  const particlesCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    active,
    loading,
    label,
    intensity: 0,
    spiralPhase: 0.14, // continuous 0..1 corkscrew cycle
    firstCycleDone: false,
    labelSwitchFade: 1,
  });
  const particlesRef = useRef<VortexParticle[]>([]);
  const layoutRef = useRef<{ label: string; fontPx: number; glyphs: GlyphMeasure[] }>({
    label: '',
    fontPx: 0,
    glyphs: [],
  });

  useEffect(() => {
    stateRef.current.active = active;
    stateRef.current.loading = loading;
  }, [active, loading]);

  useEffect(() => {
    if (stateRef.current.label !== label) {
      stateRef.current.label = label;
      // Start fresh near top arc on platform switch so new name appears right away
      stateRef.current.spiralPhase = 0.14;
      stateRef.current.firstCycleDone = false;
      stateRef.current.labelSwitchFade = 0;
    }
  }, [label]);

  useEffect(() => {
    const pCanvas = particlesCanvasRef.current;
    const tCanvas = textCanvasRef.current;
    if (!pCanvas || !tCanvas) return;
    const pCtx = pCanvas.getContext('2d');
    const tCtx = tCanvas.getContext('2d');
    if (!pCtx || !tCtx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(diameter * dpr));
    pCanvas.width = pw;
    pCanvas.height = pw;
    tCanvas.width = pw;
    tCanvas.height = pw;
    pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (particlesRef.current.length === 0) {
      particlesRef.current = [
        ...Array.from({ length: 78 }, () => makeViscousParticle(true)),
        ...Array.from({ length: 44 }, () => makeFastParticle(true)),
      ];
    }

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let lastTs = performance.now();

    const draw = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      const s = stateRef.current;
      const engaged = s.active || s.loading;
      const target = engaged ? 1 : 0;
      s.intensity += (target - s.intensity) * Math.min(1, dt * (target > s.intensity ? 5.5 : 3.0));
      s.labelSwitchFade = Math.min(1, s.labelSwitchFade + dt * 4.0);

      // Slow viscous trail decay keeps canvas completely transparent over BlackHoleCanvas
      pCtx.save();
      pCtx.globalCompositeOperation = 'destination-out';
      pCtx.fillStyle = engaged ? 'rgba(0, 0, 0, 0.135)' : 'rgba(0, 0, 0, 0.35)';
      pCtx.fillRect(0, 0, diameter, diameter);
      pCtx.restore();

      tCtx.clearRect(0, 0, diameter, diameter);

      if (s.intensity < 0.01) {
        pCtx.clearRect(0, 0, diameter, diameter);
        s.spiralPhase = 0.14;
        s.firstCycleDone = false;
        rafId = requestAnimationFrame(draw);
        return;
      }

      const cx = diameter * 0.5;
      const cy = diameter * 0.5;
      const maxR = diameter * 0.5;
      const loadingBoost = s.loading ? 1.55 : 1.0;

      // Subtle deepening gravity well in the center (static, no pulsing ring)
      const vig = pCtx.createRadialGradient(cx, cy, maxR * 0.01, cx, cy, maxR * 0.92);
      vig.addColorStop(0, `rgba(0, 0, 0, ${(0.24 * s.intensity).toFixed(3)})`);
      vig.addColorStop(0.55, `rgba(0, 0, 0, ${(0.06 * s.intensity).toFixed(3)})`);
      vig.addColorStop(1, 'rgba(0, 0, 0, 0)');
      pCtx.fillStyle = vig;
      pCtx.beginPath();
      pCtx.arc(cx, cy, maxR, 0, Math.PI * 2);
      pCtx.fill();

      // Dual-population particles: thick slow viscous wisps + crisp fast plunging streaks
      const list = particlesRef.current;
      for (let i = 0; i < list.length; i++) {
        const pt = list[i];
        if (pt.wait > 0) {
          pt.wait -= dt;
          continue;
        }

        if (!reduceMotion) {
          if (pt.kind === 'viscous') {
            // Very slow heavy honey-like swirl gently creeping inward
            const accel = 0.6 + Math.pow(Math.max(0, 1 - pt.r), 1.8) * 1.15;
            pt.r -= pt.speedR * accel * loadingBoost * dt;
            pt.angle += (pt.angSpeed / Math.max(0.28, pt.r * 0.9 + 0.25)) * 0.68 * loadingBoost * dt;
            if (pt.r <= 0.06) {
              list[i] = makeViscousParticle(false);
              continue;
            }
          } else {
            // Fast razor darts whipping rapidly straight into the dark center
            const accel = 0.35 + Math.pow(Math.max(0, 1 - pt.r), 1.95) * 4.8;
            pt.r -= pt.speedR * accel * loadingBoost * dt;
            pt.angle += (pt.angSpeed / Math.max(0.16, pt.r * pt.r + 0.14)) * 0.45 * loadingBoost * dt;
            if (pt.r <= 0.05) {
              list[i] = makeFastParticle(false);
              continue;
            }
          }
        }

        const rimFade = Math.min(1, (1 - pt.r) / 0.14);
        const coreFade = Math.min(1, (pt.r - 0.04) / 0.2);
        const a = pt.alpha * rimFade * coreFade * s.intensity;
        if (a <= 0.008) continue;

        const rr = pt.r * maxR;
        const x1 = cx + Math.cos(pt.angle) * rr;
        const y1 = cy + Math.sin(pt.angle) * rr;

        if (pt.kind === 'viscous') {
          // Soft thick curved viscous smear
          const segLen = 5.5 + (1 - pt.r) * 8.0;
          const tailR = Math.min(maxR, rr + segLen * 0.28);
          const tailAng = pt.angle - segLen / Math.max(22, rr * 0.95);
          const x0 = cx + Math.cos(tailAng) * tailR;
          const y0 = cy + Math.sin(tailAng) * tailR;

          pCtx.strokeStyle = `rgba(247, 246, 243, ${a.toFixed(3)})`;
          pCtx.lineWidth = pt.thick * (0.6 + pt.r * 0.6);
          pCtx.lineCap = 'round';
          pCtx.beginPath();
          pCtx.moveTo(x0, y0);
          pCtx.lineTo(x1, y1);
          pCtx.stroke();
        } else {
          // Crisp bright fast streak plunging into the singularity
          const segLen = (4.5 + Math.pow(1 - pt.r, 1.45) * 26.0) * (0.8 + pt.thick * 0.45);
          const tailR = Math.min(maxR, rr + segLen * 0.78);
          const tailAng = pt.angle - segLen / Math.max(20, rr * 1.4);
          const x0 = cx + Math.cos(tailAng) * tailR;
          const y0 = cy + Math.sin(tailAng) * tailR;

          pCtx.strokeStyle = `rgba(247, 246, 243, ${a.toFixed(3)})`;
          pCtx.lineWidth = pt.thick * (0.55 + pt.r * 0.55);
          pCtx.lineCap = 'round';
          pCtx.beginPath();
          pCtx.moveTo(x0, y0);
          pCtx.lineTo(x1, y1);
          pCtx.stroke();
        }
      }

      // Crisp larger curved label ("Моя волна") very slowly corkscrewing into the black hole
      const fontPx = Math.max(17, Math.min(25, Math.round(maxR * 0.135 * 2) / 2));
      if (layoutRef.current.label !== s.label || layoutRef.current.fontPx !== fontPx) {
        layoutRef.current = {
          label: s.label,
          fontPx,
          glyphs: measureCurvedLabel(tCtx, s.label, fontPx),
        };
      }

      const glyphs = layoutRef.current.glyphs;
      const baseTextR = maxR * 0.71;

      if (!reduceMotion && engaged) {
        // Very slow, hypnotic 13-second corkscrew cycle (slightly quicker while loading)
        const cycleDuration = s.loading ? 7.5 : 13.0;
        const nextPhase = s.spiralPhase + dt / cycleDuration;
        if (nextPhase >= 1) s.firstCycleDone = true;
        s.spiralPhase = nextPhase % 1;
      }

      tCtx.font = `500 ${fontPx}px "Golos Text", system-ui, sans-serif`;
      tCtx.textAlign = 'center';
      tCtx.textBaseline = 'middle';

      const drawSpiralWord = (phase: number, globalAlpha: number) => {
        if (globalAlpha <= 0.01) return;
        // Fade in cleanly at outer top arc, linger crystal-clear while slowly twisting in, dissolve deep in core
        const fadeIn = smoothstep(0.0, 0.16, phase);
        const fadeOut = 1 - smoothstep(0.46, 0.84, phase);
        const wordAlpha = fadeIn * fadeOut * globalAlpha;
        if (wordAlpha <= 0.01) return;

        // Viscous-then-faster corkscrew curve
        const pull = Math.pow(phase, 1.85);
        const angDrift = Math.pow(phase, 1.45) * 0.95; // ~54° slow clockwise screw-in over the cycle
        const scaleBase = Math.max(0.32, 1 - pull * 0.68);

        for (let i = 0; i < glyphs.length; i++) {
          const g = glyphs[i];
          if (!g.char.trim()) continue;

          // Leading end of the word curls slightly deeper into the vortex first (ribbon-down-a-drain feel)
          const leadLag = g.normIdx * 0.095 * (0.35 + phase * 0.95);
          const localPhase = Math.min(1, phase + leadLag * 0.65);
          const localPull = Math.pow(localPhase, 1.9);

          const rr = baseTextR * (1 - localPull * 0.78);
          const ang = -Math.PI * 0.5 + (g.offsetS / baseTextR) * (1 + localPull * 0.22) + angDrift;
          const x = cx + Math.cos(ang) * rr;
          const y = cy + Math.sin(ang) * rr;

          // Gentle inward elongation (subtle viscous stretch, stays super readable)
          const sx = scaleBase * (1 - localPull * 0.12);
          const sy = scaleBase * (1 + Math.sin(localPhase * Math.PI) * 0.16);

          // Tiny extra fade per leading letter as it dips into the pitch-black center
          const letterFade = 1 - smoothstep(0.76, 1.0, localPhase);
          const a = wordAlpha * letterFade * 0.94;
          if (a <= 0.01) continue;

          tCtx.save();
          tCtx.translate(x, y);
          // Slight forward tilt into the spiral direction as it gets pulled down
          tCtx.rotate(ang + Math.PI * 0.5 + localPull * 0.18);
          tCtx.scale(sx, sy);
          tCtx.shadowColor = 'rgba(0, 0, 0, 0.95)';
          tCtx.shadowBlur = 12;
          tCtx.fillStyle = `rgba(247, 246, 243, ${a.toFixed(3)})`;
          tCtx.fillText(g.char, 0, 0);
          tCtx.restore();
        }
      };

      const wordBaseAlpha = s.intensity * s.labelSwitchFade;
      if (reduceMotion) {
        drawSpiralWord(0.18, wordBaseAlpha);
      } else {
        // Perfectly seamless C¹-continuous dual cycle offset by exactly 0.5
        drawSpiralWord(s.spiralPhase, wordBaseAlpha);
        const p2 = (s.spiralPhase + 0.5) % 1;
        if (s.firstCycleDone || s.spiralPhase >= 0.5) {
          drawSpiralWord(p2, wordBaseAlpha);
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [diameter]);

  return (
    <>
      <canvas
        ref={particlesCanvasRef}
        style={{ width: diameter, height: diameter }}
        className="pointer-events-none absolute inset-0 rounded-full"
      />
      <canvas
        ref={textCanvasRef}
        style={{ width: diameter, height: diameter }}
        className="pointer-events-none absolute inset-0 rounded-full"
      />
    </>
  );
}

interface BlackHoleLauncherProps {
  selectedSource: WaveSourceId;
  activeWaveSource: WaveSourceId | null;
  connectedProviders: ProviderId[];
  isPlaying: boolean;
  loading: boolean;
  onSelectSource: (src: WaveSourceId) => void;
  onLaunch: (src: WaveSourceId) => void;
}

/**
 * Invisible interactive hit zone perfectly aligned to BlackHoleCanvas's exact
 * locked geometry (holeR = 0.22 * min(W, H), center = (W/2, H/2 - 0.01*min(W, H))).
 * On hover, a viscous dark vortex with fast plunging streaks slowly screws the
 * large curved label inward into the obsidian core, with platform icons on the lower arc.
 */
export function BlackHoleLauncher({
  selectedSource,
  activeWaveSource,
  connectedProviders,
  isPlaying,
  loading,
  onSelectSource,
  onLaunch,
}: BlackHoleLauncherProps) {
  const [geom, setGeom] = useState(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' ? window.innerHeight : 780;
    const m = Math.min(w, h);
    return { cx: w * 0.5, cy: h * 0.5 - 0.01 * m, r: 0.22 * m };
  });
  const [hovered, setHovered] = useState(false);
  const [rippleSeq, setRippleSeq] = useState(0);

  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const m = Math.min(w, h);
      setGeom({ cx: w * 0.5, cy: h * 0.5 - 0.01 * m, r: 0.22 * m });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const currentMeta = WAVE_SOURCES.find((s) => s.id === selectedSource) ?? WAVE_SOURCES[0];
  const isCurrentWavePlaying = activeWaveSource === selectedSource && isPlaying;
  const diameter = Math.round(geom.r * 2);
  const orbitR = geom.r * 0.72;
  const iconBtnSize = Math.max(24, Math.min(32, Math.round(geom.r * 0.185)));
  const statusWhisper = loading ? 'подбираем…' : isCurrentWavePlaying ? 'пауза' : '';

  const handleCoreClick = () => {
    setRippleSeq((s) => s + 1);
    onLaunch(selectedSource);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
      {/* Expanding monochrome gravitational ripple rings centered on the exact horizon */}
      {rippleSeq > 0 && (
        <div
          key={`ripple-${rippleSeq}`}
          className="pointer-events-none fixed"
          style={{ left: geom.cx, top: geom.cy, width: 0, height: 0 }}
        >
          <span
            className="bh-ripple-1 absolute left-0 top-0 block rounded-full border border-ink"
            style={{ width: diameter, height: diameter }}
          />
          <span
            className="bh-ripple-2 absolute left-0 top-0 block rounded-full border border-ink"
            style={{ width: diameter, height: diameter }}
          />
        </div>
      )}

      {/* Exact circular core hit zone (nothing ever extends past the black rim) */}
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          left: geom.cx - geom.r,
          top: geom.cy - geom.r,
          width: diameter,
          height: diameter,
        }}
        className={`pointer-events-auto fixed flex items-center justify-center overflow-hidden rounded-full ${
          rippleSeq > 0 ? 'bh-breathe' : ''
        }`}
      >
        <CoreVortexCanvas
          diameter={diameter}
          label={currentMeta.label}
          active={hovered}
          loading={loading}
        />

        {/* Full-core click surface */}
        <button
          type="button"
          onClick={handleCoreClick}
          aria-label={isCurrentWavePlaying ? `Пауза: ${currentMeta.label}` : `Запустить: ${currentMeta.label}`}
          title={isCurrentWavePlaying ? `Пауза: ${currentMeta.label}` : currentMeta.label}
          className="absolute inset-0 z-10 flex cursor-pointer flex-col items-center justify-center rounded-full bg-transparent text-[#f7f6f3] focus:outline-none"
        >
          {statusWhisper ? (
            <span
              className={`mt-14 text-[10px] font-normal tracking-[0.04em] text-[#f7f6f3]/50 transition-opacity duration-300 ${
                hovered || loading ? 'opacity-100' : 'opacity-0'
              }`}
              style={{ textShadow: '0 1px 10px rgba(0, 0, 0, 0.92)' }}
            >
              {statusWhisper}
            </span>
          ) : null}
        </button>

        {/* Orbital arc of platform icons STRICTLY INSIDE the lower dome of the core */}
        {WAVE_SOURCES.map((src, i) => {
          const rad = (ARC_ANGLES_DEG[i] * Math.PI) / 180;
          const ox = Math.cos(rad) * orbitR;
          const oy = Math.sin(rad) * orbitR;
          const isActive = selectedSource === src.id;
          const isAuthNeeded = src.id === 'spotify' || src.id === 'vk';
          const isConnected =
            !isAuthNeeded || connectedProviders.includes(src.id as ProviderId);
          const tooltip = isConnected
            ? src.label
            : `${src.label} — подключите аккаунт`;

          return (
            <button
              key={src.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectSource(src.id);
              }}
              aria-pressed={isActive}
              aria-label={tooltip}
              title={tooltip}
              style={{
                width: iconBtnSize,
                height: iconBtnSize,
                left: '50%',
                top: '50%',
                marginLeft: -iconBtnSize / 2,
                marginTop: -iconBtnSize / 2,
                transform: hovered
                  ? `translate(${ox.toFixed(1)}px, ${oy.toFixed(1)}px) scale(1)`
                  : 'translate(0px, 0px) scale(0.35)',
                opacity: hovered ? (isConnected ? 1 : 0.38) : 0,
                transitionDelay: hovered ? `${i * 28}ms` : '0ms',
              }}
              className={`absolute z-20 flex items-center justify-center rounded-full transition-all duration-300 ease-out focus:outline-none ${
                isActive
                  ? 'bg-[#f7f6f3] text-[#0a0a0c]'
                  : 'border border-white/15 bg-black/35 text-[#f7f6f3]/75 backdrop-blur-sm hover:border-white/45 hover:bg-white/15 hover:text-[#f7f6f3]'
              } ${hovered ? 'pointer-events-auto' : 'pointer-events-none'}`}
            >
              {src.id === 'mix' ? (
                <span className={`h-2 w-2 rounded-full ${isActive ? 'bg-[#0a0a0c]' : 'bg-current'}`} />
              ) : (
                <ProviderIcon provider={src.id} className="h-3.5 w-3.5" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
