import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import type { LyricsResult, QueueSource, Track } from '../types';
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

export function formatQueueSourceLabel(
  source: QueueSource | null | undefined,
  currentTrack: Track | null,
): string {
  if (source) {
    if (source.kind === 'album') {
      return source.artist ? `Альбом · ${source.artist} — ${source.title}` : `Альбом · ${source.title}`;
    }
    if (source.kind === 'playlist') {
      return source.artist ? `Плейлист · ${source.artist} — ${source.title}` : `Плейлист · ${source.title}`;
    }
    if (source.kind === 'artist') return `Исполнитель · ${source.title}`;
    if (source.kind === 'wave') return `Волна · ${source.title}`;
    if (source.kind === 'search') return `Поиск · «${source.title}»`;
    if (source.kind === 'liked') return 'Избранное';
    if (source.kind === 'history') return 'История';
  }
  if (currentTrack) {
    const artist = currentTrack.artists.join(', ');
    if (currentTrack.album) {
      return artist ? `${artist} — ${currentTrack.album}` : currentTrack.album;
    }
    return artist;
  }
  return '';
}

interface AtlasQueueProps {
  queue: Track[];
  currentTrack: Track | null;
  queueSource?: QueueSource | null;
  queueEpoch: number;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onOpenQueue?: () => void;
}

const VISIBLE_ROWS = 6;
const ROW_H = 38;

/**
 * Editorial "Atlas" hairline queue placed directly on the white cosmos —
 * crisp 1px bottom dividers, solid black rule under the active track,
 * scrolls starting on the 3rd track, always keeps 6 tracks visible at end of queue,
 * glides smoothly on scroll, and cascades in from the right edge whenever a new queue loads.
 */
export function AtlasQueueColumn({
  queue,
  currentTrack,
  queueSource,
  queueEpoch,
  onPlayTrack,
  onOpenQueue,
}: AtlasQueueProps) {
  const curUid = currentTrack ? trackUid(currentTrack) : null;
  const curIdx = curUid ? queue.findIndex((t) => trackUid(t) === curUid) : -1;
  const visibleCount = Math.min(VISIBLE_ROWS, queue.length);
  const maxStart = Math.max(0, queue.length - visibleCount);
  // Keep active track on the 3rd row (index 2) once reached; never shrink below 6 rows at the end
  const targetStart = Math.max(0, Math.min(curIdx >= 0 ? curIdx - 2 : 0, maxStart));

  const prevStartRef = useRef(targetStart);
  const prevEpochRef = useRef(queueEpoch);
  const [entering, setEntering] = useState(true);
  const [anim, setAnim] = useState<{
    sliceStart: number;
    sliceEnd: number;
    translateY: number;
    animate: boolean;
  }>(() => ({
    sliceStart: targetStart,
    sliceEnd: Math.min(queue.length, targetStart + VISIBLE_ROWS),
    translateY: 0,
    animate: false,
  }));

  useLayoutEffect(() => {
    const epochChanged = prevEpochRef.current !== queueEpoch;
    const prevStart = prevStartRef.current;

    if (epochChanged || queue.length === 0) {
      prevEpochRef.current = queueEpoch;
      prevStartRef.current = targetStart;
      setAnim({
        sliceStart: targetStart,
        sliceEnd: Math.min(queue.length, targetStart + VISIBLE_ROWS),
        translateY: 0,
        animate: false,
      });
      return;
    }

    if (prevStart === targetStart) {
      // Queue may have grown (e.g. wave auto-extension) while window stayed put
      setAnim({
        sliceStart: targetStart,
        sliceEnd: Math.min(queue.length, targetStart + VISIBLE_ROWS),
        translateY: 0,
        animate: false,
      });
      return;
    }

    // Build union slice covering both old and new viewport so rows glide seamlessly
    const sliceStart = Math.min(prevStart, targetStart);
    const sliceEnd = Math.min(queue.length, Math.max(prevStart, targetStart) + VISIBLE_ROWS);
    const fromY = -(prevStart - sliceStart) * ROW_H;
    const toY = -(targetStart - sliceStart) * ROW_H;
    prevStartRef.current = targetStart;

    setAnim({ sliceStart, sliceEnd, translateY: fromY, animate: false });

    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setAnim({ sliceStart, sliceEnd, translateY: toY, animate: true });
      });
    });

    const settleTimer = window.setTimeout(() => {
      setAnim({
        sliceStart: targetStart,
        sliceEnd: Math.min(queue.length, targetStart + VISIBLE_ROWS),
        translateY: 0,
        animate: false,
      });
    }, 480);

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      window.clearTimeout(settleTimer);
    };
  }, [targetStart, queueEpoch, queue.length]);

  useEffect(() => {
    prevStartRef.current = targetStart;
    setEntering(true);
    const t = window.setTimeout(() => setEntering(false), 900);
    return () => window.clearTimeout(t);
  }, [queueEpoch]);

  if (queue.length === 0) return null;

  const sourceLabel = formatQueueSourceLabel(queueSource, currentTrack);
  const rendered = queue.slice(anim.sliceStart, anim.sliceEnd);

  return (
    <div className="pointer-events-auto flex w-60 flex-col justify-center text-right lg:w-72">
      <button
        key={`hdr-${queueEpoch}`}
        type="button"
        onClick={onOpenQueue}
        title="Открыть полную очередь в медиатеке"
        style={{ animationDelay: '0ms' }}
        className="queue-row-in group flex w-full flex-col items-end pb-2 text-right focus:outline-none"
      >
        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.22em] text-ink/40 transition group-hover:text-ink">
          <ChevronRight className="h-3 w-3 opacity-0 transition group-hover:translate-x-0.5 group-hover:opacity-80" />
          Очередь · {queue.length}
        </span>
        {sourceLabel && (
          <span className="mt-0.5 max-w-full truncate text-[11px] font-normal text-ink/50 transition group-hover:text-ink/80">
            {sourceLabel}
          </span>
        )}
      </button>

      {/* Clipped 6-row viewport with smooth vertical transform glide */}
      <div
        key={`list-${queueEpoch}`}
        className="overflow-hidden"
        style={{ height: visibleCount * ROW_H }}
      >
        <div
          style={{
            transform: `translate3d(0, ${anim.translateY}px, 0)`,
            transition: anim.animate ? 'transform 440ms cubic-bezier(0.16, 1, 0.3, 1)' : 'none',
            willChange: anim.animate ? 'transform' : 'auto',
          }}
        >
          {rendered.map((t, relIdx) => {
            const absIdx = anim.sliceStart + relIdx;
            const uid = trackUid(t);
            const isActive = absIdx === curIdx;
            const isLast = absIdx === queue.length - 1;
            const slotIdx = Math.max(0, Math.min(VISIBLE_ROWS - 1, absIdx - targetStart));
            return (
              <button
                key={`${uid}-${absIdx}`}
                type="button"
                onClick={() => onPlayTrack(t, queue)}
                style={{
                  height: ROW_H,
                  animationDelay: entering ? `${45 + slotIdx * 55}ms` : undefined,
                }}
                className={`${entering ? 'queue-row-in ' : ''}group flex w-full items-center justify-end gap-2.5 text-right transition-colors ${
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
    </div>
  );
}
