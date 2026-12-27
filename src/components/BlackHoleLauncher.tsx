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

interface DustGrain {
  angle: number;
  r: number; // normalized [0..1] of core radius
  prevAngle: number;
  prevR: number;
  speedR: number;
  angSpeed: number;
  size: number;
  alpha: number;
  tier: 'slow' | 'fast';
  wait: number;
}

interface GlyphPoint {
  x: number; // local logical px relative to glyph center X
  y: number; // local logical px relative to glyph top
  v: number; // normalized vertical [0..1], 0=top, 1=bottom
}

interface GlyphSprite {
  char: string;
  offsetS: number; // arc offset along top dome
  normIdx: number;
  canvas: HTMLCanvasElement;
  logicalW: number;
  logicalH: number;
  glyphTopY: number;
  glyphH: number;
  sourcePoints: GlyphPoint[]; // real pixel samples from the lower contour of the glyph
}

interface ErodedSpeck {
  angle: number;
  r: number;
  prevAngle: number;
  prevR: number;
  speedR: number;
  angSpeed: number;
  size: number;
  alpha: number;
  life: number; // 0..1
  maxLife: number;
}

function makeDustGrain(tier: 'slow' | 'fast', randomStart = false): DustGrain {
  const r =
    tier === 'slow'
      ? randomStart
        ? 0.22 + Math.random() * 0.74
        : 0.9 + Math.random() * 0.08
      : randomStart
        ? 0.24 + Math.random() * 0.72
        : 0.92 + Math.random() * 0.07;
  const angle = Math.random() * Math.PI * 2;
  return {
    angle,
    r,
    prevAngle: angle,
    prevR: r,
    speedR: tier === 'slow' ? 0.018 + Math.random() * 0.028 : 0.22 + Math.random() * 0.34,
    angSpeed: tier === 'slow' ? 0.14 + Math.random() * 0.18 : 0.55 + Math.random() * 0.85,
    size: tier === 'slow' ? 0.65 + Math.random() * 0.75 : 0.55 + Math.random() * 0.45,
    alpha: tier === 'slow' ? 0.1 + Math.random() * 0.2 : 0.18 + Math.random() * 0.28,
    tier,
    wait: tier === 'fast' ? (randomStart ? Math.random() * 1.4 : 0.1 + Math.random() * 1.6) : 0,
  };
}

function getAppFontFamily(): string {
  return '"Golos Text", "Segoe UI", system-ui, sans-serif';
}

/**
 * Barely-perceptible photographic color temperature shift (93% pure film monochrome).
 * Matches real blackbody/Doppler asymmetry without ever looking colorful or neon.
 */
