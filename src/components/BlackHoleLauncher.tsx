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
  len: number;
  alpha: number;
  seed: number;
}

function makeParticle(randomStart = false): SuctionParticle {
  return {
    angle: Math.random() * Math.PI * 2,
    r: randomStart ? 0.12 + Math.random() * 0.86 : 0.92 + Math.random() * 0.08,
    speedR: 0.24 + Math.random() * 0.34,
    angSpeed: 0.55 + Math.random() * 0.85,
    len: 0.8 + Math.random() * 1.1,
    alpha: 0.22 + Math.random() * 0.48,
    seed: Math.random(),
  };
}

function CoreSuctionCanvas({
  diameter,
  active,
  loading,
}: {
  diameter: number;
  active: boolean;
  loading: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ active, loading, intensity: 0, ringPhase: 0 });
  const particlesRef = useRef<SuctionParticle[]>([]);

  useEffect(() => {
    stateRef.current.active = active;
    stateRef.current.loading = loading;
  }, [active, loading]);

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
      particlesRef.current = Array.from({ length: 108 }, () => makeParticle(true));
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
      const target = s.active || s.loading ? 1 : 0;
      const ease = target > s.intensity ? 6.5 : 3.2;
      s.intensity += (target - s.intensity) * Math.min(1, dt * ease);

      ctx.clearRect(0, 0, diameter, diameter);

      if (s.intensity < 0.01) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      const cx = diameter * 0.5;
      const cy = diameter * 0.5;
      const maxR = diameter * 0.5;
      const boost = s.loading ? 1.85 : 1.0;

      // Subtle deepening vignette pulling the eye toward the center singularity
      const vig = ctx.createRadialGradient(cx, cy, maxR * 0.02, cx, cy, maxR * 0.96);
      vig.addColorStop(0, `rgba(0, 0, 0, ${(0.52 * s.intensity).toFixed(3)})`);
      vig.addColorStop(0.55, `rgba(0, 0, 0, ${(0.18 * s.intensity).toFixed(3)})`);
      vig.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = vig;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.fill();

      // Contracting hairline horizon rings pulled inward into the singularity
      if (!reduceMotion) {
        s.ringPhase = (s.ringPhase + dt * (s.loading ? 0.68 : 0.42)) % 1;
        for (let i = 0; i < 2; i++) {
          const p = (s.ringPhase + i * 0.5) % 1; // 0 = rim, 1 = center
          const ringR = maxR * (0.98 - Math.pow(p, 1.35) * 0.88);
          const ringAlpha = Math.sin(p * Math.PI) * 0.14 * s.intensity;
          if (ringAlpha <= 0.004) continue;
          ctx.strokeStyle = `rgba(247, 246, 243, ${ringAlpha.toFixed(3)})`;
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Sharp spiraling micro-streaks accelerating inward (real Keplerian feel)
      const list = particlesRef.current;
      for (let i = 0; i < list.length; i++) {
        const pt = list[i];
        if (!reduceMotion) {
          const gravityAccel = 0.45 + (1 - pt.r) * 2.15;
          pt.r -= pt.speedR * gravityAccel * boost * dt;
          pt.angle += (pt.angSpeed / Math.max(0.18, pt.r)) * (0.55 + 0.45 * boost) * dt;
          if (pt.r <= 0.06) {
            list[i] = makeParticle(false);
            continue;
          }
        }

        // Smooth fade in near rim, peak mid-fall, fade into pitch black at singularity
        const rimFade = Math.min(1, (1 - pt.r) / 0.14);
        const coreFade = Math.min(1, (pt.r - 0.05) / 0.2);
        const a = pt.alpha * rimFade * coreFade * s.intensity;
        if (a <= 0.01) continue;

        const rr = pt.r * maxR;
        const x1 = cx + Math.cos(pt.angle) * rr;
        const y1 = cy + Math.sin(pt.angle) * rr;

        // Slight inward tail pointing opposite to velocity vector (spiral streak)
        const streakLen = (2.2 + (1 - pt.r) * 11.5) * pt.len * (s.loading ? 1.3 : 1);
        const tailR = Math.min(maxR, rr + streakLen * 0.72);
        const tailAng = pt.angle - streakLen / Math.max(24, rr * 1.35);
        const x0 = cx + Math.cos(tailAng) * tailR;
        const y0 = cy + Math.sin(tailAng) * tailR;

        if (pt.r < 0.78) {
          ctx.strokeStyle = `rgba(247, 246, 243, ${a.toFixed(3)})`;
          ctx.lineWidth = 0.65 + pt.len * 0.22;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        } else {
          // Outer edge starts as crisp micro-grain speck before stretching inward
          const sz = 0.8 + pt.seed * 0.75;
          ctx.fillStyle = `rgba(247, 246, 243, ${a.toFixed(3)})`;
          ctx.fillRect(x1 - sz * 0.5, y1 - sz * 0.5, sz, sz);
        }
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
 * On hover, a gravitational suction pulls micro-streaks inward while the wave title
 * and an arc of platform icons emerge STRICTLY INSIDE the obsidian core.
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
        {/* In-core gravitational suction effect (clipped strictly to event horizon) */}
        <CoreSuctionCanvas diameter={diameter} active={hovered} loading={loading} />

        {/* Main click surface (no Play button — the suction itself invites the click) */}
        <button
          type="button"
          onClick={handleCoreClick}
          aria-label={isCurrentWavePlaying ? `Пауза: ${currentMeta.label}` : `Запустить: ${currentMeta.label}`}
          title={isCurrentWavePlaying ? `Пауза: ${currentMeta.label}` : currentMeta.label}
          className="absolute inset-0 z-10 flex cursor-pointer flex-col items-center justify-center rounded-full bg-transparent text-[#f7f6f3] focus:outline-none"
        >
          <div
            className={`mt-6 flex flex-col items-center gap-1 transition-all duration-500 ease-out ${
              hovered || loading ? 'translate-y-0 opacity-100' : 'translate-y-1.5 opacity-0'
            }`}
          >
            <span
              key={currentMeta.id}
              className="bh-title-in text-[15px] font-medium tracking-[0.01em] text-[#f7f6f3]/90"
              style={{ textShadow: '0 2px 14px rgba(0, 0, 0, 0.92)' }}
            >
              {currentMeta.label}
            </span>
            {statusWhisper ? (
              <span
                className="text-[11px] font-normal text-[#f7f6f3]/45"
                style={{ textShadow: '0 1px 10px rgba(0, 0, 0, 0.9)' }}
              >
                {statusWhisper}
              </span>
            ) : null}
          </div>
        </button>

        {/* Orbital arc of platform icons STRICTLY INSIDE the black core */}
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
