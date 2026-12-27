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
    speedR: 0.036 + Math.random() * 0.042, // thick, heavy, tar-like drag
    angSpeed: 0.22 + Math.random() * 0.16,
    thick: 1.6 + Math.random() * 1.55,
    alpha: 0.1 + Math.random() * 0.15,
    seed: Math.random(),
    wait: 0,
  };
}

function makeFastParticle(randomStart = false): VortexParticle {
  return {
    kind: 'fast',
    angle: Math.random() * Math.PI * 2,
    r: randomStart ? 0.22 + Math.random() * 0.76 : 0.93 + Math.random() * 0.07,
    speedR: 0.44 + Math.random() * 0.42, // sudden rapid plunge into the abyss
    angSpeed: 0.85 + Math.random() * 0.95,
    thick: 0.6 + Math.random() * 0.5,
    alpha: 0.36 + Math.random() * 0.48,
    seed: Math.random(),
    wait: randomStart ? Math.random() * 1.1 : 0.12 + Math.random() * 1.25,
  };
}

function makeLensingArcs(): LensingArc[] {
  return Array.from({ length: 6 }, (_, i) => ({
    angle: (i / 6) * Math.PI * 2,
    r: 0.28 + (i % 3) * 0.16,
    span: 0.7 + (i % 2) * 0.45,
    speed: (0.14 + (i % 3) * 0.06) * (i % 2 === 0 ? 1 : 0.75),
    wobbleSeed: i * 1.9 + 0.4,
    alpha: 0.07 + (i % 3) * 0.025,
  }));
}

/**
 * Blend monochrome alabaster with restrained relativistic Doppler shift:
 * approaching side (cos(ang) < 0) leans cool steel-blue,
 * receding side (cos(ang) > 0) leans warm amber/ember redshift.
 */
