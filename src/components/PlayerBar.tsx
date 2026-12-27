import {
  Heart,
  Loader2,
  Mic2,
  Minimize2,
  Music2,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Track } from '../types';
import { formatDuration } from '../lib/api';
import { ProviderBadge } from './ProviderBadge';

interface PlayerBarProps {
  track: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTimeMs: number;
  durationMs: number;
  volume: number;
  shuffle: boolean;
  repeat: boolean;
  liked: boolean;
  rightTab: 'lyrics' | 'eq' | null;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekMs: (ms: number) => void;
  onVolume: (v: number) => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onToggleLike: () => void;
  onToggleRightTab: (tab: 'lyrics' | 'eq') => void;
  onToggleMini: () => void;
}

export function PlayerBar({
  track,
  isPlaying,
  isBuffering,
  currentTimeMs,
  durationMs,
  volume,
  shuffle,
  repeat,
  liked,
  rightTab,
  onPlayPause,
  onPrev,
  onNext,
  onSeekMs,
  onVolume,
  onToggleShuffle,
  onToggleRepeat,
  onToggleLike,
  onToggleRightTab,
  onToggleMini,
}: PlayerBarProps) {
  const safeDuration = durationMs || track?.duration_ms || 0;

  return (
    <footer className="flex h-20 shrink-0 items-center justify-between gap-4 border-t border-border bg-surface/95 px-4 backdrop-blur">
      {/* Left: Track info */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-elevated">
          {track?.artwork_url ? (
            <img src={track.artwork_url} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-zinc-600">
              <Music2 className="h-5 w-5" />
            </div>
          )}
        </div>
        {track ? (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium text-zinc-100">{track.title}</span>
              <div className="hidden lg:block">
                <ProviderBadge provider={track.provider} compact />
              </div>
            </div>
            <div className="truncate text-xs text-zinc-400">
              {track.artists.join(', ') || 'Неизвестный исполнитель'}
            </div>
          </div>
        ) : (
          <div className="text-xs text-zinc-500">Выберите трек для воспроизведения</div>
        )}
        {track && (
          <button
            onClick={onToggleLike}
            className={`ml-1 rounded-md p-1.5 transition hover:bg-hover ${
              liked ? 'text-accent' : 'text-zinc-500 hover:text-zinc-200'
            }`}
            title="В избранное"
          >
            <Heart className={`h-4 w-4 ${liked ? 'fill-accent' : ''}`} />
          </button>
        )}
      </div>

      {/* Center: Transport + Progress */}
      <div className="flex w-full max-w-lg flex-col items-center gap-1.5">
        <div className="flex items-center gap-3">
          <button
            onClick={onToggleShuffle}
            className={`rounded-md p-1.5 transition hover:bg-hover ${shuffle ? 'text-accent' : 'text-zinc-400'}`}
            title="Перемешать"
          >
            <Shuffle className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onPrev}
            disabled={!track}
            className="rounded-md p-1.5 text-zinc-200 transition hover:bg-hover disabled:opacity-40"
            title="Предыдущий"
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>
          <button
            onClick={onPlayPause}
            disabled={!track}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-100 text-black transition hover:scale-105 hover:bg-accent disabled:opacity-40"
            title={isPlaying ? 'Пауза (Пробел)' : 'Воспроизвести (Пробел)'}
          >
            {isBuffering ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 translate-x-[1px] fill-current" />
            )}
          </button>
          <button
            onClick={onNext}
            disabled={!track}
            className="rounded-md p-1.5 text-zinc-200 transition hover:bg-hover disabled:opacity-40"
            title="Следующий"
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>
          <button
            onClick={onToggleRepeat}
            className={`rounded-md p-1.5 transition hover:bg-hover ${repeat ? 'text-accent' : 'text-zinc-400'}`}
            title="Повтор"
          >
            <Repeat className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex w-full items-center gap-2.5">
          <span className="w-10 text-right tabular-nums text-[11px] text-zinc-400">
            {formatDuration(currentTimeMs)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(1, safeDuration)}
            step={250}
            value={Math.min(currentTimeMs, safeDuration)}
            onChange={(e) => onSeekMs(Number(e.target.value))}
            disabled={!track}
            className="studio-slider flex-1"
          />
          <span className="w-10 tabular-nums text-[11px] text-zinc-400">
            {formatDuration(safeDuration)}
          </span>
        </div>
      </div>

      {/* Right: Lyrics, EQ, Mini, Volume */}
      <div className="flex flex-1 items-center justify-end gap-1.5">
        <button
          onClick={() => onToggleRightTab('lyrics')}
          className={`rounded-md p-2 transition hover:bg-hover ${
            rightTab === 'lyrics' ? 'bg-accent-soft text-accent' : 'text-zinc-400'
          }`}
          title="Текст песни"
        >
          <Mic2 className="h-4 w-4" />
        </button>
        <button
          onClick={() => onToggleRightTab('eq')}
          className={`rounded-md p-2 transition hover:bg-hover ${
            rightTab === 'eq' ? 'bg-accent-soft text-accent' : 'text-zinc-400'
          }`}
          title="Эквалайзер (10 полос)"
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
        <button
          onClick={onToggleMini}
          className="rounded-md p-2 text-zinc-400 transition hover:bg-hover hover:text-zinc-100"
          title="Мини-плеер (Ctrl+Shift+M)"
        >
          <Minimize2 className="h-4 w-4" />
        </button>
        <div className="ml-1 hidden items-center gap-2 sm:flex">
          <button
            onClick={() => onVolume(volume > 0 ? 0 : 0.8)}
            className="text-zinc-400 transition hover:text-zinc-100"
            title="Звук"
          >
            {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => onVolume(parseFloat(e.target.value))}
            className="studio-slider w-20"
          />
        </div>
      </div>
    </footer>
  );
}