function filmGrainColor(angle: number, rNorm: number, alpha: number): string {
  const shift = Math.cos(angle); // -1 approaching (slightly cooler), +1 receding (slightly warmer)
  const depth = Math.min(1, Math.max(0, (0.78 - rNorm) / 0.58));
  const k = shift * depth * 0.085;
  const r = Math.min(255, Math.max(0, Math.round(236 + k * 55)));
  const g = Math.min(255, Math.max(0, Math.round(234 - Math.abs(k) * 26)));
  const b = Math.min(255, Math.max(0, Math.round(230 - k * 85)));
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

/**
 * Builds crisp cached Golos Text glyphs AND samples real opaque pixel coordinates
 * from each glyph's lower body so eroded dust physically detaches off the letters.
 */
function buildGlyphSprites(
  measureCtx: CanvasRenderingContext2D,
  text: string,
  fontPx: number,
  fontFamily: string,
  dpr: number,
): GlyphSprite[] {
  const fontSpec = `600 ${fontPx}px ${fontFamily}`;
  measureCtx.font = fontSpec;
  const tracking = Math.max(2.4, fontPx * 0.13);
  const chars = Array.from(text);
  const widths = chars.map((ch) => measureCtx.measureText(ch).width);
  const totalLen =
    widths.reduce((sum, w) => sum + w, 0) + Math.max(0, chars.length - 1) * tracking;

  let cursor = -totalLen * 0.5;
  const denom = Math.max(1, chars.length - 1);
  const padX = Math.ceil(fontPx * 0.25);
  const padY = Math.ceil(fontPx * 0.2);
  const glyphH = fontPx * 0.92;

  return chars.map((char, i) => {
    const w = widths[i];
    const offsetS = cursor + w * 0.5;
    cursor += w + tracking;

    const logicalW = Math.ceil(w + padX * 2);
    const logicalH = Math.ceil(glyphH + padY * 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(logicalW * dpr));
    canvas.height = Math.max(1, Math.round(logicalH * dpr));

    const sourcePoints: GlyphPoint[] = [];

    if (char.trim()) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.font = fontSpec;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#edece7';
        ctx.fillText(char, logicalW * 0.5, padY);
      }

      // Sample real lower-body pixels from a lightweight 1x offscreen canvas
      const sW = Math.max(1, Math.ceil(logicalW));
      const sH = Math.max(1, Math.ceil(logicalH));
      const sample = document.createElement('canvas');
      sample.width = sW;
      sample.height = sH;
      const sCtx = sample.getContext('2d', { willReadFrequently: true });
      if (sCtx) {
        sCtx.font = fontSpec;
        sCtx.textAlign = 'center';
        sCtx.textBaseline = 'top';
        sCtx.fillStyle = '#ffffff';
        sCtx.fillText(char, sW * 0.5, padY);
        const img = sCtx.getImageData(0, 0, sW, sH).data;
        for (let py = Math.floor(padY + glyphH * 0.36); py < Math.min(sH, Math.ceil(padY + glyphH)); py++) {
          for (let px = 0; px < sW; px++) {
            const alpha = img[(py * sW + px) * 4 + 3];
            if (alpha > 120) {
              const v = Math.max(0, Math.min(1, (py - padY) / glyphH));
              sourcePoints.push({
                x: px - sW * 0.5,
                y: py - padY,
                v,
              });
            }
          }
        }
      }
    }

    return {
      char,
      offsetS,
      normIdx: i / denom,
      canvas,
      logicalW,
      logicalH,
      glyphTopY: padY,
      glyphH,
      sourcePoints,
    };
  });
}

/**
 * Photorealistic austere black hole hover engine:
 * - Zero cartoon vector arcs, zero thick rounded strokes, zero rubbery strip bending.
 * - Matches BlackHoleCanvas's exact monochrome film-grain DNA with crisp sub-pixel dust
 *   spiraling inward on real Keplerian geodesics into a lightless central shadow.
 * - ALL-CAPS Golos Text curved quietly along the upper dome, gently sheared by spacetime
 *   refraction while its lower contour continuously disintegrates into falling micro-dust.
 */