function dopplerRgba(angle: number, rNorm: number, alpha: number): string {
  const shift = Math.cos(angle); // -1 left (blueshift) .. +1 right (redshift)
  const depth = Math.min(1, Math.max(0, (0.88 - rNorm) / 0.68)); // stronger near event horizon
  const amt = depth * 0.52;

  let r = 246;
  let g = 244;
  let b = 239;

  if (shift < 0) {
    // Cool relativistic blueshift (left / approaching)
    const k = -shift * amt;
    r = Math.round(r - k * 68);
    g = Math.round(g - k * 24);
    b = Math.round(b + k * 16);
  } else {
    // Warm ember redshift (right / receding)
    const k = shift * amt;
    r = Math.round(r + k * 9);
    g = Math.round(g - k * 82);
    b = Math.round(b - k * 138);
  }

  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

function getAppFontFamily(): string {
  // Always use the exact font selected across the project (Golos Text)
  return '"Golos Text", "Segoe UI", system-ui, sans-serif';
}

function measureCurvedLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontPx: number,
  fontFamily: string,
): GlyphMeasure[] {
  ctx.font = `600 ${fontPx}px ${fontFamily}`;
  const tracking = Math.max(1.6, fontPx * 0.085);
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
 * Dual-canvas in-core event horizon renderer:
 * 1) Bottom canvas: viscous destination-out trail decay, dual-speed particles with subtle
 *    relativistic Doppler color shift, warped spacetime lensing arcs, and a deep
 *    light-trapping central singularity with a trembling thin photon lip.
 * 2) Top canvas: crisp Golos Text curved label with Keplerian differential shear
 *    (letter bottoms drag faster clockwise than letter tops) slowly spiraling into the pit.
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
    spiralPhase: 0.14,
    firstCycleDone: false,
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

  // Explicitly ensure Golos Text is loaded & force canvas glyph re-measurement
  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts) return;
    let cancelled = false;
    const bump = () => {
      if (!cancelled) stateRef.current.fontVersion += 1;
    };
    void document.fonts.load(`600 22px "Golos Text"`).then(bump).catch(() => undefined);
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
    if (stateRef.current.label !== label) {
      stateRef.current.label = label;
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
        ...Array.from({ length: 86 }, () => makeViscousParticle(true)),
        ...Array.from({ length: 50 }, () => makeFastParticle(true)),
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
      s.intensity += (target - s.intensity) * Math.min(1, dt * (target > s.intensity ? 5.2 : 2.8));
      s.labelSwitchFade = Math.min(1, s.labelSwitchFade + dt * 4.0);
      s.clock += dt;

      // Extra-viscous trail decay keeping canvas transparent over BlackHoleCanvas
      pCtx.save();
      pCtx.globalCompositeOperation = 'destination-out';
      pCtx.fillStyle = engaged ? 'rgba(0, 0, 0, 0.115)' : 'rgba(0, 0, 0, 0.34)';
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
      const pitR = maxR * 0.21;
      const loadingBoost = s.loading ? 1.55 : 1.0;

      // 1. Subtle relativistic accretion glow (cool blue approaching left / warm amber receding right)
      const leftGlow = pCtx.createRadialGradient(
        cx - pitR * 1.1,
        cy,
        pitR * 0.1,
        cx - pitR * 0.6,
        cy,
        maxR * 0.85,
      );
      leftGlow.addColorStop(0, `rgba(148, 190, 255, ${(0.095 * s.intensity).toFixed(3)})`);
      leftGlow.addColorStop(0.55, `rgba(110, 145, 210, ${(0.03 * s.intensity).toFixed(3)})`);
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
      rightGlow.addColorStop(0, `rgba(255, 142, 74, ${(0.095 * s.intensity).toFixed(3)})`);
      rightGlow.addColorStop(0.55, `rgba(192, 78, 48, ${(0.03 * s.intensity).toFixed(3)})`);
      rightGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      pCtx.fillStyle = rightGlow;
      pCtx.beginPath();
      pCtx.arc(cx, cy, maxR, 0, Math.PI * 2);
      pCtx.fill();

      // 2. Curved spacetime lensing / gravitational warp arcs
      if (!reduceMotion) {
        const arcs = arcsRef.current;
        for (let i = 0; i < arcs.length; i++) {
          const arc = arcs[i];
          arc.angle += arc.speed * loadingBoost * dt;
          const wobble = Math.sin(s.clock * 0.9 + arc.wobbleSeed) * 0.03;
          const rr = (arc.r + wobble) * maxR;
          pCtx.strokeStyle = dopplerRgba(arc.angle + arc.span * 0.5, arc.r, arc.alpha * s.intensity);
          pCtx.lineWidth = 0.85 + (1 - arc.r) * 1.1;
          pCtx.beginPath();
          pCtx.arc(cx, cy, rr, arc.angle, arc.angle + arc.span);
          pCtx.stroke();
        }
      }

      // 3. Dual-population particles: thick slow viscous wisps + crisp fast plunging streaks
      const list = particlesRef.current;
      for (let i = 0; i < list.length; i++) {
        const pt = list[i];
        if (pt.wait > 0) {
          pt.wait -= dt;
          continue;
        }

        if (!reduceMotion) {
          if (pt.kind === 'viscous') {
            // Very slow heavy syrupy swirl drifting inexorably toward the pit
            const accel = 0.55 + Math.pow(Math.max(0, 1 - pt.r), 1.85) * 1.25;
            pt.r -= pt.speedR * accel * loadingBoost * dt;
            pt.angle += (pt.angSpeed / Math.max(0.26, pt.r * 0.9 + 0.22)) * 0.68 * loadingBoost * dt;
            if (pt.r <= 0.16) {
              list[i] = makeViscousParticle(false);
              continue;
            }
          } else {
            // Crisp bright debris whipping rapidly straight into the event horizon
            const accel = 0.38 + Math.pow(Math.max(0, 1 - pt.r), 2.0) * 5.2;
            pt.r -= pt.speedR * accel * loadingBoost * dt;
            pt.angle += (pt.angSpeed / Math.max(0.15, pt.r * pt.r + 0.14)) * 0.48 * loadingBoost * dt;
            if (pt.r <= 0.15) {
              list[i] = makeFastParticle(false);
              continue;
            }
          }
        }

        const rimFade = Math.min(1, (1 - pt.r) / 0.13);
        const coreFade = Math.min(1, (pt.r - 0.14) / 0.14);
        const a = pt.alpha * rimFade * coreFade * s.intensity;
        if (a <= 0.008) continue;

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
          pCtx.lineWidth = pt.thick * (0.65 + pt.r * 0.6);
          pCtx.lineCap = 'round';
          pCtx.beginPath();
          pCtx.moveTo(x0, y0);
          pCtx.lineTo(x1, y1);
          pCtx.stroke();
        } else {
          const segLen = (5.0 + Math.pow(1 - pt.r, 1.45) * 28.0) * (0.8 + pt.thick * 0.45);
          const tailR = Math.min(maxR, rr + segLen * 0.8);
          const tailAng = pt.angle - segLen / Math.max(20, rr * 1.4);
          const x0 = cx + Math.cos(tailAng) * tailR;
          const y0 = cy + Math.sin(tailAng) * tailR;

          pCtx.strokeStyle = dopplerRgba(pt.angle, pt.r, a);
          pCtx.lineWidth = pt.thick * (0.55 + pt.r * 0.55);
          pCtx.lineCap = 'round';
          pCtx.beginPath();
          pCtx.moveTo(x0, y0);
          pCtx.lineTo(x1, y1);
          pCtx.stroke();
        }
      }

      // 4. Central light-trapping singularity + subtly warped photon lip (no inward pulsing!)
      const pitGrad = pCtx.createRadialGradient(cx, cy, pitR * 0.25, cx, cy, pitR * 1.85);
      pitGrad.addColorStop(0, `rgba(0, 0, 0, ${(0.96 * s.intensity).toFixed(3)})`);
      pitGrad.addColorStop(0.55, `rgba(0, 0, 0, ${(0.62 * s.intensity).toFixed(3)})`);
      pitGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      pCtx.fillStyle = pitGrad;
      pCtx.beginPath();
      pCtx.arc(cx, cy, pitR * 1.85, 0, Math.PI * 2);
      pCtx.fill();

      // Delicate asynchronous photon-ring shimmer along the singularity lip (gravitational warp)
      if (!reduceMotion) {
        pCtx.save();
        const segs = 48;
        for (let i = 0; i < segs; i++) {
          const a0 = (i / segs) * Math.PI * 2;
          const a1 = ((i + 1) / segs) * Math.PI * 2;
          const warp =
            1 +
            Math.sin(a0 * 3 + s.clock * 1.2) * 0.045 +
            Math.cos(a0 * 5 - s.clock * 0.85) * 0.025;
          const lr = pitR * 1.04 * warp;
          const shimmer = 0.14 + 0.14 * Math.pow(Math.sin(a0 * 2 - s.clock * 1.1) * 0.5 + 0.5, 2);
          pCtx.strokeStyle = dopplerRgba(a0, 0.22, shimmer * s.intensity);
          pCtx.lineWidth = 1.05;
          pCtx.beginPath();
          pCtx.arc(cx, cy, lr, a0, a1 + 0.02);
          pCtx.stroke();
        }
        pCtx.restore();
      }

      // 5. Soft dark readability cushion behind the lower platform icon arc
      const arcMidY = cy + maxR * 0.69;
      const cushion = tCtx.createRadialGradient(cx, arcMidY, maxR * 0.08, cx, arcMidY, maxR * 0.62);
      cushion.addColorStop(0, `rgba(6, 6, 8, ${(0.56 * s.intensity).toFixed(3)})`);
      cushion.addColorStop(0.65, `rgba(6, 6, 8, ${(0.28 * s.intensity).toFixed(3)})`);
      cushion.addColorStop(1, 'rgba(6, 6, 8, 0)');
      tCtx.fillStyle = cushion;
      tCtx.beginPath();
      tCtx.arc(cx, arcMidY, maxR * 0.62, 0, Math.PI * 2);
      tCtx.fill();

      // 6. Crisp Golos Text curved label with Keplerian differential shear
      // (top of each letter drags slower; bottom closer to core moves FASTER clockwise!)
      const fontFamily = getAppFontFamily();
      const fontPx = Math.max(18, Math.min(26, Math.round(maxR * 0.14 * 2) / 2));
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
      const baseTextR = maxR * 0.72;

      if (!reduceMotion && engaged) {
        // Very slow, inexorable 18-second corkscrew into the abyss
        const cycleDuration = s.loading ? 9.5 : 18.0;
        const nextPhase = s.spiralPhase + dt / cycleDuration;
        if (nextPhase >= 1) s.firstCycleDone = true;
        s.spiralPhase = nextPhase % 1;
      }

      tCtx.font = `600 ${fontPx}px ${fontFamily}`;
      tCtx.textAlign = 'center';
      tCtx.textBaseline = 'middle';

      const drawShearedSpiralWord = (phase: number, globalAlpha: number) => {
        if (globalAlpha <= 0.01) return;
        const fadeIn = smoothstep(0.0, 0.15, phase);
        const fadeOut = 1 - smoothstep(0.46, 0.84, phase);
        const wordAlpha = fadeIn * fadeOut * globalAlpha;
        if (wordAlpha <= 0.01) return;

        // Very slow inward pull + slow clockwise orbit
        const pull = Math.pow(phase, 1.85);
        const angDrift = Math.pow(phase, 1.55) * 1.15; // ~66° over 18s
        const scaleBase = Math.max(0.32, 1 - pull * 0.68);

        // Differential Keplerian shear: +skewX pushes bottom (+y, toward core) ahead clockwise (+x)!
        const shearBase = 0.05 + Math.pow(phase, 1.32) * 0.92;

        for (let i = 0; i < glyphs.length; i++) {
          const g = glyphs[i];
          if (!g.char.trim()) continue;

          // Leading end of word dips slightly deeper into the vortex first
          const leadLag = g.normIdx * 0.08 * (0.3 + phase * 0.9);
          const localPhase = Math.min(1, phase + leadLag * 0.65);
          const localPull = Math.pow(localPhase, 1.9);

          const rr = baseTextR * (1 - localPull * 0.72);
          const ang = -Math.PI * 0.5 + (g.offsetS / baseTextR) * (1 + localPull * 0.25) + angDrift;
          const x = cx + Math.cos(ang) * rr;
          const y = cy + Math.sin(ang) * rr;

          const letterShear = shearBase + localPull * 0.35;
          const sx = scaleBase * (1 - localPull * 0.08);
          const sy = scaleBase * (1 + Math.sin(localPhase * Math.PI) * 0.2);

          const letterFade = 1 - smoothstep(0.75, 1.0, localPhase);
          const a = wordAlpha * letterFade * 0.95;
          if (a <= 0.01) continue;

          // Subtle relativistic aberration ghost trailing the faster bottom edge
          if (localPhase > 0.22) {
            const splitAmt = (localPhase - 0.22) * 2.2;
            tCtx.save();
            tCtx.translate(x, y);
            tCtx.rotate(ang + Math.PI * 0.5);
            tCtx.transform(1, 0, letterShear + 0.12, 1, 0, 0);
            tCtx.scale(sx, sy);
            tCtx.fillStyle = dopplerRgba(ang, rr / maxR, a * 0.36 * Math.min(1, splitAmt));
            tCtx.fillText(g.char, splitAmt * 1.1, splitAmt * 0.9);
            tCtx.restore();
          }

          // Primary razor-sharp Golos Text glyph sheared inward (bottom faster than top)
          tCtx.save();
          tCtx.translate(x, y);
          tCtx.rotate(ang + Math.PI * 0.5);
          tCtx.transform(1, 0, letterShear, 1, 0, 0);
          tCtx.scale(sx, sy);
          tCtx.shadowColor = 'rgba(0, 0, 0, 0.96)';
          tCtx.shadowBlur = 14;
          tCtx.fillStyle = `rgba(247, 246, 243, ${a.toFixed(3)})`;
          tCtx.fillText(g.char, 0, 0);
          tCtx.restore();
        }
      };

      const wordBaseAlpha = s.intensity * s.labelSwitchFade;
      if (reduceMotion) {
        drawShearedSpiralWord(0.16, wordBaseAlpha);
      } else {
        // Perfectly seamless C¹-continuous dual cycle offset by exactly 0.5
        drawShearedSpiralWord(s.spiralPhase, wordBaseAlpha);
        const p2 = (s.spiralPhase + 0.5) % 1;
        if (s.firstCycleDone || s.spiralPhase >= 0.5) {
          drawShearedSpiralWord(p2, wordBaseAlpha);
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
 * On hover, a viscous relativistic event horizon vortex slowly shears & swallows
 * the Golos Text label, with high-contrast platform icons along the lower arc.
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
