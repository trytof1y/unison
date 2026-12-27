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
  wait: number;
}

interface GlyphMeasure {
  char: string;
  offsetS: number; // arc offset from center in px
  normIdx: number; // 0..1 from first to last letter
}

interface LensingArc {
  angle: number;
  r: number;
  span: number;
  speed: number;
  wobbleSeed: number;
  alpha: number;
}

function makeViscousParticle(randomStart = false): VortexParticle {
  return {
    kind: 'viscous',
    angle: Math.random() * Math.PI * 2,
    r: randomStart ? 0.2 + Math.random() * 0.78 : 0.91 + Math.random() * 0.09,
    speedR: 0.032 + Math.random() * 0.036, // heavy, slow, brooding drag
    angSpeed: 0.2 + Math.random() * 0.14,
    thick: 1.5 + Math.random() * 1.45,
    alpha: 0.055 + Math.random() * 0.075, // softly dimmed
    seed: Math.random(),
    wait: 0,
  };
}

function makeFastParticle(randomStart = false): VortexParticle {
  return {
    kind: 'fast',
    angle: Math.random() * Math.PI * 2,
    r: randomStart ? 0.22 + Math.random() * 0.76 : 0.93 + Math.random() * 0.07,
    speedR: 0.42 + Math.random() * 0.38, // quick sharp plunge into the abyss
    angSpeed: 0.8 + Math.random() * 0.9,
    thick: 0.55 + Math.random() * 0.45,
    alpha: 0.18 + Math.random() * 0.26, // restrained, atmospheric
    seed: Math.random(),
    wait: randomStart ? Math.random() * 1.2 : 0.18 + Math.random() * 1.5,
  };
}

function makeLensingArcs(): LensingArc[] {
  return Array.from({ length: 6 }, (_, i) => ({
    angle: (i / 6) * Math.PI * 2,
    r: 0.28 + (i % 3) * 0.16,
    span: 0.68 + (i % 2) * 0.42,
    speed: (0.12 + (i % 3) * 0.05) * (i % 2 === 0 ? 1 : 0.72),
    wobbleSeed: i * 1.9 + 0.4,
    alpha: 0.03 + (i % 3) * 0.012,
  }));
}

/**
 * Restrained ~85% monochrome with a barely-there relativistic Doppler whisper:
 * approaching left leans cool ash-blue; receding right leans muted warm stone-amber.
 */
