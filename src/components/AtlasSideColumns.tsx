import { Loader2 } from 'lucide-react';
import type { LyricsResult, Track } from '../types';
import { formatDuration, trackUid } from '../lib/api';

interface AtlasLyricsProps {
  track: Track | null;
  lyrics: LyricsResult | null;
  loading: boolean;
  currentTimeMs: number;
  onSeekMs: (ms: number) => void;
}

/**
 * Editorial "Atlas" lyrics placed directly on the white cosmos —
 * zero glass cards, zero blur, zero borders.
 */
export function AtlasLyricsColumn({
  track,
  lyrics,
  loading,
  currentTimeMs,
  onSeekMs,
}: AtlasLyricsProps) {
  if (!track) return null;

  const lines = lyrics?.synced ? lyrics.lines : [];
  const activeIdx =
    lines.length > 0
      ? lines.reduce((acc, line, i) => (line.time_ms <= currentTimeMs + 250 ? i : acc), 0)
      : -1;

  // Show a calm 5-line window centered around the active lyric line
  const windowStart = activeIdx >= 0 ? Math.max(0, activeIdx - 2) : 0;
  const visibleLines = lines.slice(windowStart, windowStart + 5);

  return (
    <div className="pointer-events-auto flex w-60 flex-col justify-center space-y-3 text-left lg:w-72">
      <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-ink/35">
        <span>01 / Текст</span>
        {lyrics?.source && <span className="font-normal tracking-wider opacity-70">· {lyrics.source}</span>}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-[13px] text-ink/40">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Поиск текста…
        </div>
      ) : visibleLines.length > 0 ? (
        <div className="space-y-2.5">
          {visibleLines.map((line, offset) => {
            const idx = windowStart + offset;
            const isActive = idx === activeIdx;
            const isPast = idx < activeIdx;
            return (
              <button
                key={`${line.time_ms}-${idx}`}
                type="button"
                onClick={() => onSeekMs(line.time_ms)}
                className={`block w-full text-left leading-snug transition-all duration-300 ${
                  isActive
                    ? 'text-[17px] font-bold tracking-tight text-ink'
                    : isPast
                    ? 'text-[13px] text-ink/28 hover:text-ink/60'
                    : 'text-[13px] text-ink/45 hover:text-ink/80'
                }`}
              >
                {line.text || '…'}
              </button>
            );
          })}
        </div>
      ) : lyrics?.found && lyrics.plain_lyrics ? (
        <div className="line-clamp-6 whitespace-pre-line text-xs leading-relaxed text-ink/55">
          {lyrics.plain_lyrics}
        </div>
      ) : (
        <div className="text-xs text-ink/35">Текст не найден</div>
      )}
    </div>
  );
}

interface AtlasQueueProps {
  queue: Track[];
  currentTrack: Track | null;
  onPlayTrack: (track: Track, list: Track[]) => void;
}

/**
 * Editorial "Atlas" hairline queue placed directly on the white cosmos —
 * crisp 1px bottom dividers, solid black rule under the active track.
 */
export function AtlasQueueColumn({ queue, currentTrack, onPlayTrack }: AtlasQueueProps) {
  if (queue.length === 0) return null;

  const curUid = currentTrack ? trackUid(currentTrack) : null;
  const curIdx = curUid ? queue.findIndex((t) => trackUid(t) === curUid) : -1;
  const start = curIdx >= 0 ? Math.max(0, curIdx - 1) : 0;
  const visible = queue.slice(start, start + 6);

  return (
    <div className="pointer-events-auto flex w-60 flex-col justify-center text-right lg:w-72">
      <div className="pb-2 text-[11px] font-bold uppercase tracking-[0.22em] text-ink/35">
        Очередь · {queue.length}
      </div>

      <div className="space-y-0.5">
        {visible.map((t, offset) => {
          const uid = trackUid(t);
          const isActive = uid === curUid;
          const isLast = offset === visible.length - 1;
          return (
            <button
              key={`${uid}-${start + offset}`}
              type="button"
              onClick={() => onPlayTrack(t, queue)}
              className={`group flex w-full items-baseline justify-end gap-2.5 py-2 text-right transition ${
                isActive
                  ? 'border-b border-ink text-ink'
                  : isLast
                  ? 'text-ink/55 hover:text-ink'
                  : 'border-b border-ink/[0.13] text-ink/55 hover:border-ink/35 hover:text-ink'
              }`}
            >
              <span className={`min-w-0 flex-1 truncate text-[13px] ${isActive ? 'font-bold' : 'font-normal'}`}>
                {t.title}
              </span>
              <span className="shrink-0 tabular-nums text-[11px] opacity-50">
                {formatDuration(t.duration_ms)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
