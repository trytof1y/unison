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

interface AccretionParticle {
  angle: number;
  r: number; // normalized [0..1] of core radius
  prevAngle: number;
  prevR: number;
  speedR: number;
  angSpeed: number;
  size: number;
  baseAlpha: number;
  armSeed: number;
  tier: 'disk' | 'infall';
}

interface GlyphLayout {
  char: string;
  offsetS: number;
  normIdx: number;
}

interface InfallSpark {
  angle: number;
  r: number;
  prevAngle: number;
  prevR: number;
  speedR: number;
  angSpeed: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
}

function makeAccretionParticle(tier: 'disk' | 'infall', randomStart = false): AccretionParticle {
  const isDisk = tier === 'disk';
  // Cluster disk particles softly along 3 logarithmic spiral arms (real galactic/accretion structure!)
  const arm = (Math.random() * 3) | 0;
  const r = randomStart
    ? 0.24 + Math.pow(Math.random(), 0.78) * 0.73
    : 0.9 + Math.random() * 0.08;
  const armOffset = (arm * Math.PI * 2) / 3 + Math.log(Math.max(0.2, r)) * 3.1;
  const spread = isDisk ? (Math.random() - 0.5) * 1.35 : Math.random() * Math.PI * 2;
  const angle = isDisk ? armOffset + spread : Math.random() * Math.PI * 2;

  return {
    angle,
    r,
    prevAngle: angle,
    prevR: r,
    speedR: isDisk ? 0.022 + Math.random() * 0.038 : 0.24 + Math.random() * 0.34,
    angSpeed: isDisk ? 0.16 + Math.random() * 0.24 : 0.55 + Math.random() * 0.85,
    size: isDisk ? 0.65 + Math.random() * 1.05 : 0.6 + Math.random() * 0.55,
    baseAlpha: isDisk ? 0.22 + Math.random() * 0.52 : 0.35 + Math.random() * 0.52,
    armSeed: Math.random(),
    tier,
  };
}

function getAppFontFamily(): string {
  return '"Golos Text", "Segoe UI", system-ui, sans-serif';
}

/**
 * Filmic blackbody/Doppler color ramp:
 * bright warm-white on the approaching limb (left) and inner photon ring,
 * cooling into silver-ash & muted amber-bronze on the receding side (right).
 */
function horizonColor(angle: number, rNorm: number, alpha: number): string {
  const approach = -Math.cos(angle); // +1 left (approaching / brighter), -1 right (receding / warmer & dimmer)
  const heat = Math.min(1, Math.max(0, (0.62 - rNorm) / 0.38)); // hottest near inner photon sphere

  let r = 242 + heat * 13;
  let g = 240 + heat * 10;
  let b = 236 + heat * 6;

  if (approach > 0) {
    // Cool silver-white Doppler boost
    r -= approach * heat * 20;
    g -= approach * heat * 4;
    b += approach * heat * 14;
  } else {
    // Subtle warm bronze redshift on receding side
    const k = -approach * (0.28 + heat * 0.72);
    r += k * 8;
    g -= k * 54;
    b -= k * 102;
  }

  return `rgba(${Math.min(255, Math.max(0, Math.round(r)))}, ${Math.min(255, Math.max(0, Math.round(g)))}, ${Math.min(255, Math.max(0, Math.round(b)))}, ${alpha.toFixed(3)})`;
}

function measureGlyphs(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontPx: number,
  fontFamily: string,
): GlyphLayout[] {
  ctx.font = `600 ${fontPx}px ${fontFamily}`;
  const tracking = Math.max(2.2, fontPx * 0.11);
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
    return { char, offsetS, normIdx: i / denom };
  });
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Photorealistic dramatic black hole hover engine:
 * - Dense 640-particle logarithmic spiral accretion vortex (slow massive swirl + fast infall streaks).
 * - Authentic luminous asymmetric Gaussian photon ring hugging a pitch-black event horizon shadow.
 * - Whole, razor-sharp, UNCUT ALL-CAPS Golos Text letters visibly spiraling into the photon ring
 *   in a silky seamless infinite dual-cycle while shedding bright micro-sparks into the abyss.
 */
