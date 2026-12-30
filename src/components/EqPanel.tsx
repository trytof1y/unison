import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { EQ_FREQUENCIES, formatFreqLabel, type AudioEngine } from '../lib/audioEngine';
import { isWindowVisible, onWindowVisibleChange } from '../lib/windowVisibility';
import { tr } from '../lib/i18n';

interface EqPanelProps {
  enabled: boolean;
  preset: string;
  gains: number[];
  preampDb: number;
  balance: number;
  presets: Record<string, number[]>;
  isPlaying: boolean;
  engineRef: React.MutableRefObject<AudioEngine | null>;
  onChange: (next: {
    eq_enabled?: boolean;
    eq_preset?: string;
    eq_gains?: number[];
    preamp_db?: number;
    balance?: number;
  }) => void;
  onClose?: () => void;
}

const PAD_L = 38;
const PAD_R = 18;
const PAD_T = 18;
const PAD_B = 18;

/**
 * Wide desktop parametric equalizer console inspired by Braun / FabFilter / Atlas:
 * zero nested cards, zero phone-style stacks, one wide interactive curve + live spectrum,
 * inline underline presets, and a single crisp Preamp / Balance rail at the bottom.
 */
export function EqPanel({
  enabled,
  preset,
  gains,
  preampDb,
  balance,
  presets,
  isPlaying,
  engineRef,
  onChange,
  onClose,
}: EqPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingBandRef = useRef<number | null>(null);
  const [hoverBand, setHoverBand] = useState<number | null>(null);

  const stateRef = useRef({ gains, enabled, hoverBand });
  stateRef.current = { gains, enabled, hoverBand };

  const drawGraph = useCallback((bins: Uint8Array | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, canvas.clientWidth || 680);
    const ch = Math.max(1, canvas.clientHeight || 190);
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

    const plotW = Math.max(1, cw - PAD_L - PAD_R);
    const plotH = Math.max(1, ch - PAD_T - PAD_B);
    const midY = PAD_T + plotH * 0.5;

    // dB horizontal reference hairlines & crisp labels
    ctx.font = '500 10px "Golos Text", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const ticks: Array<{ db: number; label: string; solid?: boolean }> = [
      { db: 12, label: '+12' },
      { db: 6, label: '+6' },
      { db: 0, label: '0', solid: true },
      { db: -6, label: '−6' },
      { db: -12, label: '−12' },
    ];
    for (const t of ticks) {
      const y = Math.round(midY - (t.db / 12) * (plotH * 0.5)) + 0.5;
      ctx.strokeStyle = t.solid ? ink(0.18) : ink(0.065);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD_L, y);
      ctx.lineTo(cw - PAD_R, y);
      ctx.stroke();

      ctx.fillStyle = t.solid ? ink(0.55) : ink(0.32);
      ctx.fillText(t.label, PAD_L - 10, y);
    }

    // Vertical band guides
    for (let i = 0; i < EQ_FREQUENCIES.length; i++) {
      const x = Math.round(PAD_L + (i / (EQ_FREQUENCIES.length - 1)) * plotW) + 0.5;
      ctx.strokeStyle = hb === i ? ink(0.16) : ink(0.045);
      ctx.beginPath();
      ctx.moveTo(x, PAD_T);
      ctx.lineTo(x, PAD_T + plotH);
      ctx.stroke();
    }

    // Subtle live spectrum behind the curve
    if (bins) {
      const barCount = 56;
      const gap = 3;
      const barW = Math.max(1.5, (plotW - gap * (barCount - 1)) / barCount);
      ctx.fillStyle = ink(eqOn ? 0.11 : 0.055);
      for (let i = 0; i < barCount; i++) {
        const idx = Math.min(bins.length - 1, Math.floor((i / barCount) * bins.length * 0.92));
        const val = bins[idx] / 255;
        const barH = Math.max(1, val * plotH * 0.9);
        const x = PAD_L + i * (barW + gap);
        ctx.fillRect(x, PAD_T + plotH - barH, barW, barH);
      }
    }

    // Band node coordinates
    const pts = EQ_FREQUENCIES.map((_, i) => {
      const val = Math.max(-12, Math.min(12, g[i] ?? 0));
      const x = PAD_L + (i / (EQ_FREQUENCIES.length - 1)) * plotW;
      const y = midY - (val / 12) * (plotH * 0.5);
      return { x, y, val };
    });

    // Smooth Catmull-Rom / cubic Bezier curve
    const traceCurve = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];
        ctx.bezierCurveTo(
          p1.x + (p2.x - p0.x) / 6,
          p1.y + (p2.y - p0.y) / 6,
          p2.x - (p3.x - p1.x) / 6,
          p2.y - (p3.y - p1.y) / 6,
          p2.x,
          p2.y,
        );
      }
    };

    // Delicate monochrome wash relative to 0 dB centerline
    traceCurve();
    ctx.lineTo(pts[pts.length - 1].x, midY);
    ctx.lineTo(pts[0].x, midY);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, PAD_T, 0, PAD_T + plotH);
    grad.addColorStop(0, ink(eqOn ? 0.14 : 0.04));
    grad.addColorStop(0.5, ink(eqOn ? 0.03 : 0.01));
    grad.addColorStop(1, ink(eqOn ? 0.12 : 0.04));
    ctx.fillStyle = grad;
    ctx.fill();

    // Precision response curve
    traceCurve();
    ctx.strokeStyle = ink(eqOn ? 0.92 : 0.28);
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // Control handles
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const active = hb === i || draggingBandRef.current === i;
      if (active) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2);
        ctx.fillStyle = ink(0.08);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, active ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = eqOn ? ink(1) : ink(0.32);
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = bg;
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    const bins = new Uint8Array(64);
    let raf = 0;
    let lastTs = 0;
    let disposed = false;
    const drawNow = () => {
      const hasData = isPlaying && engineRef.current?.getSpectrum(bins);
      drawGraph(hasData ? bins : null);
    };
    const tick = (ts: number) => {
      raf = 0;
      if (disposed || !isPlaying || !isWindowVisible()) return;
      if (lastTs === 0 || ts - lastTs >= 33) {
        lastTs = ts;
        drawNow();
      }
      raf = requestAnimationFrame(tick);
    };
    const unsubVis = onWindowVisibleChange((vis) => {
      if (!vis) {
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      } else if (isPlaying && !disposed && !raf) {
        lastTs = 0;
        drawNow();
        raf = requestAnimationFrame(tick);
      }
    });
    if (isWindowVisible()) drawNow();
    if (isPlaying && isWindowVisible()) raf = requestAnimationFrame(tick);
    const themeObs = new MutationObserver(() => {
      if (isWindowVisible()) drawNow();
    });
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const canvas = canvasRef.current;
    const ro = canvas ? new ResizeObserver(() => { if (isWindowVisible()) drawNow(); }) : null;
    if (canvas && ro) ro.observe(canvas);
    return () => {
      disposed = true;
      ro?.disconnect();
      themeObs.disconnect();
      unsubVis();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [isPlaying, enabled, gains, hoverBand, engineRef, drawGraph]);

  const setBand = useCallback((idx: number, val: number) => {
    const clamped = Math.max(-12, Math.min(12, Math.round(val * 2) / 2));
    const next = [...stateRef.current.gains];
    next[idx] = clamped;
    onChange({ eq_gains: next, eq_preset: 'Custom', eq_enabled: true });
  }, [onChange]);

  useEffect(() => {
    const onTvStep = (ev: Event) => {
      const detail = (ev as CustomEvent<{ idx?: number; delta?: number }>).detail;
      if (typeof detail?.idx !== 'number' || typeof detail?.delta !== 'number') return;
      const cur = stateRef.current.gains[detail.idx] ?? 0;
      setHoverBand(detail.idx);
      setBand(detail.idx, cur + detail.delta);
    };
    window.addEventListener('unison-eq-step', onTvStep);
    return () => window.removeEventListener('unison-eq-step', onTvStep);
  }, [setBand]);

  const bandFromPointer = (clientX: number, rect: DOMRect) => {
    const plotW = Math.max(1, rect.width - PAD_L - PAD_R);
    const normX = Math.max(0, Math.min(1, (clientX - rect.left - PAD_L) / plotW));
    return Math.round(normX * (EQ_FREQUENCIES.length - 1));
  };

  const updateFromPointer = (clientX: number, clientY: number, forceBand?: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return -1;
    const rect = canvas.getBoundingClientRect();
    const idx = forceBand ?? bandFromPointer(clientX, rect);
    const plotH = Math.max(1, rect.height - PAD_T - PAD_B);
    const normY = Math.max(0, Math.min(1, (clientY - rect.top - PAD_T) / plotH));
    setBand(idx, (0.5 - normY) * 24);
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

  return (
    <div className="flex flex-col text-ink">
      {/* Mobile Touch-First 10-Band Equalizer */}
      <div className="flex flex-col gap-3 px-1 pb-2 pt-1 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold tracking-tight text-ink">
            {tr('Эквалайзер', 'Equalizer')}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetAll}
              aria-label={tr('Сбросить EQ', 'Reset EQ')}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-ink/[0.08] text-ink/70 active:scale-90"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChange({ eq_enabled: !enabled })}
              className={`h-8 rounded-full px-3.5 text-xs font-bold transition active:scale-95 ${
                enabled ? 'bg-ink text-canvas' : 'bg-ink/[0.08] text-ink/60'
              }`}
            >
              {enabled ? tr('Вкл', 'On') : tr('Выкл', 'Off')}
            </button>
          </div>
        </div>

        {/* Horizontal preset chips */}
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {Object.keys(presets).map((name) => {
            const active = preset === name;
            return (
              <button
                key={name}
                type="button"
                onClick={() => onChange({ eq_preset: name, eq_gains: [...presets[name]], eq_enabled: true })}
                className={`h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 ${
                  active ? 'bg-ink text-canvas' : 'bg-ink/[0.08] text-ink/70'
                }`}
              >
                {name}
              </button>
            );
          })}
        </div>

        {/* Thumb-friendly 10-band horizontal faders (tap freq label to reset band to 0) */}
        <div className="space-y-1">
          {EQ_FREQUENCIES.map((freq, idx) => {
            const val = gains[idx] ?? 0;
            return (
              <div key={freq} className="flex h-9 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setBand(idx, 0)}
                  className="w-11 shrink-0 text-left tabular-nums text-[0.72rem] font-semibold text-ink/60 active:text-ink"
                >
                  {formatFreqLabel(freq)}
                </button>
                <div className="relative flex flex-1 items-center">
                  <div className="h-[3px] w-full rounded-full bg-ink/15">
                    <div className="pointer-events-none absolute left-1/2 top-1/2 h-2.5 w-[1px] -translate-y-1/2 bg-ink/30" />
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={val}
                    onChange={(e) => setBand(idx, parseFloat(e.target.value))}
                    className="studio-slider absolute inset-0 h-full w-full cursor-pointer"
                    aria-label={`${formatFreqLabel(freq)} Hz`}
                  />
                </div>
                <span className={`w-10 shrink-0 text-right tabular-nums text-[0.72rem] font-semibold ${val !== 0 && enabled ? 'text-ink' : 'text-ink/45'}`}>
                  {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
                </span>
              </div>
            );
          })}
        </div>

        {/* Preamp & Balance */}
        <div className="mt-1 space-y-2 border-t border-ink/[0.08] pt-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onChange({ preamp_db: 0 })}
              className="w-14 shrink-0 text-left text-[0.7rem] font-semibold uppercase tracking-wider text-ink/55"
            >
              Preamp
            </button>
            <input
              type="range"
              min={-12}
              max={12}
              step={0.5}
              value={preampDb}
              onChange={(e) => onChange({ preamp_db: parseFloat(e.target.value) })}
              className="studio-slider min-w-0 flex-1"
            />
            <span className="w-12 shrink-0 text-right tabular-nums text-[0.72rem] font-semibold">
              {preampDb > 0 ? `+${preampDb.toFixed(1)}` : preampDb.toFixed(1)} {tr('дБ', 'dB')}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onChange({ balance: 0 })}
              className="w-14 shrink-0 text-left text-[0.7rem] font-semibold uppercase tracking-wider text-ink/55"
            >
              {tr('Баланс', 'Bal')}
            </button>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.05}
              value={balance}
              onChange={(e) => onChange({ balance: parseFloat(e.target.value) })}
              className="studio-slider min-w-0 flex-1"
            />
            <span className="w-12 shrink-0 text-right tabular-nums text-[0.72rem] font-semibold">
              {balance === 0 ? tr('Ц', 'C') : balance < 0 ? `L ${Math.round(-balance * 100)}` : `R ${Math.round(balance * 100)}`}
            </span>
          </div>
        </div>
      </div>

      {/* Desktop wide interactive equalizer console (unchanged) */}
      <div className="hidden flex-col md:flex">
      {/* Crisp single-line desktop header with underline presets */}
      <div className="flex items-center justify-between gap-4 border-b border-ink/[0.08] px-5 py-3">
        <div className="flex min-w-0 items-center gap-5">
          <span className="shrink-0 text-[0.6875rem] font-bold uppercase tracking-[0.22em] text-ink/50">
            {tr('Эквалайзер', 'Equalizer')}
          </span>
          <div className="flex min-w-0 items-center gap-3.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {Object.keys(presets).map((name) => {
              const active = preset === name;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => onChange({ eq_preset: name, eq_gains: [...presets[name]], eq_enabled: true })}
                  className={`shrink-0 border-b pb-0.5 text-xs transition ${
                    active
                      ? 'border-ink font-semibold text-ink'
                      : 'border-transparent text-ink/45 hover:text-ink/85'
                  }`}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={resetAll}
            className="rounded-full p-1.5 text-ink/45 transition hover:bg-ink/[0.08] hover:text-ink"
            aria-label={tr('Сбросить все настройки EQ', 'Reset all EQ settings')}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onChange({ eq_enabled: !enabled })}
            className={`rounded-full px-3 py-1 text-[0.6875rem] font-semibold tracking-wide transition ${
              enabled
                ? 'bg-ink text-canvas'
                : 'bg-ink/[0.08] text-ink/55 hover:bg-ink/[0.14] hover:text-ink'
            }`}
          >
            {enabled ? tr('Вкл', 'On') : tr('Выкл', 'Off')}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-1.5 text-ink/45 transition hover:bg-ink/[0.08] hover:text-ink"
              aria-label={tr('Закрыть эквалайзер', 'Close equalizer')}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Wide interactive frequency response curve + live spectrum */}
      <div className="px-2 pt-3">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const idx = updateFromPointer(e.clientX, e.clientY);
            if (idx >= 0) {
              draggingBandRef.current = idx;
              setHoverBand(idx);
            }
          }}
          onPointerMove={(e) => {
            if (draggingBandRef.current !== null) {
              updateFromPointer(e.clientX, e.clientY, draggingBandRef.current);
              return;
            }
            const idx = bandFromPointer(e.clientX, e.currentTarget.getBoundingClientRect());
            setHoverBand(idx);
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
          onWheel={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const idx = bandFromPointer(e.clientX, e.currentTarget.getBoundingClientRect());
            setHoverBand(idx);
            setBand(idx, (gains[idx] ?? 0) + (e.deltaY < 0 ? 0.5 : -0.5));
          }}
          onDoubleClick={(e) => {
            const idx = bandFromPointer(e.clientX, e.currentTarget.getBoundingClientRect());
            setBand(idx, 0);
          }}
          className="h-44 w-full cursor-crosshair touch-none select-none"
          aria-label={tr('Тяните точки · колесо мыши — шаг 0.5 дБ · двойной клик — сброс полосы', 'Drag handles · scroll — 0.5 dB step · double-click — reset band')}
        />

        {/* Crisp 10-band readout row aligned beneath the curve (wheel + double-click editable) */}
        <div
          className="grid grid-cols-10 pb-3 pt-1"
          style={{ paddingLeft: PAD_L - 12, paddingRight: PAD_R - 12 }}
        >
          {EQ_FREQUENCIES.map((freq, idx) => {
            const val = gains[idx] ?? 0;
            const isHover = hoverBand === idx;
            return (
                <button
                  key={freq}
                  type="button"
                  data-eq-band-idx={idx}
                  onClick={() => setBand(idx, 0)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      e.stopPropagation();
                      setBand(idx, val + 0.5);
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      e.stopPropagation();
                      setBand(idx, val - 0.5);
                    }
                  }}
                  onMouseEnter={() => setHoverBand(idx)}
                  onMouseLeave={() => {
                    if (draggingBandRef.current === null) setHoverBand(null);
                  }}
                  onWheel={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setBand(idx, val + (e.deltaY < 0 ? 0.5 : -0.5));
                  }}
                  aria-label={`${formatFreqLabel(freq)} Hz: ${val > 0 ? '+' : ''}${val.toFixed(1)} dB (${tr('↑/↓ шаг 0.5 дБ · OK сброс', '↑/↓ 0.5 dB step · OK reset')})`}
                  className={`flex flex-col items-center gap-0.5 rounded-lg py-1 transition ${
                    isHover ? 'bg-ink/[0.06]' : 'hover:bg-ink/[0.04]'
                  }`}
                >
                <span className={`tabular-nums text-[0.6875rem] ${isHover || val !== 0 ? 'font-semibold text-ink' : 'text-ink/45'}`}>
                  {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
                </span>
                <span className="tabular-nums text-[0.5625rem] uppercase tracking-wider text-ink/40">
                  {formatFreqLabel(freq)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Single minimal bottom rail: Preamp | Balance L / R */}
      <div className="grid grid-cols-1 gap-4 border-t border-ink/[0.08] px-5 py-3 sm:grid-cols-2 sm:gap-8">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onChange({ preamp_db: 0 })}
            className="w-16 shrink-0 text-left text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-ink/50 transition hover:text-ink"
            aria-label={tr('Сбросить Preamp в 0 дБ', 'Reset Preamp to 0 dB')}
          >
            Preamp
          </button>
          <input
            type="range"
            min={-12}
            max={12}
            step={0.5}
            value={preampDb}
            onChange={(e) => onChange({ preamp_db: parseFloat(e.target.value) })}
            className="studio-slider min-w-0 flex-1"
            aria-label="Preamp"
          />
          <span className="w-14 shrink-0 text-right tabular-nums text-[0.6875rem] font-semibold">
            {preampDb > 0 ? `+${preampDb.toFixed(1)}` : preampDb.toFixed(1)} {tr('дБ', 'dB')}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onChange({ balance: 0 })}
            className="w-16 shrink-0 text-left text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-ink/50 transition hover:text-ink"
            aria-label={tr('Сбросить баланс в центр', 'Reset balance to center')}
          >
            {tr('Баланс', 'Balance')}
          </button>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={balance}
            onChange={(e) => onChange({ balance: parseFloat(e.target.value) })}
            className="studio-slider min-w-0 flex-1"
            aria-label={tr('Баланс L/R', 'L/R Balance')}
          />
          <span className="w-14 shrink-0 text-right tabular-nums text-[0.6875rem] font-semibold">
            {balance === 0 ? tr('Центр', 'Center') : balance < 0 ? `L ${Math.round(-balance * 100)}%` : `R ${Math.round(balance * 100)}%`}
          </span>
        </div>
      </div>
      </div>
    </div>
  );
}
