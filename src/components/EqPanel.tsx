import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { EQ_FREQUENCIES, formatFreqLabel, type AudioEngine } from '../lib/audioEngine';

interface EqPanelProps {
  enabled: boolean;
  preset: string;
  gains: number[];
  preampDb: number;
  balance: number;
  volume?: number;
  presets: Record<string, number[]>;
  isPlaying: boolean;
  engineRef: React.MutableRefObject<AudioEngine | null>;
  onVolume?: (v: number) => void;
  onChange: (next: {
    eq_enabled?: boolean;
    eq_preset?: string;
    eq_gains?: number[];
    preamp_db?: number;
    balance?: number;
  }) => void;
}

const VOLUME_STEPS = [0, 0.25, 0.5, 0.75, 1];

export function EqPanel({
  enabled,
  preset,
  gains,
  preampDb,
  balance,
  volume,
  presets,
  isPlaying,
  engineRef,
  onVolume,
  onChange,
}: EqPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingBandRef = useRef<number | null>(null);
  const [hoverBand, setHoverBand] = useState<number | null>(null);
  const lastVolRef = useRef(0.8);
  if (typeof volume === 'number' && volume > 0.02) {
    lastVolRef.current = volume;
  }

  const stateRef = useRef({ gains, enabled, isPlaying, hoverBand });
  stateRef.current = { gains, enabled, isPlaying, hoverBand };

  const drawCurveAndSpectrum = useCallback(
    (bins: Uint8Array | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(1, canvas.clientWidth || 320);
      const ch = Math.max(1, canvas.clientHeight || 132);
      const tw = Math.round(cw * dpr);
      const th = Math.round(ch * dpr);
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      const { gains: g, enabled: eqOn, hoverBand: hb } = stateRef.current;
      const rootStyle = getComputedStyle(document.documentElement);
      const inkTriplet = (rootStyle.getPropertyValue('--color-ink') || '10 10 12').trim();
      const canvasTriplet = (rootStyle.getPropertyValue('--color-canvas') || '247 246 243').trim();
      const ink = (a: number) => `rgb(${inkTriplet} / ${a})`;
      const bg = `rgb(${canvasTriplet})`;

      const padX = 14;
      const padY = 14;
      const plotW = cw - padX * 2;
      const plotH = ch - padY * 2;
      const midY = padY + plotH / 2;

      // Subtle horizontal reference grid (+12 / 0 / -12 dB)
      ctx.strokeStyle = ink(0.08);
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      for (const ratio of [0, 0.5, 1]) {
        const y = Math.round(padY + plotH * ratio) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padX, y);
        ctx.lineTo(cw - padX, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Solid faint zero line
      ctx.strokeStyle = ink(0.14);
      ctx.beginPath();
      ctx.moveTo(padX, Math.round(midY) + 0.5);
      ctx.lineTo(cw - padX, Math.round(midY) + 0.5);
      ctx.stroke();

      // Background live spectrum bars
      if (bins) {
        const barCount = 32;
        const gap = 3;
        const barW = (plotW - gap * (barCount - 1)) / barCount;
        ctx.fillStyle = ink(eqOn ? 0.14 : 0.08);
        for (let i = 0; i < barCount; i++) {
          const val = bins[Math.min(i, bins.length - 1)] / 255;
          const barH = Math.max(2, val * (plotH * 0.88));
          const x = padX + i * (barW + gap);
          ctx.beginPath();
          ctx.roundRect(x, padY + plotH - barH, barW, barH, 1.5);
          ctx.fill();
        }
      }

      // Compute 10 EQ node coordinates
      const pts = EQ_FREQUENCIES.map((_, i) => {
        const val = Math.max(-12, Math.min(12, g[i] ?? 0));
        const x = padX + (i / (EQ_FREQUENCIES.length - 1)) * plotW;
        const y = midY - (val / 12) * (plotH * 0.5);
        return { x, y, val };
      });

      // Smooth cubic curve path
      const traceSmooth = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[Math.max(0, i - 1)];
          const p1 = pts[i];
          const p2 = pts[i + 1];
          const p3 = pts[Math.min(pts.length - 1, i + 2)];
          const cp1x = p1.x + (p2.x - p0.x) / 6;
          const cp1y = p1.y + (p2.y - p0.y) / 6;
          const cp2x = p2.x - (p3.x - p1.x) / 6;
          const cp2y = p2.y - (p3.y - p1.y) / 6;
          ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
        }
      };

      // Soft area fill relative to 0 dB centerline
      traceSmooth();
      ctx.lineTo(pts[pts.length - 1].x, midY);
      ctx.lineTo(pts[0].x, midY);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padY, 0, padY + plotH);
      grad.addColorStop(0, ink(eqOn ? 0.2 : 0.06));
      grad.addColorStop(0.5, ink(eqOn ? 0.05 : 0.02));
      grad.addColorStop(1, ink(eqOn ? 0.16 : 0.05));
      ctx.fillStyle = grad;
      ctx.fill();

      // Main EQ response line
      traceSmooth();
      ctx.strokeStyle = ink(eqOn ? 0.92 : 0.3);
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      // Interactive control handles
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        const isActive = hb === i || draggingBandRef.current === i;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isActive ? 5.5 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = eqOn ? ink(1) : ink(0.35);
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = bg;
        ctx.stroke();
      }
    },
    [],
  );

  // Run 60fps spectrum loop strictly while playing; draw single crisp frame when paused
  useEffect(() => {
    const bins = new Uint8Array(40);
    let raf = 0;
    const tick = () => {
      const hasData = isPlaying && engineRef.current?.getSpectrum(bins);
      drawCurveAndSpectrum(hasData ? bins : null);
      if (isPlaying) {
        raf = requestAnimationFrame(tick);
      }
    };
    tick();
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [isPlaying, enabled, gains, hoverBand, engineRef, drawCurveAndSpectrum]);

  const updateBandFromPointer = (clientX: number, clientY: number, forceBand?: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return -1;
    const rect = canvas.getBoundingClientRect();
    const padX = 14;
    const padY = 14;
    const plotW = Math.max(1, rect.width - padX * 2);
    const plotH = Math.max(1, rect.height - padY * 2);
    const normX = Math.max(0, Math.min(1, (clientX - rect.left - padX) / plotW));
    const idx =
      forceBand ?? Math.round(normX * (EQ_FREQUENCIES.length - 1));
    const normY = Math.max(0, Math.min(1, (clientY - rect.top - padY) / plotH));
    const rawDb = (0.5 - normY) * 24;
    const db = Math.round(rawDb * 2) / 2;
    const next = [...gains];
    next[idx] = Math.max(-12, Math.min(12, db));
    onChange({ eq_gains: next, eq_preset: 'Custom', eq_enabled: true });
    return idx;
  };

  const resetAll = () => {
    onChange({
      eq_preset: 'Flat',
      eq_gains: new Array(10).fill(0),
      preamp_db: 0,
      balance: 0,
    });
  };

  const setBand = (idx: number, val: number) => {
    const clamped = Math.max(-12, Math.min(12, Math.round(val * 2) / 2));
    const next = [...gains];
    next[idx] = clamped;
    onChange({ eq_gains: next, eq_preset: 'Custom', eq_enabled: true });
  };

  const volPct = typeof volume === 'number' ? Math.round(volume * 100) : 0;

  return (
    <div className="space-y-4 text-ink">
      {/* Volume control card */}
      {typeof volume === 'number' && onVolume && (
        <div
          onWheel={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const delta = e.deltaY < 0 ? 0.04 : -0.04;
            onVolume(Math.max(0, Math.min(1, Math.round((volume + delta) * 100) / 100)));
          }}
          className="rounded-2xl border border-ink/[0.09] bg-ink/[0.03] p-3.5"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <button
              type="button"
              onClick={() => onVolume(volume > 0 ? 0 : lastVolRef.current)}
              className="inline-flex items-center gap-2 text-xs font-medium text-ink/75 transition hover:text-ink"
              title="Выключить / включить звук"
            >
              {volume === 0 ? (
                <VolumeX className="h-4 w-4 text-ink/50" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
              <span>Громкость</span>
            </button>
            <span className="tabular-nums text-lg font-bold leading-none tracking-tight">
              {volPct}%
            </span>
          </div>

          {/* Filled minimalist volume track */}
          <div className="relative flex h-6 items-center">
            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-ink/[0.12]">
              <div
                className="h-full rounded-full bg-ink transition-[width] duration-75"
                style={{ width: `${volPct}%` }}
              />
            </div>
            <div
              className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-canvas bg-ink shadow-sm"
              style={{ left: `${volPct}%` }}
            />
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => onVolume(parseFloat(e.target.value))}
              aria-label="Громкость"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>

          {/* Quick percentage stops */}
          <div className="mt-2.5 grid grid-cols-5 gap-1">
            {VOLUME_STEPS.map((st) => {
              const active = Math.abs(volume - st) < 0.025;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => onVolume(st)}
                  className={`rounded-lg py-1 text-[0.625rem] font-semibold tabular-nums transition ${
                    active
                      ? 'bg-ink text-canvas'
                      : 'bg-ink/[0.05] text-ink/60 hover:bg-ink/[0.1] hover:text-ink'
                  }`}
                >
                  {Math.round(st * 100)}%
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* EQ Header */}
      <div className="flex items-center justify-between pt-0.5">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 text-ink/70" />
          <span className="text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/55">
            Эквалайзер
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={resetAll}
            className="rounded-full p-1.5 text-ink/45 transition hover:bg-ink/[0.08] hover:text-ink"
            title="Сбросить эквалайзер, Preamp и баланс"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onChange({ eq_enabled: !enabled })}
            className={`rounded-full px-2.5 py-1 text-[0.6875rem] font-semibold transition ${
              enabled
                ? 'bg-ink text-canvas'
                : 'bg-ink/[0.08] text-ink/55 hover:bg-ink/[0.14] hover:text-ink'
            }`}
          >
            {enabled ? 'Вкл' : 'Выкл'}
          </button>
        </div>
      </div>

      {/* Interactive response curve + live spectrum */}
      <div className="overflow-hidden rounded-2xl border border-ink/[0.09] bg-ink/[0.03] px-1 pt-1 pb-2">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const idx = updateBandFromPointer(e.clientX, e.clientY);
            if (idx >= 0) {
              draggingBandRef.current = idx;
              setHoverBand(idx);
            }
          }}
          onPointerMove={(e) => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            if (draggingBandRef.current !== null) {
              updateBandFromPointer(e.clientX, e.clientY, draggingBandRef.current);
              return;
            }
            const rect = canvas.getBoundingClientRect();
            const normX = Math.max(0, Math.min(1, (e.clientX - rect.left - 14) / Math.max(1, rect.width - 28)));
            setHoverBand(Math.round(normX * (EQ_FREQUENCIES.length - 1)));
          }}
          onPointerUp={() => {
            draggingBandRef.current = null;
          }}
          onPointerCancel={() => {
            draggingBandRef.current = null;
          }}
          onPointerLeave={() => {
            if (draggingBandRef.current === null) setHoverBand(null);
          }}
          onDoubleClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const normX = Math.max(0, Math.min(1, (e.clientX - rect.left - 14) / Math.max(1, rect.width - 28)));
            setBand(Math.round(normX * (EQ_FREQUENCIES.length - 1)), 0);
          }}
          className="h-32 w-full cursor-ns-resize touch-none select-none"
          title="Тяните точки, чтобы менять АЧХ · двойной клик — сбросить полосу"
        />
        <div className="flex items-center justify-between px-3 text-[0.5625rem] font-medium tabular-nums text-ink/40">
          <span>32</span>
          <span>
            {hoverBand !== null
              ? `${formatFreqLabel(EQ_FREQUENCIES[hoverBand])} · ${
                  (gains[hoverBand] ?? 0) > 0 ? `+${(gains[hoverBand] ?? 0).toFixed(1)}` : (gains[hoverBand] ?? 0).toFixed(1)
                } дБ`
              : '+12 / 0 / −12 дБ'}
          </span>
          <span>16k</span>
        </div>
      </div>

      {/* Presets */}
      <div className="flex flex-wrap gap-1.5">
        {Object.keys(presets).map((name) => {
          const active = preset === name;
          return (
            <button
              key={name}
              type="button"
              onClick={() => onChange({ eq_preset: name, eq_gains: [...presets[name]], eq_enabled: true })}
              className={`rounded-full border px-2.5 py-1 text-[0.6875rem] transition ${
                active
                  ? 'border-ink bg-ink font-semibold text-canvas'
                  : 'border-ink/[0.12] bg-ink/[0.03] text-ink/65 hover:border-ink/30 hover:text-ink'
              }`}
            >
              {name}
            </button>
          );
        })}
      </div>

      {/* Precision 10-band vertical faders */}
      <div className="rounded-2xl border border-ink/[0.09] bg-ink/[0.03] p-3">
        <div className="grid grid-cols-10 gap-1">
          {EQ_FREQUENCIES.map((freq, idx) => {
            const val = gains[idx] ?? 0;
            const pct = ((val + 12) / 24) * 100;
            return (
              <div
                key={freq}
                onWheel={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setBand(idx, val + (e.deltaY < 0 ? 0.5 : -0.5));
                }}
                onDoubleClick={() => setBand(idx, 0)}
                className="group flex flex-col items-center gap-1.5"
                title="Колесо — шаг 0.5 дБ · двойной клик — сброс в 0"
              >
                <span className={`tabular-nums text-[0.5625rem] transition ${hoverBand === idx ? 'font-semibold text-ink' : 'text-ink/50'}`}>
                  {val > 0 ? `+${val.toFixed(0)}` : val.toFixed(0)}
                </span>
                <div className="relative flex h-24 w-5 items-center justify-center">
                  <div className="h-full w-[2px] rounded-full bg-ink/[0.14]" />
                  <div
                    className={`absolute w-[2px] rounded-full transition-colors ${enabled ? 'bg-ink' : 'bg-ink/30'}`}
                    style={
                      val >= 0
                        ? { height: `${(val / 12) * 50}%`, bottom: '50%' }
                        : { height: `${(-val / 12) * 50}%`, top: '50%' }
                    }
                  />
                  <div
                    className={`pointer-events-none absolute h-2.5 w-3.5 rounded-full border-2 border-canvas transition-transform group-hover:scale-110 ${
                      enabled ? 'bg-ink' : 'bg-ink/40'
                    }`}
                    style={{ bottom: `calc(${pct}% - 5px)` }}
                  />
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={val}
                    onChange={(e) => setBand(idx, parseFloat(e.target.value))}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
                    aria-label={`${freq} Hz`}
                  />
                </div>
                <span className="tabular-nums text-[0.5625rem] font-medium text-ink/45">
                  {formatFreqLabel(freq)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Preamp & Balance */}
      <div className="space-y-3 rounded-2xl border border-ink/[0.09] bg-ink/[0.03] p-3.5">
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[0.6875rem]">
            <button
              type="button"
              onClick={() => onChange({ preamp_db: 0 })}
              className="text-ink/55 transition hover:text-ink"
              title="Нажмите, чтобы сбросить в 0 дБ"
            >
              Preamp
            </button>
            <span className="tabular-nums font-semibold">
              {preampDb > 0 ? `+${preampDb.toFixed(1)}` : preampDb.toFixed(1)} дБ
            </span>
          </div>
          <input
            type="range"
            min={-12}
            max={12}
            step={0.5}
            value={preampDb}
            onChange={(e) => onChange({ preamp_db: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[0.6875rem]">
            <button
              type="button"
              onClick={() => onChange({ balance: 0 })}
              className="text-ink/55 transition hover:text-ink"
              title="Нажмите, чтобы отцентрировать баланс"
            >
              Баланс L / R
            </button>
            <span className="tabular-nums font-semibold">
              {balance === 0 ? 'Центр' : balance < 0 ? `L ${Math.round(-balance * 100)}%` : `R ${Math.round(balance * 100)}%`}
            </span>
          </div>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={balance}
            onChange={(e) => onChange({ balance: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>
      </div>
    </div>
  );
}
