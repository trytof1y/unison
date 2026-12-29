import type { MouseEvent } from 'react';
import { Maximize2, Music2, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import type { Track } from '../types';
import { formatDuration } from '../lib/api';
import { ProviderBadge } from './ProviderBadge';
import { tr } from '../lib/i18n';

interface MiniPlayerProps {
  track: Track | null;
  isPlaying: boolean;
  currentTimeMs: number;
  durationMs: number;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekMs: (ms: number) => void;
  onExpand: () => void;
}

export function MiniPlayer({
  track,
  isPlaying,
  currentTimeMs,
  durationMs,
  onPlayPause,
  onPrev,
  onNext,
  onSeekMs,
  onExpand,
}: MiniPlayerProps) {
  const safeDuration = durationMs || track?.duration_ms || 0;
  const handleDragStart = (e: MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, a, select, textarea, [data-no-drag]')) return;
    e.preventDefault();
    void window.pywebview?.api?.start_drag?.();
  };
  return (
    <div className="relative z-10 flex h-full w-full select-none flex-col justify-between p-4 text-ink">
      <div
        onMouseDown={handleDragStart}
        className="glass-panel flex cursor-grab items-center gap-3 rounded-2xl p-2.5 active:cursor-grabbing"
      >
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full border border-ink/10 bg-ink/[0.06]">
          {track?.artwork_url ? (
            <img src={track.artwork_url} alt="" className="h-full w-full object-cover grayscale-[20%]" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-ink/35">
              <Music2 className="h-5 w-5" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">
            {track ? track.title : 'Unison Mini'}
          </div>
          <div className="truncate text-[0.6875rem] text-ink/55">
            {track ? track.artists.join(', ') : tr('Ничего не играет', 'Nothing playing')}
          </div>
          {track && (
            <div className="mt-1">
              <ProviderBadge provider={track.provider} compact />
            </div>
          )}
        </div>
        <button
          onClick={onExpand}
          className="rounded-full p-2 text-ink/55 transition hover:bg-ink/10 hover:text-ink"
          aria-label={tr('Развернуть', 'Expand')}
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>

      <div className="glass-pill space-y-1.5 rounded-2xl px-3.5 py-2.5">
        <input
          type="range"
          min={0}
          max={Math.max(1, safeDuration)}
          step={250}
          value={Math.min(currentTimeMs, safeDuration)}
          onChange={(e) => onSeekMs(Number(e.target.value))}
          disabled={!track}
          className="studio-slider w-full"
        />
        <div className="flex items-center justify-between">
          <span className="tabular-nums text-[0.625rem] text-ink/50">{formatDuration(currentTimeMs)}</span>
          <div className="flex items-center gap-3">
            <button onClick={onPrev} className="text-ink/70 hover:text-ink">
              <SkipBack className="h-4 w-4 fill-current" />
            </button>
            <button
              onClick={onPlayPause}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-canvas transition hover:scale-105"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 translate-x-[1px] fill-current" />}
            </button>
            <button onClick={onNext} className="text-ink/70 hover:text-ink">
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
          </div>
          <span className="tabular-nums text-[0.625rem] text-ink/50">{formatDuration(safeDuration)}</span>
        </div>
      </div>
    </div>
  );
}
