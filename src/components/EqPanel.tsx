import { useEffect, useRef } from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { EQ_FREQUENCIES, formatFreqLabel, type AudioEngine } from '../lib/audioEngine';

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
}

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
}: EqPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const bins = new Uint8Array(32);

    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);
          const hasData = isPlaying && engineRef.current?.getSpectrum(bins);
          const barCount = 24;
          const gap = 3;
          const barW = (w - gap * (barCount - 1)) / barCount;
          const inkTriplet = (
            getComputedStyle(document.documentElement).getPropertyValue('--color-ink') || '10 10 12'
          ).trim();
          const inkCss = (a: number) => `rgb(${inkTriplet} / ${a})`;
          for (let i = 0; i < barCount; i++) {
            const val = hasData ? bins[Math.min(i, bins.length - 1)] / 255 : 0.04;
            const barH = Math.max(2, val * (h - 6));
            ctx.fillStyle = enabled ? (val > 0.72 ? inkCss(1) : inkCss(0.58)) : inkCss(0.18);
            ctx.beginPath();
            ctx.roundRect(i * (barW + gap), h - barH, barW, barH, 2);
            ctx.fill();
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [enabled, isPlaying, engineRef]);

  return (
    <div className="space-y-4 text-ink">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-ink" />
          <h3 className="text-sm font-semibold">Эквалайзер</h3>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onChange({ eq_preset: 'Flat', eq_gains: new Array(10).fill(0), preamp_db: 0, balance: 0 })}
            className="rounded-full p-1.5 text-ink/50 transition hover:bg-ink/10 hover:text-ink"
            title="Сбросить"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => onChange({ eq_enabled: !enabled })}
            className={`rounded-full px-2.5 py-1 text-[0.6875rem] font-semibold transition ${
              enabled ? 'bg-ink text-canvas' : 'bg-ink/10 text-ink/55 hover:text-ink'
            }`}
          >
            {enabled ? 'Вкл' : 'Выкл'}
          </button>
        </div>
      </div>

      {/* Live Spectrum */}
      <div className="overflow-hidden rounded-xl border border-ink/10 bg-white/55 px-2.5 pt-2.5 pb-1.5">
        <canvas ref={canvasRef} width={300} height={46} className="h-11 w-full" />
      </div>

      {/* Presets */}
      <div className="flex flex-wrap gap-1.5">
        {Object.keys(presets).map((name) => (
          <button
            key={name}
            onClick={() => onChange({ eq_preset: name, eq_gains: [...presets[name]] })}
            className={`rounded-full border px-2.5 py-1 text-[0.6875rem] transition ${
              preset === name
                ? 'border-ink bg-ink text-canvas font-medium'
                : 'border-ink/12 bg-white/50 text-ink/65 hover:text-ink'
            }`}
          >
            {name}
          </button>
        ))}
      </div>

      {/* 10-band sliders */}
      <div className="rounded-xl border border-ink/10 bg-white/55 p-3">
        <div className="grid grid-cols-10 gap-1">
          {EQ_FREQUENCIES.map((freq, idx) => {
            const val = gains[idx] ?? 0;
            const pct = ((val + 12) / 24) * 100;
            return (
              <div key={freq} className="flex flex-col items-center gap-1.5">
                <span className="tabular-nums text-[0.5625rem] text-ink/55">
                  {val > 0 ? `+${val.toFixed(0)}` : val.toFixed(0)}
                </span>
                <div className="relative flex h-28 w-5 items-center justify-center">
                  <div className="h-full w-[2px] rounded-full bg-ink/15" />
                  <div
                    className={`absolute bottom-1/2 w-[2px] rounded-full ${enabled ? 'bg-ink' : 'bg-ink/30'}`}
                    style={
                      val >= 0
                        ? { height: `${(val / 12) * 50}%`, bottom: '50%' }
                        : { height: `${(-val / 12) * 50}%`, top: '50%', bottom: 'auto' }
                    }
                  />
                  <div
                    className={`pointer-events-none absolute h-2.5 w-3.5 rounded-sm border border-canvas ${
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
                    onChange={(e) => {
                      const next = [...gains];
                      next[idx] = parseFloat(e.target.value);
                      onChange({ eq_gains: next, eq_preset: 'Custom' });
                    }}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
                    aria-label={`${freq} Hz`}
                  />
                </div>
                <span className="tabular-nums text-[0.5625rem] font-medium text-ink/50">
                  {formatFreqLabel(freq)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Preamp & Balance */}
      <div className="space-y-3 rounded-xl border border-ink/10 bg-white/55 p-3">
        <div>
          <div className="mb-1 flex justify-between text-[0.6875rem]">
            <span className="text-ink/55">Preamp</span>
            <span className="tabular-nums font-medium">{preampDb > 0 ? `+${preampDb.toFixed(1)}` : preampDb.toFixed(1)} дБ</span>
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
          <div className="mb-1 flex justify-between text-[0.6875rem]">
            <span className="text-ink/55">Баланс L / R</span>
            <span className="tabular-nums font-medium">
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