function CoreHorizonCanvas({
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
    clock: 0,
    fontVersion: 0,
    spawnAcc: 0,
  });
  const grainsRef = useRef<DustGrain[]>([]);
  const erodedRef = useRef<ErodedSpeck[]>([]);
  const spritesRef = useRef<{
    label: string;
    fontPx: number;
    fontVersion: number;
    dpr: number;
    sprites: GlyphSprite[];
  }>({
    label: '',
    fontPx: 0,
    fontVersion: -1,
    dpr: 1,
    sprites: [],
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
      erodedRef.current = [];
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
    const shadowR = maxR * 0.22;

    // Static photographic gradients built once per resize (zero per-frame alloc)
    const shadowGrad = ctx.createRadialGradient(cx, cy, shadowR * 0.15, cx, cy, shadowR * 1.95);
    shadowGrad.addColorStop(0, 'rgba(0, 0, 0, 0.99)');
    shadowGrad.addColorStop(0.52, 'rgba(0, 0, 0, 0.72)');
    shadowGrad.addColorStop(0.82, 'rgba(0, 0, 0, 0.18)');
    shadowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    // Very faint asymmetric Doppler beaming whisper on the approaching limb (like EHT M87*)
    const beamingGrad = ctx.createRadialGradient(
      cx - shadowR * 0.95,
      cy + shadowR * 0.2,
      shadowR * 0.1,
      cx - shadowR * 0.3,
      cy,
      maxR * 0.78,
    );
    beamingGrad.addColorStop(0, 'rgba(218, 224, 232, 0.045)');
    beamingGrad.addColorStop(0.45, 'rgba(205, 206, 208, 0.015)');
    beamingGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    const warmLimbGrad = ctx.createRadialGradient(
      cx + shadowR * 0.95,
      cy - shadowR * 0.15,
      shadowR * 0.1,
      cx + shadowR * 0.35,
      cy,
      maxR * 0.72,
    );
    warmLimbGrad.addColorStop(0, 'rgba(220, 194, 170, 0.03)');
    warmLimbGrad.addColorStop(0.5, 'rgba(180, 152, 130, 0.01)');
    warmLimbGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    // Quiet dark cushion behind the lower platform icon arc so icons always read sharply
    const arcMidY = cy + maxR * 0.69;
    const cushionGrad = ctx.createRadialGradient(cx, arcMidY, maxR * 0.08, cx, arcMidY, maxR * 0.6);
    cushionGrad.addColorStop(0, 'rgba(5, 5, 7, 0.68)');
    cushionGrad.addColorStop(0.65, 'rgba(5, 5, 7, 0.32)');
    cushionGrad.addColorStop(1, 'rgba(5, 5, 7, 0)');

    if (grainsRef.current.length === 0) {
      grainsRef.current = [
        ...Array.from({ length: 240 }, () => makeDustGrain('slow', true)),
        ...Array.from({ length: 90 }, () => makeDustGrain('fast', true)),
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
      s.intensity += (target - s.intensity) * Math.min(1, dt * (target > s.intensity ? 4.4 : 2.6));
      s.clock += dt;

      ctx.clearRect(0, 0, diameter, diameter);

      if (s.intensity < 0.008) {
        erodedRef.current = [];
        rafId = requestAnimationFrame(draw);
        return;
      }

      const boost = s.loading ? 1.5 : 1.0;

      // 1. Subtle EHT-like asymmetric limb brightness whisper
      ctx.save();
      ctx.globalAlpha = s.intensity;
      ctx.fillStyle = beamingGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = warmLimbGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 2. Crisp Keplerian infall dust (exact same monochrome grain DNA as BlackHoleCanvas)
      const grains = grainsRef.current;
      for (let i = 0; i < grains.length; i++) {
        const g = grains[i];
        if (g.wait > 0) {
          g.wait -= dt;
          continue;
        }

        if (!reduceMotion) {
          g.prevAngle = g.angle;
          g.prevR = g.r;

          if (g.tier === 'slow') {
            const grav = 0.55 + Math.pow(Math.max(0, 1 - g.r), 1.7) * 1.1;
            g.r -= g.speedR * grav * boost * dt;
            g.angle += (g.angSpeed / Math.max(0.28, g.r * 0.85 + 0.15)) * 0.52 * boost * dt;
          } else {
            const grav = 0.4 + Math.pow(Math.max(0, 1 - g.r), 1.95) * 4.4;
            g.r -= g.speedR * grav * boost * dt;
            g.angle += (g.angSpeed / Math.max(0.18, g.r * g.r + 0.12)) * 0.42 * boost * dt;
          }

          if (g.r <= 0.17) {
            grains[i] = makeDustGrain(g.tier, false);
            continue;
          }
        }

        const rimFade = Math.min(1, (1 - g.r) / 0.12);
        const pitFade = Math.min(1, (g.r - 0.16) / 0.14);
        const a = g.alpha * rimFade * pitFade * s.intensity;
        if (a <= 0.008) continue;

        const r1 = g.r * maxR;
        const x1 = cx + Math.cos(g.angle) * r1;
        const y1 = cy + Math.sin(g.angle) * r1;

        if (g.tier === 'fast' && g.r < 0.82 && !reduceMotion) {
          // Real long-exposure streak from actual velocity vector (never thick cartoon lines)
          const r0 = g.prevR * maxR;
          const x0 = cx + Math.cos(g.prevAngle) * r0;
          const y0 = cy + Math.sin(g.prevAngle) * r0;
          const dx = x1 - x0;
          const dy = y1 - y0;
          const len = Math.hypot(dx, dy);
          const stretch = len > 0.2 ? Math.min(3.8, 1 + (1 - g.r) * 2.8) : 1;
          ctx.strokeStyle = filmGrainColor(g.angle, g.r, a);
          ctx.lineWidth = g.size;
          ctx.beginPath();
          ctx.moveTo(x1 - dx * stretch, y1 - dy * stretch);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        } else {
          // Razor-sharp sub-pixel cosmic dust grain speck
          ctx.fillStyle = filmGrainColor(g.angle, g.r, a);
          ctx.fillRect(x1 - g.size * 0.5, y1 - g.size * 0.5, g.size, g.size);
        }
      }

      // 3. Soft lightless central shadow (zero wobbly cartoon ring!)
      ctx.save();
      ctx.globalAlpha = s.intensity;
      ctx.fillStyle = shadowGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, shadowR * 1.95, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 4. Crisp ALL-CAPS Golos Text curved cleanly along the upper dome
      const fontFamily = getAppFontFamily();
      const fontPx = Math.max(19, Math.min(27, Math.round(maxR * 0.145 * 2) / 2));
      if (
        spritesRef.current.label !== s.label ||
        spritesRef.current.fontPx !== fontPx ||
        spritesRef.current.fontVersion !== s.fontVersion ||
        spritesRef.current.dpr !== dpr
      ) {
        spritesRef.current = {
          label: s.label,
          fontPx,
          fontVersion: s.fontVersion,
          dpr,
          sprites: buildGlyphSprites(ctx, s.label, fontPx, fontFamily, dpr),
        };
      }

      const sprites = spritesRef.current.sprites;
      const topAnchorR = maxR * 0.78;
      // Barely perceptible slow gravitational drift (keeps the word architectural & calm)
      const subtleAngDrift = reduceMotion ? 0 : Math.sin(s.clock * 0.22) * 0.025;
      const subtleShear = reduceMotion ? 0 : 0.06 + Math.sin(s.clock * 0.31) * 0.025;

      // Spawn real micro-dust specks eroding directly off the bottom pixels of the glyphs
      if (!reduceMotion && engaged && sprites.length > 0 && erodedRef.current.length < 220) {
        s.spawnAcc += dt * (s.loading ? 135 : 88);
        while (s.spawnAcc >= 1 && erodedRef.current.length < 220) {
          s.spawnAcc -= 1;
          const sp = sprites[(Math.random() * sprites.length) | 0];
          if (!sp.sourcePoints.length) continue;
          const pt = sp.sourcePoints[(Math.random() * sp.sourcePoints.length) | 0];
          // Bias emission heavily toward the lower edge of the letters
          if (Math.random() > Math.pow(pt.v, 1.5)) continue;

          const baseAng = -Math.PI * 0.5 + sp.offsetS / topAnchorR + subtleAngDrift;
          const localR = topAnchorR - pt.y * 0.92;
          const localAng = baseAng + (pt.x + pt.y * subtleShear) / Math.max(40, localR);
          const isFast = Math.random() < 0.26;
          erodedRef.current.push({
            angle: localAng,
            r: localR / maxR,
            prevAngle: localAng,
            prevR: localR / maxR,
            speedR: isFast ? 0.16 + Math.random() * 0.2 : 0.038 + Math.random() * 0.055,
            angSpeed: isFast ? 0.45 + Math.random() * 0.5 : 0.14 + Math.random() * 0.22,
            size: isFast ? 0.65 + Math.random() * 0.45 : 0.7 + Math.random() * 0.65,
            alpha: isFast ? 0.45 + Math.random() * 0.35 : 0.35 + Math.random() * 0.4,
            life: 0,
            maxLife: isFast ? 1.15 + Math.random() * 0.9 : 2.8 + Math.random() * 2.2,
          });
        }
      }

      // Advance & draw dust eroding off the letters into the black hole shadow
      const eroded = erodedRef.current;
      for (let i = eroded.length - 1; i >= 0; i--) {
        const e = eroded[i];
        e.life += dt / e.maxLife;
        e.prevAngle = e.angle;
        e.prevR = e.r;

        const grav = 0.42 + Math.pow(Math.max(0, 1 - e.r), 1.85) * 3.1;
        e.r -= e.speedR * grav * boost * dt;
        e.angle += (e.angSpeed / Math.max(0.2, e.r * 0.9 + 0.14)) * 0.55 * boost * dt;

        if (e.life >= 1 || e.r <= 0.17) {
          eroded.splice(i, 1);
          continue;
        }

        const lifeFade = (1 - e.life) * Math.min(1, e.life / 0.08);
        const pitFade = Math.min(1, (e.r - 0.16) / 0.14);
        const a = e.alpha * lifeFade * pitFade * s.intensity;
        if (a <= 0.01) continue;

        const r1 = e.r * maxR;
        const x1 = cx + Math.cos(e.angle) * r1;
        const y1 = cy + Math.sin(e.angle) * r1;

        if (e.life > 0.32 && e.speedR > 0.12) {
          const r0 = e.prevR * maxR;
          const x0 = cx + Math.cos(e.prevAngle) * r0;
          const y0 = cy + Math.sin(e.prevAngle) * r0;
          ctx.strokeStyle = filmGrainColor(e.angle, e.r, a);
          ctx.lineWidth = e.size * 0.85;
          ctx.beginPath();
          ctx.moveTo(x1 - (x1 - x0) * 2.2, y1 - (y1 - y0) * 2.2);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        } else {
          ctx.fillStyle = filmGrainColor(e.angle, e.r, a);
          ctx.fillRect(x1 - e.size * 0.5, y1 - e.size * 0.5, e.size, e.size);
        }
      }

      // Draw crisp anchor glyphs with subtle optical atmospheric dissolve on lower contour
      // (zero rubbery strip-bending — looks like real ink slowly sublimating into gravity)
      const labelAlpha = s.intensity * 0.84;
      if (labelAlpha > 0.01) {
        const BANDS = 6;
        for (let i = 0; i < sprites.length; i++) {
          const sp = sprites[i];
          if (!sp.char.trim()) continue;
          const ang = -Math.PI * 0.5 + sp.offsetS / topAnchorR + subtleAngDrift;
          const rCenter = topAnchorR - sp.glyphH * 0.46;
          const x = cx + Math.cos(ang) * rCenter;
          const y = cy + Math.sin(ang) * rCenter;

          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(ang + Math.PI * 0.5);
          // Barely-there optical refraction shear (stays 100% sharp & architectural!)
          ctx.transform(1, 0, subtleShear, 1, 0, 0);

          const srcW = sp.canvas.width;
          const srcBandH = (sp.glyphH / BANDS) * dpr;
          const destBandH = sp.glyphH / BANDS + 0.5;
          for (let b = 0; b < BANDS; b++) {
            const v = b / (BANDS - 1);
            // Top stays sharp & solid; bottom dissolves subtly as dust lifts off it
            const bandOpacity = v < 0.48 ? 1 : Math.max(0.28, 1 - (v - 0.48) * 1.25);
            const srcY = (sp.glyphTopY + sp.glyphH * (b / BANDS)) * dpr;
            const destY = -sp.glyphH * 0.5 + sp.glyphH * (b / BANDS);
            // Tiny progressive radial lag on bottom micro-bands for real glass-like refraction
            const microDrift = Math.pow(v, 2.2) * (1.2 + Math.sin(s.clock * 1.2 + i * 0.7) * 0.65);

            ctx.globalAlpha = labelAlpha * bandOpacity;
            ctx.drawImage(
              sp.canvas,
              0,
              srcY,
              srcW,
              srcBandH + 0.6 * dpr,
              -sp.logicalW * 0.5 + microDrift,
              destY,
              sp.logicalW,
              destBandH,
            );
          }
          ctx.restore();
        }
      }

      // 5. Soft dark readability cushion behind the lower platform icon arc
      ctx.save();
      ctx.globalAlpha = s.intensity;
      ctx.fillStyle = cushionGrad;
      ctx.beginPath();
      ctx.arc(cx, arcMidY, maxR * 0.6, 0, Math.PI * 2);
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
 * On hover, crisp monochrome accretion dust pulls inward on Keplerian spirals while
 * the lower pixels of the ALL-CAPS Golos Text label continuously erode into the void.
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
        <CoreHorizonCanvas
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
