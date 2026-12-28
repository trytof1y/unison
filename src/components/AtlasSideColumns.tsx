import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ClipboardPaste, ExternalLink, Trash2 } from 'lucide-react';
import type { LyricsAvailabilityFlag, LyricsResult, QueueSource, Track } from '../types';
import { formatDuration, openExternalUrl, trackUid } from '../lib/api';
import { BASE_ROOT_FONT_PX, computeUiScale } from '../lib/uiScale';
import { LyricsSourceSwitcher } from './LyricsSourceSwitcher';

interface LyricSection {
  heading?: string;
  isChorus: boolean;
  lines: string[];
}

function parseLyricSections(raw: string): LyricSection[] {
  const rows = raw.split(/\r?\n/);
  const sections: LyricSection[] = [];
  let cur: LyricSection = { isChorus: false, lines: [] };

  const pushCur = () => {
    if (cur.heading || cur.lines.length > 0) {
      sections.push(cur);
    }
    cur = { isChorus: false, lines: [] };
  };

  for (const r of rows) {
    const line = r.trim();
    const tagMatch = line.match(/^\[([^\]]+)\]$/);
    if (tagMatch) {
      pushCur();
      const heading = tagMatch[1].trim();
      const isChorus = /chorus|припев|hook|хук|drop|дроп|refrain/i.test(heading);
      cur = { heading, isChorus, lines: [] };
      continue;
    }
    if (!line) {
      if (cur.lines.length > 0) pushCur();
      continue;
    }
    cur.lines.push(line);
  }
  pushCur();
  return sections;
}

const VISIBLE_ROWS = 6;
const ROW_H_REM = 2.375; // 38px at scale 1.0
const LYRICS_VIEWPORT_H_REM = VISIBLE_ROWS * ROW_H_REM; // 14.25rem = 228px at scale 1.0
const LYRICS_LINE_GAP_REM = 0.875; // 14px at scale 1.0
const LYRICS_FOCUS_GAP_REM = 1.75; // 28px at scale 1.0

function getCurrentRootPx(): number {
  if (typeof window === 'undefined') return BASE_ROOT_FONT_PX;
  return BASE_ROOT_FONT_PX * computeUiScale(window.innerWidth, window.innerHeight);
}

interface AtlasLyricsProps {
  track: Track | null;
  lyrics: LyricsResult | null;
  loading: boolean;
  switchingSource?: boolean;
  onSelectSource?: (sourceId: string) => void;
  focusMode?: boolean;
  onToggleFocus?: () => void;
  currentTimeMs: number;
  durationMs?: number;
  autoFollowPlain?: boolean;
  focusFontScale?: number;
  onOpenGeniusPaste?: () => void;
  onDeleteCustomLyrics?: () => void;
  onSeekMs: (ms: number) => void;
}

/**
 * Editorial "Atlas" lyrics placed directly on the white cosmos —
 * zero glass cards, zero blur, zero borders/dividers. Matches AtlasQueueColumn's
 * block size (6×38px top-aligned), uses identical spacing between every line,
 * keeps the active line pinned to vertical center using GPU-only scaling (zero reflow),
 * and expands into a giant cinema reading canvas when the user clicks "Текст".
 */
