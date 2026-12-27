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

interface SuctionParticle {
  angle: number;
  r: number; // normalized [0..1] of core radius
  speedR: number;
  angSpeed: number;
  thick: number;
  alpha: number;
  seed: number;
}

interface GlyphMeasure {
  char: string;
  offsetS: number; // arc offset from center in px
  width: number;
  phaseOffset: number;
}

interface LetterEcho {
  char: string;
  baseAngle: number;
  u: number; // 0 = peeled off arc, 1 = swallowed by singularity
  duration: number;
  swirlDir: number;
  alpha: number;
  seed: number;
}

function makeParticle(randomStart = false): SuctionParticle {
  return {
    angle: Math.random() * Math.PI * 2,
    r: randomStart ? 0.1 + Math.random() * 0.88 : 0.92 + Math.random() * 0.08,
    speedR: 0.22 + Math.random() * 0.34,
    angSpeed: 0.65 + Math.random() * 0.95,
    thick: 0.75 + Math.random() * 1.15,
    alpha: 0.24 + Math.random() * 0.5,
    seed: Math.random(),
  };
}

function measureCurvedLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontPx: number,
): { glyphs: GlyphMeasure[]; totalLen: number } {
  ctx.font = `500 ${fontPx}px "Golos Text", system-ui, sans-serif`;
  const tracking = Math.max(1.2, fontPx * 0.12);
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalLen =
    widths.reduce((sum, w) => sum + w, 0) + Math.max(0, chars.length - 1) * tracking;
  let cursor = -totalLen * 0.5;
  const glyphs: GlyphMeasure[] = chars.map((char, i) => {
    const w = widths[i];
    const offsetS = cursor + w * 0.5;
    cursor += w + tracking;
    return {
      char,
      offsetS,
      width: w,
      // Deterministic organic phase so adjacent letters ripple slightly out of sync
      phaseOffset: i * 0.62 + (i % 3) * 0.24,
    };
  });
  return { glyphs, totalLen };
}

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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    active,
    loading,
    label,
    intensity: 0,
    tension: 0, // progressive 0..1 build-up while hovering (smooth, bounded, infinite)
    clock: 0,
    ringPhase: 0,
    spawnAcc: 0,
    nextGlyphIdx: 0,
  });
  const particlesRef = useRef<SuctionParticle[]>([]);
  const echoesRef = useRef<LetterEcho[]>([]);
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
      stateRef.current.nextGlyphIdx = 0;
      echoesRef.current = [];
    }
  }, [label]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(diameter * dpr));
    canvas.height = Math.max(1, Math.round(diameter * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (particlesRef.current.length === 0) {
      particlesRef.current = Array.from({ length: 128 }, () => makeParticle(true));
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
      s.intensity += (target - s.intensity) * Math.min(1, dt * (target > s.intensity ? 6.2 : 3.2));

      if (engaged) {
        // Progressive gravitational pull that intensifies gracefully and loops forever
        s.tension += (1 - s.tension) * Math.min(1, dt * 0.55);
      } else {
        s.tension = Math.max(0, s.tension - dt * 1.4);
      }
      s.clock += dt;

      // Viscous trail decay via destination-out keeps the canvas transparent over BlackHoleCanvas
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      const fadeAlpha = engaged
        ? 0.28 - s.tension * 0.08 // longer creamy trails as suction grows deeper
        : 0.45;
      ctx.fillStyle = `rgba(0, 0, 0, ${fadeAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, diameter, diameter);
      ctx.restore();

      if (s.intensity < 0.01) {
        ctx.clearRect(0, 0, diameter, diameter);
        rafId = requestAnimationFrame(draw);
        return;
      }

      const cx = diameter * 0.5;
      const cy = diameter * 0.5;
      const maxR = diameter * 0.5;
      const progressBoost = 0.72 + s.tension * 0.78;
      const boost = (s.loading ? 1.6 : 1.0) * progressBoost;

      // 1. Deepening gravitational core darkening (draws eye straight inward)
      const vig = ctx.createRadialGradient(cx, cy, maxR * 0.01, cx, cy, maxR * 0.94);
      vig.addColorStop(0, `rgba(0, 0, 0, ${((0.28 + s.tension * 0.14) * s.intensity).toFixed(3)})`);
      vig.addColorStop(0.55, `rgba(0, 0, 0, ${(0.08 * s.intensity).toFixed(3)})`);
      vig.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = vig;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Contracting viscous horizon rings pulling inward toward the singularity
      if (!reduceMotion) {
        s.ringPhase = (s.ringPhase + dt * (0.34 + s.tension * 0.28) * (s.loading ? 1.45 : 1)) % 1;
        for (let i = 0; i < 3; i++) {
          const p = (s.ringPhase + i / 3) % 1;
          // Viscous linger at outer rim -> sudden snap accelerate near singularity
          const ringR = maxR * (0.98 - Math.pow(p, 2.05) * 0.9);
          const ringAlpha = Math.sin(p * Math.PI) * (0.1 + s.tension * 0.07) * s.intensity;
          if (ringAlpha <= 0.005) continue;
          ctx.strokeStyle = `rgba(247, 246, 243, ${ringAlpha.toFixed(3)})`;
          ctx.lineWidth = 0.75 + (1 - p) * 0.45;
          ctx.beginPath();
          ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // 3. Viscous-then-fast spiraling particles / filaments
      const list = particlesRef.current;
      for (let i = 0; i < list.length; i++) {
        const pt = list[i];
        if (!reduceMotion) {
          // Slow heavy drag near the edge, violent exponential whip near the core
          const viscousDrag = 0.22;
          const snapGravity = Math.pow(Math.max(0.0, 1 - pt.r), 2.35) * 4.4;
          pt.r -= pt.speedR * (viscousDrag + snapGravity) * boost * dt;
          pt.angle += (pt.angSpeed / Math.max(0.14, pt.r * pt.r + 0.14)) * 0.42 * boost * dt;
          if (pt.r <= 0.05) {
            list[i] = makeParticle(false);
            continue;
          }
        }

        const rimFade = Math.min(1, (1 - pt.r) / 0.12);
        const coreFade = Math.min(1, (pt.r - 0.04) / 0.18);
        const a = pt.alpha * rimFade * coreFade * s.intensity * (0.85 + s.tension * 0.25);
        if (a <= 0.01) continue;

        const rr = pt.r * maxR;
        const x1 = cx + Math.cos(pt.angle) * rr;
        const y1 = cy + Math.sin(pt.angle) * rr;

        const streakLen = (1.8 + Math.pow(1 - pt.r, 1.8) * 18.0) * pt.thick * (0.75 + s.tension * 0.55);
        const tailR = Math.min(maxR, rr + streakLen * 0.68);
        const tailAng = pt.angle - streakLen / Math.max(18, rr * 1.15);
        const x0 = cx + Math.cos(tailAng) * tailR;
        const y0 = cy + Math.sin(tailAng) * tailR;

        if (pt.r < 0.84) {
          ctx.strokeStyle = `rgba(247, 246, 243, ${a.toFixed(3)})`;
          ctx.lineWidth = (0.55 + pt.thick * 0.35) * (0.45 + pt.r * 0.65);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        } else {
          const sz = 0.9 + pt.seed * 0.85;
          ctx.fillStyle = `rgba(247, 246, 243, ${a.toFixed(3)})`;
          ctx.fillRect(x1 - sz * 0.5, y1 - sz * 0.5, sz, sz);
        }
      }

      // 4. Curved top-arc label ("Моя волна") + progressive infinite letter suction echoes
      const fontPx = Math.max(11, Math.min(14.5, Math.round(maxR * 0.084 * 2) / 2));
      if (layoutRef.current.label !== s.label || layoutRef.current.fontPx !== fontPx) {
        const measured = measureCurvedLabel(ctx, s.label, fontPx);
        layoutRef.current = { label: s.label, fontPx, glyphs: measured.glyphs };
      }

      const glyphs = layoutRef.current.glyphs;
      const baseTextR = maxR * 0.72;
      const textFont = `500 ${fontPx}px "Golos Text", system-ui, sans-serif`;
      ctx.font = textFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // Spawn infinite peeling letter echoes progressively faster as hover persists
      if (!reduceMotion && engaged && glyphs.length > 0) {
        const spawnInterval = Math.max(0.11, 0.28 - s.tension * 0.14) / (s.loading ? 1.45 : 1);
        s.spawnAcc += dt;
        while (s.spawnAcc >= spawnInterval && echoesRef.current.length < 34) {
          s.spawnAcc -= spawnInterval;
          // Walk through letters sequentially so every glyph keeps flowing inward endlessly
          const pick = glyphs[s.nextGlyphIdx % glyphs.length];
          s.nextGlyphIdx += 1;
          if (pick.char.trim()) {
            echoesRef.current.push({
              char: pick.char,
              baseAngle: -Math.PI * 0.5 + pick.offsetS / baseTextR,
              u: 0,
              duration: (1.55 + Math.random() * 0.55) / (0.85 + s.tension * 0.55),
              swirlDir: 1,
              alpha: 0.34 + s.tension * 0.22,
              seed: Math.random(),
            });
          }
        }
      }

      // Draw & advance sucked echo letters (viscous peel -> fast spaghettified spiral drop)
      const echoes = echoesRef.current;
      for (let i = echoes.length - 1; i >= 0; i--) {
        const e = echoes[i];
        e.u += dt / e.duration;
        if (e.u >= 1) {
          echoes.splice(i, 1);
          continue;
        }
        const u = e.u;
        // Slow viscous hang near the arc, then sudden fast whip straight to center
        const pull = Math.pow(u, 2.35);
        const rr = baseTextR * (1 - pull * 0.94);
        const ang = e.baseAngle + Math.pow(u, 1.9) * (0.62 + e.seed * 0.24) * e.swirlDir;
        const x = cx + Math.cos(ang) * rr;
        const y = cy + Math.sin(ang) * rr;

        // Spaghettification: narrows tangentially while stretching radially into the center
        const sx = Math.max(0.14, 1 - u * 0.78);
        const sy = 1 + Math.sin(u * Math.PI) * 1.15 - pull * 0.45;
        const fade = Math.sin((1 - u) * Math.PI * 0.5) * Math.min(1, u / 0.14);
        const a = e.alpha * fade * s.intensity;
        if (a <= 0.01) continue;

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang + Math.PI * 0.5);
        ctx.scale(sx, Math.max(0.2, sy));
        ctx.fillStyle = `rgba(247, 246, 243, ${a.toFixed(3)})`;
        ctx.fillText(e.char, 0, 0);
        ctx.restore();
      }

      // Draw the crisp, readable curved anchor label at the top dome (pulled subtly taut!)
      const globalDip = maxR * 0.045 * s.tension; // gentle progressive pull inward
      for (let i = 0; i < glyphs.length; i++) {
        const g = glyphs[i];
        if (!g.char.trim()) continue;
        // Endless subtle radial breathing ripple per letter as if fabric strained over a drain
        const wave = reduceMotion
          ? 0
          : Math.sin(s.clock * (1.8 + s.tension * 1.4) - g.phaseOffset) * (0.5 + s.tension * 0.5);
        const pullPx = globalDip + Math.max(0, wave) * (2.6 + s.tension * 2.2);
        const rr = baseTextR - pullPx;
        const ang = -Math.PI * 0.5 + g.offsetS / baseTextR;
        const x = cx + Math.cos(ang) * rr;
        const y = cy + Math.sin(ang) * rr;

        const stretchY = 1 + Math.max(0, wave) * (0.08 + s.tension * 0.08);
        const squeezeX = 1 - Math.max(0, wave) * 0.04;

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang + Math.PI * 0.5);
        ctx.scale(squeezeX, stretchY);
        ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
        ctx.shadowBlur = 10;
        ctx.fillStyle = `rgba(247, 246, 243, ${(0.92 * s.intensity).toFixed(3)})`;
        ctx.fillText(g.char, 0, 0);
        ctx.restore();
      }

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
 * On hover, a viscous-then-fast gravitational vortex pulls particles and echoing
 * letters inward from the curved top-arc label, with platform icons on the lower arc,
 * all strictly inside the obsidian core.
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
        {/* Unified vortex canvas: viscous+fast particles, horizon rings, curved top label & letter suction */}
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