function dopplerRgba(angle: number, rNorm: number, alpha: number): string {
  const shift = Math.cos(angle);
  const depth = Math.min(1, Math.max(0, (0.88 - rNorm) / 0.68));
  const amt = depth * 0.18;

  let r = 238;
  let g = 236;
  let b = 232;

  if (shift < 0) {
    const k = -shift * amt;
    r = Math.round(r - k * 42);
    g = Math.round(g - k * 14);
    b = Math.round(b + k * 14);
  } else {
    const k = shift * amt;
    r = Math.round(r + k * 10);
    g = Math.round(g - k * 44);
    b = Math.round(b - k * 76);
  }

  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

function getAppFontFamily(): string {
  return '"Golos Text", "Segoe UI", system-ui, sans-serif';
}

function measureCurvedLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontPx: number,
  fontFamily: string,
): GlyphMeasure[] {
  ctx.font = `600 ${fontPx}px ${fontFamily}`;
  const tracking = Math.max(2.0, fontPx * 0.095);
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
 * Dual-canvas subdued event horizon renderer:
 * 1) Bottom canvas: brooding viscous trail decay, dimmed dual-speed particles with a
 *    subtle desaturated Doppler tint, bent spacetime lensing arcs, and a deep singularity.
 * 2) Top canvas: larger ALL-CAPS Golos Text curved along the top dome whose TOP edge
 *    stays nearly pinned in place while its BOTTOM edge stretches & shears dramatically
 *    clockwise into the black hole abyss over a slow 24-second hypnotic cycle.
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
  const upperLabel = label.toUpperCase();

  const stateRef = useRef({
    active,
    loading,
    label: upperLabel,
    intensity: 0,
    spiralPhase: 0.1,
    labelSwitchFade: 1,
    clock: 0,
    fontVersion: 0,
  });
  const particlesRef = useRef<VortexParticle[]>([]);
  const arcsRef = useRef<LensingArc[]>([]);
  const layoutRef = useRef<{
    label: string;
    fontPx: number;
    fontVersion: number;
    glyphs: GlyphMeasure[];
  }>({
    label: '',
    fontPx: 0,
    fontVersion: -1,
    glyphs: [],
  });

  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts) return;
    let cancelled = false;
    const bump = () => {
      if (!cancelled) stateRef.current.fontVersion += 1;
    };
    void document.fonts.load(`600 26px "Golos Text"`).then(bump).catch(() => undefined);
    void document.fonts.ready.then(bump).catch(() => undefined);
    document.fonts.addEventListener?.('loadingdone', bump);
    return () => {
      cancelled = true;
      document.fonts.removeEventListener?.('loadingdone', bump);
    };
  }, []);

  useEffect(() => {
    stateRef.current.active = active;
    stateRef.current.loading = loading;
  }, [active, loading]);

  useEffect(() => {
    if (stateRef.current.label !== upperLabel) {
      stateRef.current.label = upperLabel;
      stateRef.current.spiralPhase = 0.08;
      stateRef.current.labelSwitchFade = 0;
    }
  }, [upperLabel]);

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
        ...Array.from({ length: 82 }, () => makeViscousParticle(true)),
        ...Array.from({ length: 44 }, () => makeFastParticle(true)),
      ];
    }
    if (arcsRef.current.length === 0) {
      arcsRef.current = makeLensingArcs();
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
      s.intensity += (target - s.intensity) * Math.min(1, dt * (target > s.intensity ? 4.8 : 2.6));
      s.labelSwitchFade = Math.min(1, s.labelSwitchFade + dt * 3.8);
      s.clock += dt;

      // Very viscous dark trail decay
      pCtx.save();
      pCtx.globalCompositeOperation = 'destination-out';
      pCtx.fillStyle = engaged ? 'rgba(0, 0, 0, 0.11)' : 'rgba(0, 0, 0, 0.34)';
      pCtx.fillRect(0, 0, diameter, diameter);
      pCtx.restore();

      tCtx.clearRect(0, 0, diameter, diameter);

      if (s.intensity < 0.01) {
        pCtx.clearRect(0, 0, diameter, diameter);
        s.spiralPhase = 0.08;
        rafId = requestAnimationFrame(draw);
        return;
      }

      const cx = diameter * 0.5;
      const cy = diameter * 0.5;
      const maxR = diameter * 0.5;
      const pitR = maxR * 0.21;
      const loadingBoost = s.loading ? 1.5 : 1.0;

      // 1. Subdued desaturated Doppler atmosphere (barely-there cool ash / warm stone)
      const leftGlow = pCtx.createRadialGradient(
        cx - pitR * 1.1,
        cy,
        pitR * 0.1,
        cx - pitR * 0.6,
        cy,
        maxR * 0.85,
      );
      leftGlow.addColorStop(0, `rgba(170, 192, 224, ${(0.036 * s.intensity).toFixed(3)})`);
      leftGlow.addColorStop(0.6, `rgba(130, 148, 178, ${(0.012 * s.intensity).toFixed(3)})`);
      leftGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      pCtx.fillStyle = leftGlow;
      pCtx.beginPath();
      pCtx.arc(cx, cy, maxR, 0, Math.PI * 2);
      pCtx.fill();

      const rightGlow = pCtx.createRadialGradient(
        cx + pitR * 1.1,
        cy,
        pitR * 0.1,
        cx + pitR * 0.6,
        cy,
        maxR * 0.85,
      );
      rightGlow.addColorStop(0, `rgba(222, 168, 128, ${(0.036 * s.intensity).toFixed(3)})`);
      rightGlow.addColorStop(0.6, `rgba(168, 118, 92, ${(0.012 * s.intensity).toFixed(3)})`);
      rightGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      pCtx.fillStyle = rightGlow;
      pCtx.beginPath();
      pCtx.arc(cx, cy, maxR, 0, Math.PI * 2);
      pCtx.fill();

      // 2. Whisper-soft spacetime lensing arcs
      if (!reduceMotion) {
        const arcs = arcsRef.current;
        for (let i = 0; i < arcs.length; i++) {
          const arc = arcs[i];
          arc.angle += arc.speed * loadingBoost * dt;
          const wobble = Math.sin(s.clock * 0.8 + arc.wobbleSeed) * 0.025;
          const rr = (arc.r + wobble) * maxR;
          pCtx.strokeStyle = dopplerRgba(arc.angle + arc.span * 0.5, arc.r, arc.alpha * s.intensity);
          pCtx.lineWidth = 0.8 + (1 - arc.r) * 0.9;
          pCtx.beginPath();
          pCtx.arc(cx, cy, rr, arc.angle, arc.angle + arc.span);
          pCtx.stroke();
        }
      }

      // 3. Dimmed dual-population particles: thick slow viscous wisps + crisp fast streaks
      const list = particlesRef.current;
      for (let i = 0; i < list.length; i++) {
        const pt = list[i];
        if (pt.wait > 0) {
          pt.wait -= dt;
          continue;
        }

        if (!reduceMotion) {
          if (pt.kind === 'viscous') {
            const accel = 0.55 + Math.pow(Math.max(0, 1 - pt.r), 1.85) * 1.2;
            pt.r -= pt.speedR * accel * loadingBoost * dt;
            pt.angle += (pt.angSpeed / Math.max(0.26, pt.r * 0.9 + 0.22)) * 0.65 * loadingBoost * dt;
            if (pt.r <= 0.16) {
              list[i] = makeViscousParticle(false);
              continue;
            }
          } else {
            const accel = 0.36 + Math.pow(Math.max(0, 1 - pt.r), 2.0) * 5.0;
            pt.r -= pt.speedR * accel * loadingBoost * dt;
            pt.angle += (pt.angSpeed / Math.max(0.15, pt.r * pt.r + 0.14)) * 0.46 * loadingBoost * dt;
            if (pt.r <= 0.15) {
              list[i] = makeFastParticle(false);
              continue;
            }
          }
        }

        const rimFade = Math.min(1, (1 - pt.r) / 0.13);
        const coreFade = Math.min(1, (pt.r - 0.14) / 0.14);
        const a = pt.alpha * rimFade * coreFade * s.intensity;
        if (a <= 0.006) continue;

        const rr = pt.r * maxR;
        const x1 = cx + Math.cos(pt.angle) * rr;
        const y1 = cy + Math.sin(pt.angle) * rr;

        if (pt.kind === 'viscous') {
          const segLen = 6.5 + (1 - pt.r) * 9.5;
          const tailR = Math.min(maxR, rr + segLen * 0.26);
          const tailAng = pt.angle - segLen / Math.max(22, rr * 0.9);
          const x0 = cx + Math.cos(tailAng) * tailR;
          const y0 = cy + Math.sin(tailAng) * tailR;

          pCtx.strokeStyle = dopplerRgba(pt.angle, pt.r, a);
          pCtx.lineWidth = pt.thick * (0.65 + pt.r * 0.55);
          pCtx.lineCap = 'round';
          pCtx.beginPath();
          pCtx.moveTo(x0, y0);
          pCtx.lineTo(x1, y1);
          pCtx.stroke();
        } else {
          const segLen = (5.0 + Math.pow(1 - pt.r, 1.45) * 26.0) * (0.8 + pt.thick * 0.4);
          const tailR = Math.min(maxR, rr + segLen * 0.8);
          const tailAng = pt.angle - segLen / Math.max(20, rr * 1.4);
          const x0 = cx + Math.cos(tailAng) * tailR;
          const y0 = cy + Math.sin(tailAng) * tailR;

          pCtx.strokeStyle = dopplerRgba(pt.angle, pt.r, a);
          pCtx.lineWidth = pt.thick * (0.55 + pt.r * 0.5);
          pCtx.lineCap = 'round';
          pCtx.beginPath();
          pCtx.moveTo(x0, y0);
          pCtx.lineTo(x1, y1);
          pCtx.stroke();
        }
      }

      // 4. Deep light-trapping central singularity + very faint warped photon lip
      const pitGrad = pCtx.createRadialGradient(cx, cy, pitR * 0.25, cx, cy, pitR * 1.9);
      pitGrad.addColorStop(0, `rgba(0, 0, 0, ${(0.98 * s.intensity).toFixed(3)})`);
      pitGrad.addColorStop(0.55, `rgba(0, 0, 0, ${(0.68 * s.intensity).toFixed(3)})`);
      pitGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      pCtx.fillStyle = pitGrad;
      pCtx.beginPath();
      pCtx.arc(cx, cy, pitR * 1.9, 0, Math.PI * 2);
      pCtx.fill();

      if (!reduceMotion) {
        pCtx.save();
        const segs = 48;
        for (let i = 0; i < segs; i++) {
          const a0 = (i / segs) * Math.PI * 2;
          const a1 = ((i + 1) / segs) * Math.PI * 2;
          const warp =
            1 +
            Math.sin(a0 * 3 + s.clock * 1.0) * 0.045 +
            Math.cos(a0 * 5 - s.clock * 0.72) * 0.025;
          const lr = pitR * 1.04 * warp;
          const shimmer = 0.06 + 0.08 * Math.pow(Math.sin(a0 * 2 - s.clock * 0.9) * 0.5 + 0.5, 2);
          pCtx.strokeStyle = dopplerRgba(a0, 0.22, shimmer * s.intensity);
          pCtx.lineWidth = 0.95;
          pCtx.beginPath();
          pCtx.arc(cx, cy, lr, a0, a1 + 0.02);
          pCtx.stroke();
        }
        pCtx.restore();
      }

      // 5. Soft dark readability cushion behind the lower platform icon arc
      const arcMidY = cy + maxR * 0.69;
      const cushion = tCtx.createRadialGradient(cx, arcMidY, maxR * 0.08, cx, arcMidY, maxR * 0.62);
      cushion.addColorStop(0, `rgba(6, 6, 8, ${(0.62 * s.intensity).toFixed(3)})`);
      cushion.addColorStop(0.65, `rgba(6, 6, 8, ${(0.3 * s.intensity).toFixed(3)})`);
      cushion.addColorStop(1, 'rgba(6, 6, 8, 0)');
      tCtx.fillStyle = cushion;
      tCtx.beginPath();
      tCtx.arc(cx, arcMidY, maxR * 0.62, 0, Math.PI * 2);
      tCtx.fill();

      // 6. Larger ALL-CAPS Golos Text curved at top dome:
      // TOP edge stays nearly pinned in place; BOTTOM edge is heavily stretched & sheared into the abyss!
      const fontFamily = getAppFontFamily();
      const fontPx = Math.max(20, Math.min(29, Math.round(maxR * 0.155 * 2) / 2));
      if (
        layoutRef.current.label !== s.label ||
        layoutRef.current.fontPx !== fontPx ||
        layoutRef.current.fontVersion !== s.fontVersion
      ) {
        layoutRef.current = {
          label: s.label,
          fontPx,
          fontVersion: s.fontVersion,
          glyphs: measureCurvedLabel(tCtx, s.label, fontPx, fontFamily),
        };
      }

      const glyphs = layoutRef.current.glyphs;
      const topAnchorR = maxR * 0.8; // pinned near upper obsidian dome

      if (!reduceMotion && engaged) {
        // Very slow, deliberate 24-second gravitational melt cycle
        const cycleDuration = s.loading ? 12.0 : 24.0;
        s.spiralPhase = (s.spiralPhase + dt / cycleDuration) % 1;
      }

      tCtx.font = `600 ${fontPx}px ${fontFamily}`;
      tCtx.textAlign = 'center';
      tCtx.textBaseline = 'top'; // Pivot right at the TOP of each letter!

      const phase = reduceMotion ? 0.12 : s.spiralPhase;
      const fadeIn = smoothstep(0.0, 0.1, phase);
      const fadeOut = 1 - smoothstep(0.76, 0.94, phase);
      const wordAlpha = fadeIn * fadeOut * s.intensity * s.labelSwitchFade * 0.78;

      if (wordAlpha > 0.008) {
        // Normalized melt progress from 0 (crisp) -> 1 (heavily distorted & swallowed)
        const melt = smoothstep(0.06, 0.92, phase);
        const meltExp = Math.pow(melt, 1.35);

        // Top barely moves: tiny ~5% dip inward and tiny ~10° clockwise creep
        const topDip = maxR * 0.055 * meltExp;
        const topAngDrift = 0.17 * meltExp;

        // Bottom is pulled hard clockwise AND stretched dramatically down toward the singularity!
        const globalShear = meltExp * 2.1;
        const globalStretchY = 1 + Math.pow(melt, 1.28) * 2.45;
        const globalScaleX = 1 - meltExp * 0.2;

        for (let i = 0; i < glyphs.length; i++) {
          const g = glyphs[i];
          if (!g.char.trim()) continue;

          // Right/leading letters melt slightly ahead for a living organic cascade
          const lead = g.normIdx * 0.16 * melt;
          const rTop = topAnchorR - topDip - maxR * 0.018 * lead;
          const ang = -Math.PI * 0.5 + g.offsetS / topAnchorR + topAngDrift + lead * 0.04;
          const x = cx + Math.cos(ang) * rTop;
          const y = cy + Math.sin(ang) * rTop;

          const shear = globalShear + lead * 0.75;
          const stretchY = globalStretchY + lead * 0.85;
          const sx = globalScaleX;

          // Gradient fades bottom of stretched letters smoothly into the dark gravity pit
          const botAlpha = Math.max(0.02, 0.92 - melt * 0.86);
          const grad = tCtx.createLinearGradient(0, 0, 0, fontPx * 0.92);
          grad.addColorStop(0, `rgba(240, 238, 234, ${wordAlpha.toFixed(3)})`);
          grad.addColorStop(0.58, `rgba(232, 230, 226, ${(wordAlpha * (0.45 + botAlpha * 0.45)).toFixed(3)})`);
          grad.addColorStop(1, `rgba(220, 218, 214, ${(wordAlpha * botAlpha).toFixed(3)})`);

          // Subtle desaturated smear lagging slightly behind the stretched bottom edge
          if (melt > 0.18) {
            const smear = (melt - 0.18) * 0.6;
            tCtx.save();
            tCtx.translate(x, y);
            tCtx.rotate(ang + Math.PI * 0.5);
            tCtx.transform(1, 0, shear + 0.18, stretchY * 1.05, 0, 0);
            tCtx.scale(sx, 1);
            tCtx.fillStyle = dopplerRgba(ang, 0.42, wordAlpha * 0.22 * Math.min(1, smear));
            tCtx.fillText(g.char, 0, 0);
            tCtx.restore();
          }

          tCtx.save();
          tCtx.translate(x, y);
          tCtx.rotate(ang + Math.PI * 0.5);
          // Transform anchored at y=0 (top of letter): top stays pinned, bottom tears ahead & down!
          tCtx.transform(1, 0, shear, stretchY, 0, 0);
          tCtx.scale(sx, 1);
          tCtx.shadowColor = 'rgba(0, 0, 0, 0.92)';
          tCtx.shadowBlur = 10;
          tCtx.fillStyle = grad;
          tCtx.fillText(g.char, 0, 0);
          tCtx.restore();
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
 * On hover, a subdued viscous black hole slowly stretches & shears the ALL-CAPS
 * Golos Text label downward into the singularity while its top stays nearly pinned.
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
  const iconBtnSize = Math.max(28, Math.min(36, Math.round(geom.r * 0.21)));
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
              className={`mt-14 rounded-full bg-black/70 px-2.5 py-0.5 text-[10px] font-medium tracking-[0.04em] text-[#f7f6f3]/80 backdrop-blur-sm transition-opacity duration-300 ${
                hovered || loading ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {statusWhisper}
            </span>
          ) : null}
        </button>

        {/* High-contrast orbital arc of platform icons STRICTLY INSIDE the lower dome */}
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
                opacity: hovered ? (isConnected ? 1 : 0.65) : 0,
                transitionDelay: hovered ? `${i * 28}ms` : '0ms',
              }}
              className={`absolute z-20 flex items-center justify-center rounded-full transition-all duration-300 ease-out focus:outline-none ${
                isActive
                  ? 'border border-[#f7f6f3] bg-[#f7f6f3] text-[#0a0a0c] shadow-[0_0_16px_rgba(247,246,243,0.45)]'
                  : 'border border-white/45 bg-[#0a0a0c]/[0.92] text-[#f7f6f3] shadow-[0_2px_12px_rgba(0,0,0,0.92)] hover:border-white/90 hover:bg-[#1a1a20]'
              } ${hovered ? 'pointer-events-auto' : 'pointer-events-none'}`}
            >
              {src.id === 'mix' ? (
                <span className={`h-2.5 w-2.5 rounded-full ${isActive ? 'bg-[#0a0a0c]' : 'bg-current'}`} />
              ) : (
                <ProviderIcon provider={src.id} className="h-4 w-4" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
