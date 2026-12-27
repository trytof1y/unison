import { Maximize2, Music2, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import type { Track } from '../types';
import { formatDuration } from '../lib/api';
import { ProviderBadge } from './ProviderBadge';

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
  return (
    <div className="flex h-full w-full flex-col justify-between bg-canvas p-4">
      <div className="flex items-center gap-3">
        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-elevated">
          {track?.artwork_url ? (
            <img src={track.artwork_url} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-zinc-600">
              <Music2 className="h-6 w-6" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-zinc-100">
            {track ? track.title : 'Unison Mini'}
          </div>
          <div className="truncate text-xs text-zinc-400">
            {track ? track.artists.join(', ') : 'Ничего не играет'}
          </div>
          {track && (
            <div className="mt-1">
              <ProviderBadge provider={track.provider} compact />
            </div>
          )}
        </div>
        <button
          onClick={onExpand}
          className="rounded-md p-2 text-zinc-400 transition hover:bg-hover hover:text-zinc-100"
          title="Развернуть"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-2">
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
          <span className="tabular-nums text-[10px] text-zinc-400">{formatDuration(currentTimeMs)}</span>
          <div className="flex items-center gap-3">
            <button onClick={onPrev} className="text-zinc-300 hover:text-white">
              <SkipBack className="h-4 w-4 fill-current" />
            </button>
            <button
              onClick={onPlayPause}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-black hover:brightness-110"
            >
              {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 translate-x-[1px] fill-current" />}
            </button>
            <button onClick={onNext} className="text-zinc-300 hover:text-white">
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
          </div>
          <span className="tabular-nums text-[10px] text-zinc-400">{formatDuration(safeDuration)}</span>
        </div>
      </div>
    </div>
  );
}