export function AtlasLyricsColumn({
  track,
  lyrics,
  loading,
  switchingSource = false,
  onSelectSource,
  focusMode = false,
  onToggleFocus,
  currentTimeMs,
  durationMs = 0,
  autoFollowPlain = true,
  focusFontScale = 1.0,
  onOpenGeniusPaste,
  onDeleteCustomLyrics,
  onSeekMs,
}: AtlasLyricsProps) {
  const lines = lyrics?.synced ? lyrics.lines : [];
  const plainLines = !lyrics?.synced && lyrics?.found && lyrics.plain_lyrics
    ? lyrics.plain_lyrics
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const hasSynced = lines.length > 0;
  const hasPlain = plainLines.length > 0;
  const manualEmpty = Boolean(!hasSynced && !hasPlain && lyrics?.source_id);
  const hasAny = Boolean(track && !loading && (hasSynced || hasPlain || manualEmpty));
  const lyricsKey = hasAny && track
    ? `${trackUid(track)}:${lyrics?.source_id || 'auto'}:${hasSynced ? lines.length : `p${plainLines.length}`}`
    : '';

  const activeIdx =
    hasSynced
      ? lines.reduce((acc, line, i) => (line.time_ms <= currentTimeMs + 250 ? i : acc), 0)
      : -1;

  const listRef = useRef<HTMLDivElement | null>(null);
  const plainScrollRef = useRef<HTMLDivElement | null>(null);
  const plainUserScrollUntilRef = useRef(0);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const prevKeyRef = useRef(lyricsKey);
  const prevFocusRef = useRef(focusMode);
  const activeIdxRef = useRef(activeIdx);
  activeIdxRef.current = activeIdx;
  const [entering, setEntering] = useState(true);
  const [normalViewportH, setNormalViewportH] = useState(() =>
    Math.round(LYRICS_VIEWPORT_H_REM * getCurrentRootPx()),
  );
  const [focusViewportH, setFocusViewportH] = useState(() =>
    typeof window !== 'undefined' ? Math.min(Math.round(window.innerHeight * 0.74), 700) : 580,
  );
  const viewportHRef = useRef(focusMode ? focusViewportH : normalViewportH);
  const [scrollState, setScrollState] = useState<{ y: number; animate: boolean }>({
    y: 0,
    animate: false,
  });

  useEffect(() => {
    const onResize = () => {
      setNormalViewportH(Math.round(LYRICS_VIEWPORT_H_REM * getCurrentRootPx()));
      setFocusViewportH(Math.min(Math.round(window.innerHeight * 0.74), 700));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const viewportH = focusMode ? focusViewportH : normalViewportH;
  const lineGap = focusMode ? `${LYRICS_FOCUS_GAP_REM}rem` : `${LYRICS_LINE_GAP_REM}rem`;
  viewportHRef.current = viewportH;

  const measureCenterY = (idx: number, vpH: number): number => {
    const activeEl = idx >= 0 ? lineRefs.current[idx] : null;
    if (!activeEl) return 0;
    const activeCenter = activeEl.offsetTop + activeEl.offsetHeight / 2;
    return -(activeCenter - vpH / 2);
  };

  // Pin active line strictly to vertical center; snap immediately (no re-scroll) on track/mode/size change
  useLayoutEffect(() => {
    const keyChanged = prevKeyRef.current !== lyricsKey;
    const focusChanged = prevFocusRef.current !== focusMode;
    if (keyChanged) prevKeyRef.current = lyricsKey;
    if (focusChanged) prevFocusRef.current = focusMode;

    if (!hasSynced || !listRef.current) {
      setScrollState({ y: 0, animate: false });
      return;
    }

    const nextY = measureCenterY(activeIdx, viewportH);
    setScrollState((prev) => {
      if (!keyChanged && !focusChanged && Math.abs(prev.y - nextY) < 0.5) return prev;
      return { y: nextY, animate: !keyChanged && !focusChanged };
    });
  }, [activeIdx, lyricsKey, hasSynced, lines.length, focusMode, viewportH]);

  // Keep active line pinned dead-center with animate:false if container width/font settles after switch
  useEffect(() => {
    const el = listRef.current;
    if (!el || !hasSynced) return;
    const ro = new ResizeObserver(() => {
      const nextY = measureCenterY(activeIdxRef.current, viewportHRef.current);
      setScrollState((prev) => (Math.abs(prev.y - nextY) < 0.5 ? prev : { y: nextY, animate: false }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasSynced, lyricsKey, focusMode]);

  useEffect(() => {
    if (!lyricsKey) return;
    setEntering(true);
    plainUserScrollUntilRef.current = 0;
    const t = window.setTimeout(() => setEntering(false), 1100);
    return () => window.clearTimeout(t);
  }, [lyricsKey]);

  // Gently auto-follow unsynced plain lyrics by playback progress (never chains scroll to page/player)
  useEffect(() => {
    if (!autoFollowPlain || !hasPlain || hasSynced) return;
    const el = plainScrollRef.current;
    if (!el || durationMs <= 0) return;
    if (performance.now() < plainUserScrollUntilRef.current) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 4) return;
    const pct = Math.max(0, Math.min(1, currentTimeMs / durationMs));
    const target = Math.max(0, Math.min(maxScroll, ((pct - 0.12) / 0.78) * maxScroll));
    if (Math.abs(el.scrollTop - target) > 2) {
      el.scrollTop += (target - el.scrollTop) * 0.25;
    }
  }, [autoFollowPlain, hasPlain, hasSynced, currentTimeMs, durationMs, lyricsKey, focusMode]);

  // Hide completely when there is no track, while loading, or when auto-fetch found nothing
  if (!hasAny) return null;

  return (
    <div
      className={`pointer-events-auto flex flex-col justify-start text-left ${
        focusMode ? 'w-[min(60vw,1060px)]' : 'w-60 lg:w-72'
      }`}
      style={{ minHeight: focusMode ? viewportH + 34 : `${LYRICS_VIEWPORT_H_REM + 2.125}rem` }}
    >
      <div className="relative z-20 flex items-center gap-1 pb-3 text-[0.6875rem] font-bold uppercase tracking-[0.2em] text-ink/40">
        {onToggleFocus ? (
          <button
            key={`lhdr-${lyricsKey}`}
            type="button"
            onClick={onToggleFocus}
            aria-label={focusMode ? 'Вернуться к обычному виду (Esc)' : 'Развернуть текст рядом с чёрной дырой'}
            style={{ animationDelay: '0ms' }}
            className="lyrics-row-in inline-flex shrink-0 items-center gap-1 transition-colors hover:text-ink focus:outline-none"
          >
            {focusMode && <ChevronLeft className="h-3.5 w-3.5 -ml-1" />}
            <span>Текст</span>
          </button>
        ) : (
          <span
            key={`lhdr-${lyricsKey}`}
            style={{ animationDelay: '0ms' }}
            className="lyrics-row-in shrink-0"
          >
            Текст
          </span>
        )}
        <LyricsSourceSwitcher
          activeSource={lyrics?.source}
          activeSourceId={lyrics?.source_id}
          sources={lyrics?.sources}
          switching={switchingSource}
          onSelect={onSelectSource}
          variant="atlas"
        />
      </div>

      <div
        key={`llist-${lyricsKey}-${focusMode ? 'f' : 'n'}`}
        className="overflow-hidden"
        style={{
          contain: 'layout paint',
          maxHeight: focusMode ? viewportH : `${LYRICS_VIEWPORT_H_REM}rem`,
          height: hasSynced ? (focusMode ? viewportH : `${LYRICS_VIEWPORT_H_REM}rem`) : 'auto',
          WebkitMaskImage: focusMode
            ? 'linear-gradient(to bottom, transparent 0%, black 15%, black 85%, transparent 100%)'
            : undefined,
          maskImage: focusMode
            ? 'linear-gradient(to bottom, transparent 0%, black 15%, black 85%, transparent 100%)'
            : undefined,
          animation: 'lyrics-mode-fade 520ms cubic-bezier(0.22, 1, 0.36, 1) both',
        }}
      >
        {hasSynced ? (
          <div
            ref={listRef}
            className="flex flex-col"
            style={{
              gap: lineGap,
              transform: `translate3d(0, ${scrollState.y}px, 0)`,
              transition: scrollState.animate ? 'transform 820ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
              willChange: scrollState.animate ? 'transform' : 'auto',
            }}
          >
            {lines.map((line, absIdx) => {
              const isActive = absIdx === activeIdx;
              const animateIn = entering && absIdx >= Math.max(0, activeIdx - 3) && absIdx <= activeIdx + 7;
              const delayIdx = Math.max(0, Math.min(7, absIdx - Math.max(0, activeIdx - 2)));
              return (
                <div
                  key={`${line.time_ms}-${absIdx}`}
                  ref={(el) => {
                    lineRefs.current[absIdx] = el;
                  }}
                  style={{
                    animationDelay: animateIn ? `${45 + delayIdx * 65}ms` : undefined,
                  }}
                  className={animateIn ? 'lyrics-row-in' : undefined}
                >
                  {/* Constant font-size & width so lines NEVER re-wrap when scaled up */}
                  <button
                    type="button"
                    onClick={() => onSeekMs(line.time_ms)}
                    style={{
                      transformOrigin: 'left center',
                      fontSize: focusMode && focusFontScale !== 1 ? `calc(clamp(22px,2.2vw,35px) * ${focusFontScale})` : undefined,
                      transform: isActive ? (focusMode ? 'scale(1.08)' : 'scale(1.15)') : 'scale(1)',
                      textShadow: isActive
                        ? focusMode
                          ? '0.5px 0 0 rgb(var(--color-ink)), -0.5px 0 0 rgb(var(--color-ink)), 0 0 0.8px rgb(var(--color-ink) / 0.9)'
                          : '0.4px 0 0 rgb(var(--color-ink)), -0.4px 0 0 rgb(var(--color-ink)), 0 0 0.6px rgb(var(--color-ink) / 0.9)'
                        : 'none',
                      transition:
                        'transform 650ms cubic-bezier(0.22, 1, 0.36, 1), color 650ms cubic-bezier(0.22, 1, 0.36, 1), text-shadow 650ms cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                    className={`block text-left font-medium leading-[1.34] ${
                      focusMode ? 'w-[92%] text-[clamp(22px,2.2vw,35px)] tracking-[-0.018em]' : 'w-[86%] text-[0.84375rem]'
                    } ${
                      isActive
                        ? 'text-ink'
                        : 'text-ink/30 hover:text-ink/70'
                    }`}
                  >
                    {line.text || '…'}
                  </button>
                </div>
              );
            })}
          </div>
        ) : hasPlain ? (
          <div className="flex flex-col">
            <div
              ref={plainScrollRef}
              onWheel={(e) => {
                const el = e.currentTarget;
                if (el.scrollHeight > el.clientHeight + 2) {
                  e.stopPropagation();
                  plainUserScrollUntilRef.current = performance.now() + 8000;
                }
              }}
              style={{
                overscrollBehavior: 'contain',
                maxHeight: focusMode ? viewportH : `${LYRICS_VIEWPORT_H_REM}rem`,
                animationDelay: entering ? '45ms' : undefined,
                WebkitMaskImage:
                  'linear-gradient(to bottom, transparent 0%, black 8%, black 90%, transparent 100%)',
                maskImage:
                  'linear-gradient(to bottom, transparent 0%, black 8%, black 90%, transparent 100%)',
              }}
              className={`${entering ? 'lyrics-row-in ' : ''}overflow-y-auto py-3 pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
                focusMode ? 'columns-1 gap-8 lg:columns-2' : 'space-y-4'
              }`}
            >
              {parseLyricSections(lyrics?.plain_lyrics || '').map((sec, sIdx) => (
                <div
                  key={`sec-${sIdx}`}
                  className={`break-inside-avoid ${
                    focusMode ? 'mb-6' : ''
                  } ${
                    sec.isChorus
                      ? 'border-l-2 border-ink/55 pl-3.5'
                      : 'border-l border-ink/[0.14] pl-3'
                  }`}
                >
                  {sec.heading && (
                    <div
                      className={`mb-1.5 font-bold uppercase tracking-[0.2em] ${
                        sec.isChorus ? 'text-ink/60' : 'text-ink/35'
                      } ${focusMode ? 'text-[0.625rem]' : 'text-[0.5625rem]'}`}
                    >
                      {sec.heading}
                    </div>
                  )}
                  <div
                    className={`space-y-1 leading-[1.46] ${
                      sec.isChorus ? 'font-medium text-ink/90' : 'text-ink/70'
                    } ${focusMode ? 'text-[0.9375rem]' : 'text-[0.8125rem]'}`}
                  >
                    {sec.lines.map((ln, lIdx) => (
                      <div key={`pl-${sIdx}-${lIdx}`}>{ln}</div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {/* Compact Genius editorial actions */}
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[0.625rem] font-medium uppercase tracking-[0.14em] text-ink/40">
              {track && (
                <button
                  type="button"
                  onClick={() => {
                    const q = encodeURIComponent(`${track.artists.join(' ')} ${track.title}`.trim());
                    void openExternalUrl(`https://genius.com/search?q=${q}`);
                  }}
                  className="inline-flex items-center gap-1 transition hover:text-ink"
                  aria-label="Открыть поиск трека на Genius"
                >
                  <span>Genius</span>
                  <ExternalLink className="h-2.5 w-2.5" />
                </button>
              )}
              {onOpenGeniusPaste && (
                <button
                  type="button"
                  onClick={onOpenGeniusPaste}
                  className="inline-flex items-center gap-1 transition hover:text-ink"
                  aria-label="Вставить или заменить текст (сохранится для этого трека)"
                >
                  <ClipboardPaste className="h-2.5 w-2.5" />
                  <span>{lyrics?.source_id === 'genius' ? 'Изменить' : 'Вставить текст'}</span>
                </button>
              )}
              {lyrics?.source_id === 'genius' && onDeleteCustomLyrics && (
                <button
                  type="button"
                  onClick={onDeleteCustomLyrics}
                  className="inline-flex items-center gap-1 transition hover:text-ink"
                  aria-label="Удалить сохранённый текст Genius"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </button>
              )}
            </div>
          </div>
        ) : (
          <div
            style={{ animationDelay: entering ? '45ms' : undefined }}
            className={`${entering ? 'lyrics-row-in ' : ''}space-y-3 pt-1 text-xs text-ink/45`}
          >
            <div>
              {lyrics?.source_id === 'genius'
                ? 'Скопируйте текст со страницы Genius и вставьте сюда — он сохранится для этого трека в виде журнального разворота.'
                : `На ${lyrics?.source || 'этом источнике'} текст не найден — выберите другой или вставьте с Genius.`}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {track && (
                <button
                  type="button"
                  onClick={() => {
                    const q = encodeURIComponent(`${track.artists.join(' ')} ${track.title}`.trim());
                    void openExternalUrl(`https://genius.com/search?q=${q}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.15] px-3 py-1 text-[0.6875rem] font-medium text-ink/75 transition hover:bg-ink hover:text-canvas"
                >
                  <span>Открыть на Genius</span>
                  <ExternalLink className="h-3 w-3" />
                </button>
              )}
              {onOpenGeniusPaste && (
                <button
                  type="button"
                  onClick={onOpenGeniusPaste}
                  className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1 text-[0.6875rem] font-semibold text-canvas transition hover:opacity-90"
                >
                  <ClipboardPaste className="h-3 w-3" />
                  <span>Вставить текст</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function formatQueueHeaderTitle(
  source: QueueSource | null | undefined,
): string {
  if (source?.kind === 'album') {
    return source.artist ? `Альбом · ${source.artist} — ${source.title}` : `Альбом · ${source.title}`;
  }
  if (source?.kind === 'playlist') {
    return `Плейлист · ${source.title}`;
  }
  return 'Очередь';
}

interface AtlasQueueProps {
  queue: Track[];
  currentTrack: Track | null;
  queueSource?: QueueSource | null;
  queueEpoch: number;
  lyricsFlags?: Record<string, LyricsAvailabilityFlag>;
  onRequestLyricsFlags?: (tracks: Track[]) => void;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onOpenQueue?: () => void;
}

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
  lyricsFlags,
  onRequestLyricsFlags,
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
    const fromY = -(prevStart - sliceStart) * ROW_H_REM;
    const toY = -(targetStart - sliceStart) * ROW_H_REM;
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

  useEffect(() => {
    if (!queue.length || !onRequestLyricsFlags) return;
    onRequestLyricsFlags(queue);
  }, [queue, onRequestLyricsFlags]);

  if (queue.length === 0) return null;

  const headerTitle = formatQueueHeaderTitle(queueSource);
  const currentPos = curIdx >= 0 ? curIdx + 1 : 0;
  const counterLabel = `${currentPos}/${queue.length}`;
  const rendered = queue.slice(anim.sliceStart, anim.sliceEnd);

  return (
    <div
      className="pointer-events-auto flex w-60 flex-col justify-start text-right lg:w-72"
      style={{ minHeight: `${VISIBLE_ROWS * ROW_H_REM + 1.75}rem` }}
    >
      <button
        key={`hdr-${queueEpoch}`}
        type="button"
        onClick={onOpenQueue}
        aria-label="Открыть полную очередь в медиатеке"
        style={{ animationDelay: '0ms' }}
        className="queue-row-in group flex w-full items-center justify-end gap-1.5 pb-2 text-right focus:outline-none"
      >
        <ChevronRight className="h-3 w-3 shrink-0 text-ink/40 opacity-0 transition group-hover:translate-x-0.5 group-hover:text-ink group-hover:opacity-80" />
        <span className="min-w-0 truncate text-[0.6875rem] font-bold uppercase tracking-[0.2em] text-ink/40 transition group-hover:text-ink">
          {headerTitle}
        </span>
        <span className="shrink-0 tabular-nums text-[0.6875rem] font-semibold tracking-[0.06em] text-ink/45 transition group-hover:text-ink">
          {counterLabel}
        </span>
      </button>

      {/* Clipped 6-row viewport with smooth vertical transform glide */}
      <div
        key={`list-${queueEpoch}`}
        className="overflow-hidden"
        style={{ height: `${visibleCount * ROW_H_REM}rem` }}
      >
        <div
          style={{
            transform: `translate3d(0, ${anim.translateY}rem, 0)`,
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
                  height: `${ROW_H_REM}rem`,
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
                <span className={`min-w-0 flex-1 truncate text-[0.8125rem] ${isActive ? 'font-bold' : 'font-normal'}`}>
                  {t.title}
                </span>
                {(() => {
                  const flag = lyricsFlags?.[uid];
                  const hasLyrics = flag ? flag.has_lyrics : Boolean(t.has_lyrics);
                  const hasSync = flag ? flag.has_sync_lyrics : Boolean(t.has_sync_lyrics);
                  if (!t.explicit && !hasLyrics) return null;
                  return (
                    <span className="flex shrink-0 items-center gap-1">
                      {t.explicit && (
                        <span
                          className={`shrink-0 rounded px-1 py-0.5 text-[0.5625rem] font-bold leading-none ${
                            isActive ? 'bg-ink/15 text-ink' : 'bg-ink/10 text-ink/70'
                          }`}
                          aria-label="Explicit"
                        >
                          E
                        </span>
                      )}
                      {hasLyrics && (
                        <span
                          className={`inline-flex shrink-0 items-center justify-center rounded px-1 py-0.5 ${
                            isActive ? 'bg-ink/12 text-ink/85' : 'bg-ink/[0.07] text-ink/60'
                          }`}
                          aria-label={hasSync ? 'Есть синхронизированный текст' : 'Есть текст'}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            className="h-2.5 w-2.5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M4 5.2c1.4 1.1 2.9 1.3 4.5 1.3s3.1-.2 4.5-1.3" />
                            <path d="M8.5 6.5v8" />
                            <path d="M13 10h6.5" strokeLinecap="butt" />
                            <path d="M13 14.2h6.5" strokeLinecap="butt" />
                            <path d="M7.2 18.6h12.3" strokeLinecap="butt" />
                          </svg>
                        </span>
                      )}
                    </span>
                  );
                })()}
                <span className="shrink-0 tabular-nums text-[0.6875rem] opacity-50">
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