function CoreBlackHoleCanvas({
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const upperLabel = label.toUpperCase();

  const stateRef = useRef({
    active,
    loading,
    label: upperLabel,
    intensity: 0,
    spiralPhase: 0.16,
    firstCycleDone: false,
    labelSwitchFade: 1,
    clock: 0,
    fontVersion: 0,
    sparkAcc: 0,
  });
  const particlesRef = useRef<AccretionParticle[]>([]);
  const sparksRef = useRef<InfallSpark[]>([]);
  const layoutRef = useRef<{
    label: string;
    fontPx: number;
    fontVersion: number;
    glyphs: GlyphLayout[];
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
    void document.fonts.load(`600 24px "Golos Text"`).then(bump).catch(() => undefined);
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
      stateRef.current.spiralPhase = 0.16;
      stateRef.current.firstCycleDone = false;
      stateRef.current.labelSwitchFade = 0;
      sparksRef.current = [];
    }
  }, [upperLabel]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(diameter * dpr));
    canvas.width = pw;
    canvas.height = pw;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = diameter * 0.5;
    const cy = diameter * 0.5;
    const maxR = diameter * 0.5;
    const shadowR = maxR * 0.24;

    // Pre-built photographic multi-stop gradients (zero per-frame alloc)
    // 1) Broad soft inner accretion haze glowing around the event horizon
    const coronaGrad = ctx.createRadialGradient(cx, cy, shadowR * 0.85, cx, cy, maxR * 0.78);
    coronaGrad.addColorStop(0, 'rgba(248, 244, 236, 0.22)');
    coronaGrad.addColorStop(0.18, 'rgba(232, 224, 212, 0.11)');
    coronaGrad.addColorStop(0.45, 'rgba(180, 174, 166, 0.035)');
    coronaGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    // 2) Asymmetric Doppler beaming (approaching left brighter cool-white, receding right warmer amber)
    const leftBeam = ctx.createRadialGradient(
      cx - shadowR * 0.96,
      cy + shadowR * 0.12,
      shadowR * 0.04,
      cx - shadowR * 0.65,
      cy,
      shadowR * 1.45,
    );
    leftBeam.addColorStop(0, 'rgba(245, 248, 255, 0.34)');
    leftBeam.addColorStop(0.35, 'rgba(210, 220, 235, 0.11)');
    leftBeam.addColorStop(1, 'rgba(0, 0, 0, 0)');

    const rightRedshift = ctx.createRadialGradient(
      cx + shadowR * 0.98,
      cy - shadowR * 0.1,
      shadowR * 0.04,
      cx + shadowR * 0.65,
      cy,
      shadowR * 1.35,
    );
    rightRedshift.addColorStop(0, 'rgba(238, 176, 122, 0.24)');
    rightRedshift.addColorStop(0.4, 'rgba(185, 118, 72, 0.075)');
    rightRedshift.addColorStop(1, 'rgba(0, 0, 0, 0)');

    // 3) Pitch-black central event horizon shadow (crisp optical dropoff!)
    const shadowGrad = ctx.createRadialGradient(cx, cy, shadowR * 0.68, cx, cy, shadowR * 1.07);
    shadowGrad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    shadowGrad.addColorStop(0.76, 'rgba(0, 0, 0, 0.99)');
    shadowGrad.addColorStop(0.94, 'rgba(0, 0, 0, 0.65)');
    shadowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    // 4) Soft dark readability cushion behind the lower platform icon arc
    const arcMidY = cy + maxR * 0.69;
    const cushionGrad = ctx.createRadialGradient(cx, arcMidY, maxR * 0.08, cx, arcMidY, maxR * 0.62);
    cushionGrad.addColorStop(0, 'rgba(4, 4, 6, 0.78)');
    cushionGrad.addColorStop(0.62, 'rgba(4, 4, 6, 0.42)');
    cushionGrad.addColorStop(1, 'rgba(4, 4, 6, 0)');

    if (particlesRef.current.length === 0) {
      particlesRef.current = [
        ...Array.from({ length: 520 }, () => makeAccretionParticle('disk', true)),
        ...Array.from({ length: 120 }, () => makeAccretionParticle('infall', true)),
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
      s.intensity += (target - s.intensity) * Math.min(1, dt * (target > s.intensity ? 5.2 : 2.8));
      s.labelSwitchFade = Math.min(1, s.labelSwitchFade + dt * 4.0);
      s.clock += dt;

      ctx.clearRect(0, 0, diameter, diameter);

      if (s.intensity < 0.008) {
        s.spiralPhase = 0.16;
        s.firstCycleDone = false;
        sparksRef.current = [];
        rafId = requestAnimationFrame(draw);
        return;
      }

      const boost = s.loading ? 1.55 : 1.0;

      // 1. Subtle glowing inner corona + EHT Doppler beaming limbs
      ctx.save();
      ctx.globalAlpha = s.intensity;
      ctx.fillStyle = coronaGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * 0.78, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = leftBeam;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rightRedshift;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 2. Dense 640-particle logarithmic spiral accretion disk + fast plunging infall streaks
      const particles = particlesRef.current;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!reduceMotion) {
          p.prevAngle = p.angle;
          p.prevR = p.r;
          if (p.tier === 'disk') {
            const grav = 0.55 + Math.pow(Math.max(0, 1 - p.r), 1.95) * 1.9;
            p.r -= p.speedR * grav * boost * dt;
            p.angle += (p.angSpeed / Math.max(0.24, Math.pow(p.r, 1.35))) * 0.48 * boost * dt;
          } else {
            const grav = 0.42 + Math.pow(Math.max(0, 1 - p.r), 2.15) * 5.2;
            p.r -= p.speedR * grav * boost * dt;
            p.angle += (p.angSpeed / Math.max(0.18, p.r * p.r + 0.12)) * 0.38 * boost * dt;
          }
          if (p.r <= 0.225) {
            particles[i] = makeAccretionParticle(p.tier, false);
            continue;
          }
        }

        const rimFade = Math.min(1, (1 - p.r) / 0.12);
        const innerFade = Math.min(1, (p.r - 0.21) / 0.08);
        // Stronger luminance right around the glowing photon sphere
        const photonBoost = 1 + Math.exp(-Math.pow((p.r - 0.28) / 0.1, 2)) * 0.95;
        // Subtle relativistic beaming (brighter left side)
        const dopplerBoost = 0.8 + Math.max(0, -Math.cos(p.angle)) * 0.42;
        const a = Math.min(0.95, p.baseAlpha * rimFade * innerFade * photonBoost * dopplerBoost * s.intensity);
        if (a <= 0.01) continue;

        const r1 = p.r * maxR;
        const x1 = cx + Math.cos(p.angle) * r1;
        const y1 = cy + Math.sin(p.angle) * r1;

        if (!reduceMotion && (p.tier === 'infall' || p.r < 0.46)) {
          // Real velocity-aligned long-exposure streak (crisp hairline, never thick round blobs)
          const r0 = p.prevR * maxR;
          const x0 = cx + Math.cos(p.prevAngle) * r0;
          const y0 = cy + Math.sin(p.prevAngle) * r0;
          const dx = x1 - x0;
          const dy = y1 - y0;
          const stretch = p.tier === 'infall' ? 2.6 + (1 - p.r) * 3.4 : 1.8 + (0.5 - p.r) * 4.5;
          ctx.strokeStyle = horizonColor(p.angle, p.r, a);
          ctx.lineWidth = p.size * 0.72;
          ctx.beginPath();
          ctx.moveTo(x1 - dx * stretch, y1 - dy * stretch);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        } else {
          ctx.fillStyle = horizonColor(p.angle, p.r, a);
          ctx.fillRect(x1 - p.size * 0.5, y1 - p.size * 0.5, p.size, p.size);
        }
      }

      // 3. Crisp luminous razor-thin photon ring hugging the central shadow
      ctx.save();
      ctx.globalAlpha = s.intensity;
      const ringSegs = 64;
      for (let i = 0; i < ringSegs; i++) {
        const a0 = (i / ringSegs) * Math.PI * 2;
        const a1 = ((i + 1) / ringSegs) * Math.PI * 2 + 0.015;
        const beam = 0.24 + Math.max(0, -Math.cos(a0 - 0.15)) * 0.46;
        const flicker = 0.92 + 0.08 * Math.sin(a0 * 5 - s.clock * 1.4);
        ctx.strokeStyle = horizonColor(a0, 0.25, beam * flicker);
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(cx, cy, shadowR * 1.03, a0, a1);
        ctx.stroke();
      }

      // Pitch-black lightless central event horizon swallowing everything cleanly
      ctx.fillStyle = shadowGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, shadowR * 1.07, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 4. Whole, razor-sharp, UNCUT ALL-CAPS Golos Text letters visibly spiraling INWARD
      const fontFamily = getAppFontFamily();
      const fontPx = Math.max(19, Math.min(26, Math.round(maxR * 0.145 * 2) / 2));
      if (
        layoutRef.current.label !== s.label ||
        layoutRef.current.fontPx !== fontPx ||
        layoutRef.current.fontVersion !== s.fontVersion
      ) {
        layoutRef.current = {
          label: s.label,
          fontPx,
          fontVersion: s.fontVersion,
          glyphs: measureGlyphs(ctx, s.label, fontPx, fontFamily),
        };
      }

      const glyphs = layoutRef.current.glyphs;
      const outerR = maxR * 0.77;

      if (!reduceMotion && engaged) {
        // Hypnotic 12.5-second spiral cycle (faster while picking tracks)
        const cycleDur = s.loading ? 7.0 : 12.5;
        const next = s.spiralPhase + dt / cycleDur;
        if (next >= 1) s.firstCycleDone = true;
        s.spiralPhase = next % 1;
      }

      ctx.font = `600 ${fontPx}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const drawSpiralingWord = (phase: number, wordAlphaMul: number, emitSparks: boolean) => {
        if (wordAlphaMul <= 0.01) return;
        const fadeIn = smoothstep(0.0, 0.14, phase);
        const fadeOut = 1 - smoothstep(0.62, 0.96, phase);
        const baseA = fadeIn * fadeOut * wordAlphaMul;
        if (baseA <= 0.01) return;

        for (let i = 0; i < glyphs.length; i++) {
          const g = glyphs[i];
          if (!g.char.trim()) continue;

          // Leading (right) letter peels inward slightly earlier so the word streams like ribbon into gravity!
          const localPhase = Math.max(0, Math.min(1, phase + (g.normIdx - 0.5) * 0.095 * (0.35 + phase * 1.15)));
          const pull = Math.pow(localPhase, 1.85);

          // Real inward logarithmic-like spiral from outer upper dome down to the photon ring
          const rr = outerR - (outerR - shadowR * 0.98) * pull;
          const rNorm = rr / maxR;
          const ang =
            -Math.PI * 0.5 +
            (g.offsetS / outerR) * (1 - pull * 0.25) +
            Math.pow(localPhase, 1.55) * 1.38; // ~79° graceful clockwise plunge into the horizon!

          const x = cx + Math.cos(ang) * rr;
          const y = cy + Math.sin(ang) * rr;

          // Perspective & tidal stretch applied cleanly to the WHOLE uncut letter (zero slicing!)
          const scaleBase = Math.max(0.2, 1 - pull * 0.78);
          const tidalY = 1 + Math.sin(localPhase * Math.PI) * 0.34;
          const tidalX = 1 - pull * 0.14;
          const letterFade = 1 - smoothstep(0.7, 0.98, localPhase);
          const a = baseA * letterFade * 0.95;
          if (a <= 0.01) continue;

          // Shed bright micro-dust sparks off moving letters as they dive toward the photon ring
          if (emitSparks && !reduceMotion && localPhase > 0.22 && localPhase < 0.88) {
            if (Math.random() < dt * 9.5 && sparksRef.current.length < 90) {
              sparksRef.current.push({
                angle: ang + (Math.random() - 0.5) * 0.06,
                r: rNorm + (Math.random() - 0.5) * 0.03,
                prevAngle: ang,
                prevR: rNorm,
                speedR: 0.14 + Math.random() * 0.24,
                angSpeed: 0.45 + Math.random() * 0.55,
                size: 0.7 + Math.random() * 0.75,
                alpha: 0.45 + Math.random() * 0.45,
                life: 0,
                maxLife: 0.9 + Math.random() * 0.9,
              });
            }
          }

          // Subtle trailing motion ghost (WHOLE uncut letter — zero banding!)
          if (!reduceMotion && localPhase > 0.2) {
            const ghostLag = Math.min(0.055, pull * 0.08);
            const gp = Math.max(0, localPhase - ghostLag);
            const gPull = Math.pow(gp, 1.85);
            const gr = outerR - (outerR - shadowR * 0.98) * gPull;
            const gAng =
              -Math.PI * 0.5 +
              (g.offsetS / outerR) * (1 - gPull * 0.25) +
              Math.pow(gp, 1.55) * 1.38;
            const gx = cx + Math.cos(gAng) * gr;
            const gy = cy + Math.sin(gAng) * gr;

            ctx.save();
            ctx.translate(gx, gy);
            ctx.rotate(gAng + Math.PI * 0.5 + gPull * 0.25);
            ctx.scale(scaleBase * tidalX, scaleBase * tidalY);
            ctx.fillStyle = horizonColor(gAng, gr / maxR, a * 0.28);
            ctx.fillText(g.char, 0, 0);
            ctx.restore();
          }

          // Crisp primary WHOLE uncut Golos Text glyph
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(ang + Math.PI * 0.5 + pull * 0.25);
          ctx.scale(scaleBase * tidalX, scaleBase * tidalY);
          ctx.fillStyle = horizonColor(ang, rNorm, a);
          ctx.fillText(g.char, 0, 0);
          ctx.restore();
        }
      };

      const wordBaseAlpha = s.intensity * s.labelSwitchFade;
      if (reduceMotion) {
        drawSpiralingWord(0.18, wordBaseAlpha, false);
      } else {
        drawSpiralingWord(s.spiralPhase, wordBaseAlpha, true);
        const p2 = (s.spiralPhase + 0.5) % 1;
        if (s.firstCycleDone || s.spiralPhase >= 0.5) {
          drawSpiralingWord(p2, wordBaseAlpha, true);
        }
      }

      // Draw sparks shed by spiraling letters
      const sparks = sparksRef.current;
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.life += dt / sp.maxLife;
        sp.prevAngle = sp.angle;
        sp.prevR = sp.r;
        const grav = 0.5 + Math.pow(Math.max(0, 1 - sp.r), 2.0) * 3.8;
        sp.r -= sp.speedR * grav * boost * dt;
        sp.angle += (sp.angSpeed / Math.max(0.2, sp.r * sp.r + 0.14)) * 0.45 * boost * dt;
        if (sp.life >= 1 || sp.r <= 0.225) {
          sparks.splice(i, 1);
          continue;
        }
        const a = sp.alpha * (1 - sp.life) * Math.min(1, sp.life / 0.1) * s.intensity;
        if (a <= 0.01) continue;
        const x1 = cx + Math.cos(sp.angle) * sp.r * maxR;
        const y1 = cy + Math.sin(sp.angle) * sp.r * maxR;
        const x0 = cx + Math.cos(sp.prevAngle) * sp.prevR * maxR;
        const y0 = cy + Math.sin(sp.prevAngle) * sp.prevR * maxR;
        ctx.strokeStyle = horizonColor(sp.angle, sp.r, a);
        ctx.lineWidth = sp.size * 0.8;
        ctx.beginPath();
        ctx.moveTo(x1 - (x1 - x0) * 2.5, y1 - (y1 - y0) * 2.5);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }

      // 5. Dark cushion behind lower platform buttons for crisp instant readability
      ctx.save();
      ctx.globalAlpha = s.intensity;
      ctx.fillStyle = cushionGrad;
      ctx.beginPath();
      ctx.arc(cx, arcMidY, maxR * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [diameter]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: diameter, height: diameter }}
      className="pointer-events-none absolute inset-0 rounded-full"
    />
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
 * On hover, a dense 640-particle logarithmic spiral accretion disk lights up around a
 * pitch-black shadow while whole, uncut ALL-CAPS Golos Text letters spiral inward.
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
        <CoreBlackHoleCanvas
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
              className={`mt-14 rounded-full bg-black/75 px-2.5 py-0.5 text-[10px] font-medium tracking-[0.04em] text-[#f7f6f3]/85 backdrop-blur-sm transition-opacity duration-300 ${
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
