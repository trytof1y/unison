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
  onOpenArtistName?: (name: string) => void;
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
  onOpenArtistName,
}: PlayerBarProps) {
  const safeDuration = durationMs || track?.duration_ms || 0;
  const pct = safeDuration > 0 ? Math.min(100, (currentTimeMs / safeDuration) * 100) : 0;

  return (
    <div className="pointer-events-none shrink-0 px-4 pb-4 pt-2">
      <footer className="glass-pill pointer-events-auto mx-auto flex max-w-5xl items-center justify-between gap-4 rounded-full px-4 py-2.5 text-ink">
        {/* Left: Track info */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full border border-ink/10 bg-ink/[0.06]">
            {track?.artwork_url ? (
              <img src={track.artwork_url} alt="" className="h-full w-full object-cover grayscale-[20%]" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-ink/35">
                <Music2 className="h-4 w-4" />
              </div>
            )}
          </div>
          {track ? (
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight">{track.title}</div>
              <div className="truncate text-[11px] text-ink/55">
                {track.artists.length > 0 ? (
                  track.artists.map((a, i) => (
                    <span key={`${a}-${i}`}>
                      {i > 0 && ', '}
                      {onOpenArtistName ? (
                        <button type="button" onClick={() => onOpenArtistName(a)} className="hover:underline">
                          {a}
                        </button>
                      ) : (
                        a
                      )}
                    </span>
                  ))
                ) : (
                  'Неизвестный исполнитель'
                )}
              </div>
            </div>
          ) : (
            <div className="text-xs text-ink/45">Выберите трек</div>
          )}
          {track && (
            <button
              onClick={onToggleLike}
              className={`ml-1 rounded-full p-1.5 transition hover:bg-ink/10 ${
                liked ? 'text-ink' : 'text-ink/40 hover:text-ink'
              }`}
              title="В избранное"
            >
              <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-current' : ''}`} />
            </button>
          )}
        </div>

        {/* Center: Transport + Hairline progress */}
        <div className="flex w-full max-w-md flex-col items-center gap-1">
          <div className="flex items-center gap-2.5">
            <button
              onClick={onToggleShuffle}
              className={`rounded-full p-1.5 transition hover:bg-ink/10 ${
                shuffle ? 'bg-ink text-[#f7f6f3]' : 'text-ink/45'
              }`}
              title="Перемешать"
            >
              <Shuffle className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={onPrev}
              disabled={!track}
              className="rounded-full p-1.5 text-ink/75 transition hover:bg-ink/10 hover:text-ink disabled:opacity-30"
              title="Предыдущий"
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>
            <button
              onClick={onPlayPause}
              disabled={!track}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-[#f7f6f3] transition hover:scale-105 disabled:opacity-30"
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
              className="rounded-full p-1.5 text-ink/75 transition hover:bg-ink/10 hover:text-ink disabled:opacity-30"
              title="Следующий"
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
            <button
              onClick={onToggleRepeat}
              className={`rounded-full p-1.5 transition hover:bg-ink/10 ${
                repeat ? 'bg-ink text-[#f7f6f3]' : 'text-ink/45'
              }`}
              title="Повтор"
            >
              <Repeat className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex w-full items-center gap-2">
            <span className="w-9 text-right tabular-nums text-[10px] text-ink/50">
              {formatDuration(currentTimeMs)}
            </span>
            <div className="relative flex flex-1 items-center">
              <div className="h-[2px] w-full overflow-hidden rounded-full bg-ink/15">
                <div className="h-full bg-ink transition-[width] duration-150" style={{ width: `${pct}%` }} />
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(1, safeDuration)}
                step={250}
                value={Math.min(currentTimeMs, safeDuration)}
                onChange={(e) => onSeekMs(Number(e.target.value))}
                disabled={!track}
                className="absolute inset-0 h-4 w-full cursor-pointer opacity-0"
              />
            </div>
            <span className="w-9 tabular-nums text-[10px] text-ink/50">
              {formatDuration(safeDuration)}
            </span>
          </div>
        </div>

        {/* Right: Lyrics, EQ, Mini, Volume */}
        <div className="flex flex-1 items-center justify-end gap-1">
          <button
            onClick={() => onToggleRightTab('lyrics')}
            className={`rounded-full p-2 transition ${
              rightTab === 'lyrics' ? 'bg-ink text-[#f7f6f3]' : 'text-ink/55 hover:bg-ink/10 hover:text-ink'
            }`}
            title="Текст песни"
          >
            <Mic2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => onToggleRightTab('eq')}
            className={`rounded-full p-2 transition ${
              rightTab === 'eq' ? 'bg-ink text-[#f7f6f3]' : 'text-ink/55 hover:bg-ink/10 hover:text-ink'
            }`}
            title="Эквалайзер (10 полос)"
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>
          <button
            onClick={onToggleMini}
            className="rounded-full p-2 text-ink/55 transition hover:bg-ink/10 hover:text-ink"
            title="Мини-плеер (Ctrl+Shift+M)"
          >
            <Minimize2 className="h-4 w-4" />
          </button>
          <div className="ml-1 hidden items-center gap-2 sm:flex">
            <button
              onClick={() => onVolume(volume > 0 ? 0 : 0.8)}
              className="text-ink/55 transition hover:text-ink"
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
              className="studio-slider w-16"
            />
          </div>
        </div>
      </footer>
    </div>
  );
}
