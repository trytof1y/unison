import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ClipboardPaste, ExternalLink, Loader2, Music2, Pause, Play, Quote, Trash2 } from 'lucide-react';
import type { LyricsAvailabilityFlag, LyricsResult, QueueSource, Track } from '../types';
import { formatDuration, openExternalUrl, trackUid } from '../lib/api';
import { BASE_ROOT_FONT_PX, computeUiScale } from '../lib/uiScale';
import { LyricsSourceSwitcher } from './LyricsSourceSwitcher';
import { getProviderLabel } from './ProviderBadge';
import { tr } from '../lib/i18n';

const PROVIDER_DISPLAY: Record<Track['provider'], string> = {
  yandex: 'Яндекс',
  spotify: 'Spotify',
  vk: 'VK',
  youtube: 'YouTube',
  soundcloud: 'SoundCloud',
};

function getHighResArtworkUrl(url?: string | null): string | null {
  if (!url) return null;
  if (url.includes('avatars.yandex.net')) {
    return url.replace(/\/\d+x\d+$/, '/1000x1000');
  }
  if (url.includes('sndcdn.com')) {
    return url.replace(/-large\./, '-t500x500.').replace(/-t300x300\./, '-t500x500.');
  }
  return url;
}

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
  isPlaying?: boolean;
  switchingSource?: boolean;
  onSelectSource?: (sourceId: string) => void;
  focusMode?: boolean;
  onToggleFocus?: () => void;
  onPlayPause?: () => void;
  onOpenArtistName?: (name: string) => void;
  onOpenAlbum?: (track: Track) => void;
  currentTimeMs: number;
  durationMs?: number;
  autoFollowPlain?: boolean;
  focusFontScale?: number;
  onOpenGeniusPaste?: () => void;
  onDeleteCustomLyrics?: () => void;
  onOpenQuoteCard?: () => void;
  onSeekMs: (ms: number) => void;
}

interface CoverFocusShowcaseProps {
  track: Track;
  lyrics: LyricsResult | null;
  loading: boolean;
  isPlaying: boolean;
  switchingSource: boolean;
  manualEmpty: boolean;
  viewportH: number;
  onSelectSource?: (sourceId: string) => void;
  onToggleFocus?: () => void;
  onPlayPause?: () => void;
  onOpenArtistName?: (name: string) => void;
  onOpenAlbum?: (track: Track) => void;
  onOpenGeniusPaste?: () => void;
}

/**
 * Editorial monochrome cover showcase displayed in Focus Mode when a track has no lyrics
 * (or while lyrics are still resolving): a square matte sleeve with a peeking vinyl disc
 * that rotates strictly during playback, framed beside Unison's glowing event horizon.
 */
function CoverFocusShowcase({
  track,
  lyrics,
  loading,
  isPlaying,
  switchingSource,
  manualEmpty,
  viewportH,
  onSelectSource,
  onToggleFocus,
  onPlayPause,
  onOpenArtistName,
  onOpenAlbum,
  onOpenGeniusPaste,
}: CoverFocusShowcaseProps) {
  const upgradedUrl = getHighResArtworkUrl(track.artwork_url);
  const [useOriginalUrl, setUseOriginalUrl] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const uid = trackUid(track);

  useEffect(() => {
    setUseOriginalUrl(false);
    setImgFailed(false);
  }, [uid, track.artwork_url]);

  const artSrc = imgFailed ? null : useOriginalUrl ? track.artwork_url || null : upgradedUrl;
  const hasAlbumLink = Boolean((track.album_id || track.extra?.album_id) && onOpenAlbum);

  const statusText = loading
    ? tr('Ищем текст…', 'Searching lyrics…')
    : manualEmpty
    ? lyrics?.source_id === 'genius'
      ? tr('Скопируйте текст со страницы Genius', 'Copy lyrics from the Genius page')
      : tr(`На ${lyrics?.source || 'этом источнике'} текст не найден`, `No lyrics found on ${lyrics?.source || 'this source'}`)
    : tr('Текста нет', 'No lyrics');

  return (
    <div
      className="pointer-events-auto flex w-[min(60vw,1060px)] flex-col items-start justify-center text-left"
      style={{ minHeight: viewportH + 34 }}
    >
      {/* Centered-as-a-group horizontal composition: left-aligned header flush with the cover */}
      <div
        key={`cover-${uid}`}
        className="cover-showcase-in flex w-full flex-col items-start justify-center px-2 py-2 lg:px-6"
      >
        {/* Minimal editorial header flush above the cover (no redundant "Обложка" label) */}
        <div className="relative z-20 flex items-center gap-1.5 pb-5 text-[0.6875rem] font-bold uppercase tracking-[0.2em] text-ink/45">
          {onToggleFocus ? (
            <button
              type="button"
              onClick={onToggleFocus}
              aria-label={tr('Вернуться к обычному виду (Esc)', 'Back to default view (Esc)')}
              className="inline-flex shrink-0 items-center gap-1 transition-colors hover:text-ink focus:outline-none"
            >
              <ChevronLeft className="-ml-1 h-3.5 w-3.5" />
              <span>{tr('Назад', 'Back')}</span>
            </button>
          ) : (
            <span className="shrink-0">{loading ? tr('Текст', 'Lyrics') : ''}</span>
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

        {/* Side-by-side: Cover Sleeve + Peeking Vinyl | Left-Aligned Editorial Typography */}
        <div className="flex w-full flex-col items-start gap-8 md:flex-row md:items-center md:gap-7 lg:gap-10">
          {/* Reserve horizontal clearance for the peeking vinyl so it never overlaps the text */}
          <div className="relative shrink-0 pr-[clamp(3.25rem,5.2vw,6rem)]">
            <div className="relative h-[clamp(210px,20.5vw,310px)] w-[clamp(210px,20.5vw,310px)]">
              {/* Soft ambient halo drawn from the artwork itself */}
              {artSrc && (
                <img
                  src={artSrc}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-7 -z-20 h-[calc(100%+3.5rem)] w-[calc(100%+3.5rem)] scale-105 rounded-full object-cover opacity-[0.18] blur-[54px] transition-opacity duration-700"
                />
              )}

              {/* Peeking vinyl record — visible rim & grooves in both light and dark themes */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-0 top-1/2 -z-10 h-[92%] w-[92%] -translate-y-1/2"
                style={{
                  transform: `translate3d(${isPlaying ? '42%' : '26%'}, -50%, 0)`,
                  transition: 'transform 900ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                <div
                  className="cover-vinyl-disc relative h-full w-full rounded-full shadow-[0_20px_48px_-10px_rgba(0,0,0,0.58)] ring-1 ring-ink/25"
                  style={{
                    animationPlayState: isPlaying ? 'running' : 'paused',
                    backgroundImage: [
                      'conic-gradient(from 32deg, rgba(255,255,255,0.22) 0deg, transparent 34deg, transparent 140deg, rgba(255,255,255,0.16) 182deg, transparent 218deg, transparent 326deg, rgba(255,255,255,0.22) 360deg)',
                      'repeating-radial-gradient(circle at center, rgba(255,255,255,0.095) 0px, rgba(255,255,255,0.095) 1px, transparent 1.5px, transparent 5px)',
                      'radial-gradient(circle at center, #26262b 0%, #141418 58%, #0b0b0e 100%)',
                    ].join(', '),
                  }}
                >
                  {/* Tiny orbital center label echoing Unison's dot mark */}
                  <div className="absolute left-1/2 top-1/2 flex h-[31%] w-[31%] -translate-x-1/2 -translate-y-1/2 items-center justify-center overflow-hidden rounded-full border border-white/20 bg-neutral-900">
                    {artSrc && (
                      <img
                        src={artSrc}
                        alt=""
                        className="h-full w-full object-cover opacity-55 grayscale-[30%]"
                      />
                    )}
                    <span className="absolute h-2.5 w-2.5 rounded-full bg-canvas ring-2 ring-black/60" />
                  </div>
                </div>
              </div>

              {/* Square matte printed sleeve */}
              <button
                type="button"
                onClick={onPlayPause}
                disabled={!onPlayPause}
                aria-label={isPlaying ? tr('Пауза', 'Pause') : tr('Воспроизвести', 'Play')}
                className="group relative block h-full w-full overflow-hidden rounded-[14px] bg-ink/[0.06] text-left shadow-[0_28px_70px_-18px_rgba(0,0,0,0.48)] ring-1 ring-ink/[0.14] focus:outline-none disabled:cursor-default"
              >
                {artSrc ? (
                  <img
                    src={artSrc}
                    alt={track.title}
                    onError={() => {
                      if (!useOriginalUrl && track.artwork_url && upgradedUrl !== track.artwork_url) {
                        setUseOriginalUrl(true);
                      } else {
                        setImgFailed(true);
                      }
                    }}
                    className="h-full w-full object-cover grayscale-[10%] transition-[filter,transform] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03] group-hover:grayscale-0"
                  />
                ) : (
                  <div className="relative flex h-full w-full items-center justify-center bg-gradient-to-br from-ink/[0.1] via-ink/[0.04] to-ink/[0.14] text-ink/30">
                    <span className="absolute h-[74%] w-[74%] rounded-full border border-ink/[0.1]" />
                    <span className="absolute h-[48%] w-[48%] rounded-full border border-ink/[0.12]" />
                    <Music2 className="relative h-12 w-12" strokeWidth={1.35} />
                  </div>
                )}

                {/* Subtle top-edge paper rim highlight */}
                <span className="pointer-events-none absolute inset-0 rounded-[14px] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]" />

                {/* Quiet hover play/pause control */}
                {onPlayPause && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 transition-colors duration-300 group-hover:bg-black/[0.28]">
                    <span className="flex h-12 w-12 scale-90 items-center justify-center rounded-full bg-canvas/90 text-ink opacity-0 shadow-lg backdrop-blur-md transition-all duration-300 group-hover:scale-100 group-hover:opacity-100">
                      {isPlaying ? (
                        <Pause className="h-5 w-5 fill-current" />
                      ) : (
                        <Play className="ml-0.5 h-5 w-5 fill-current" />
                      )}
                    </span>
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Left-aligned display typography right beside the cover with subtle frosted backing */}
          <div className="flex min-w-0 max-w-[30rem] flex-1 flex-col items-start rounded-2xl bg-canvas/[0.58] px-6 py-5 text-left shadow-[0_18px_48px_-20px_rgba(0,0,0,0.42)] ring-1 ring-ink/[0.08] backdrop-blur-md">
            <h2 className="inline-flex flex-wrap items-center justify-start gap-2.5 text-[clamp(1.7rem,2.65vw,2.65rem)] font-bold leading-[1.06] tracking-[-0.03em] text-ink">
              {hasAlbumLink ? (
                <button
                  type="button"
                  onClick={() => onOpenAlbum?.(track)}
                  className="text-left underline-offset-4 transition-opacity hover:underline hover:opacity-85 focus:outline-none"
                >
                  {track.title}
                </button>
              ) : (
                <span>{track.title}</span>
              )}
              {track.explicit && (
                <span
                  className="inline-flex shrink-0 -translate-y-0.5 items-center justify-center rounded bg-ink/[0.12] px-1.5 py-0.5 text-[0.625rem] font-bold leading-none tracking-normal text-ink/70"
                  aria-label="Explicit"
                >
                  E
                </span>
              )}
            </h2>

            {track.artists.length > 0 && (
              <div className="mt-2.5 text-[clamp(0.95rem,1.25vw,1.2rem)] font-medium tracking-[-0.01em] text-ink/65">
                {track.artists.map((artist, i) => (
                  <span key={`${artist}-${i}`}>
                    {i > 0 && ', '}
                    {onOpenArtistName ? (
                      <button
                        type="button"
                        onClick={() => onOpenArtistName(artist)}
                        className="underline-offset-4 transition-colors hover:text-ink hover:underline focus:outline-none"
                      >
                        {artist}
                      </button>
                    ) : (
                      artist
                    )}
                  </span>
                ))}
              </div>
            )}

            {/* Hairline editorial metadata line */}
            <div className="mt-3.5 flex flex-wrap items-center justify-start gap-x-2.5 gap-y-1 text-[0.65rem] font-semibold uppercase tracking-[0.18em] text-ink/50">
              {track.album && (
                <>
                  {hasAlbumLink ? (
                    <button
                      type="button"
                      onClick={() => onOpenAlbum?.(track)}
                      className="max-w-[16rem] truncate transition-colors hover:text-ink focus:outline-none"
                    >
                      {track.album}
                    </button>
                  ) : (
                    <span className="max-w-[16rem] truncate">{track.album}</span>
                  )}
                  <span className="opacity-50" aria-hidden="true">·</span>
                </>
              )}
              <span className="tabular-nums">{formatDuration(track.duration_ms)}</span>
              <span className="opacity-50" aria-hidden="true">·</span>
              <span>{getProviderLabel(track.provider)}</span>
            </div>

            <span className="my-4 h-px w-10 bg-ink/[0.18]" aria-hidden="true" />

            {/* Quiet status + Genius paste fallback */}
            <div className="flex flex-wrap items-center justify-start gap-x-3.5 gap-y-2 text-[0.65rem] font-medium uppercase tracking-[0.16em] text-ink/50">
              <span className="inline-flex items-center gap-1.5">
                {loading && <Loader2 className="h-3 w-3 animate-spin text-ink/55" />}
                <span>{statusText}</span>
              </span>
              {!loading && (
                <>
                  <span className="opacity-40" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      const q = encodeURIComponent(`${track.artists.join(' ')} ${track.title}`.trim());
                      void openExternalUrl(`https://genius.com/search?q=${q}`);
                    }}
                    className="inline-flex items-center gap-1 transition-colors hover:text-ink focus:outline-none"
                    aria-label={tr('Открыть поиск трека на Genius', 'Search track on Genius')}
                  >
                    <span>Genius</span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </button>
                  {onOpenGeniusPaste && (
                    <button
                      type="button"
                      onClick={onOpenGeniusPaste}
                      className="inline-flex items-center gap-1 transition-colors hover:text-ink focus:outline-none"
                      aria-label={tr('Вставить текст для этого трека', 'Paste lyrics for this track')}
                    >
                      <ClipboardPaste className="h-2.5 w-2.5" />
                      <span>{tr('Вставить текст', 'Paste lyrics')}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Editorial "Atlas" lyrics placed directly on the white cosmos —
 * zero glass cards, zero blur, zero borders/dividers. Matches AtlasQueueColumn's
 * block size (6×38px top-aligned), uses identical spacing between every line,
 * keeps the active line pinned to vertical center using GPU-only scaling (zero reflow),
 * and expands into a giant cinema reading canvas when the user scrolls up or clicks "Текст".
 * When a track has no lyrics in focus mode, displays an editorial sleeve + peeking vinyl showcase.
 */
export function AtlasLyricsColumn({
  track,
  lyrics,
  loading,
  isPlaying = false,
  switchingSource = false,
  onSelectSource,
  focusMode = false,
  onToggleFocus,
  onPlayPause,
  onOpenArtistName,
  onOpenAlbum,
  currentTimeMs,
  durationMs = 0,
  autoFollowPlain = true,
  focusFontScale = 1.0,
  onOpenGeniusPaste,
  onDeleteCustomLyrics,
  onOpenQuoteCard,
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
  const [manualOffset, setManualOffset] = useState<number | null>(null);
  const manualOffsetRef = useRef<number | null>(null);
  manualOffsetRef.current = manualOffset;
  const manualReturnTimerRef = useRef<number | null>(null);

  const cancelManualScroll = () => {
    if (manualReturnTimerRef.current !== null) {
      window.clearTimeout(manualReturnTimerRef.current);
      manualReturnTimerRef.current = null;
    }
    if (manualOffsetRef.current !== null) {
      setScrollState((s) => ({ ...s, animate: true }));
    }
    manualOffsetRef.current = null;
    setManualOffset(null);
  };

  useEffect(() => {
    return () => {
      if (manualReturnTimerRef.current !== null) {
        window.clearTimeout(manualReturnTimerRef.current);
      }
    };
  }, []);

  // Reset manual scroll whenever track, lyrics source, or focus mode changes
  useEffect(() => {
    cancelManualScroll();
  }, [lyricsKey, focusMode]);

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

  // In Focus Mode, show the editorial cover + peeking vinyl showcase whenever lyrics are missing or loading
  if (focusMode && track && !hasSynced && !hasPlain) {
    return (
      <CoverFocusShowcase
        track={track}
        lyrics={lyrics}
        loading={loading}
        isPlaying={isPlaying}
        switchingSource={switchingSource}
        manualEmpty={manualEmpty}
        viewportH={viewportH}
        onSelectSource={onSelectSource}
        onToggleFocus={onToggleFocus}
        onPlayPause={onPlayPause}
        onOpenArtistName={onOpenArtistName}
        onOpenAlbum={onOpenAlbum}
        onOpenGeniusPaste={onOpenGeniusPaste}
      />
    );
  }

  // On the default home screen, hide completely when there is no track, while loading, or when auto-fetch found nothing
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
            aria-label={focusMode ? tr('Вернуться к обычному виду (Esc)', 'Back to default view (Esc)') : tr('Развернуть текст рядом с чёрной дырой', 'Expand lyrics beside the black hole')}
            style={{ animationDelay: '0ms' }}
            className="lyrics-row-in inline-flex shrink-0 items-center gap-1 transition-colors hover:text-ink focus:outline-none"
          >
            {focusMode && <ChevronLeft className="h-3.5 w-3.5 -ml-1" />}
            <span>{tr('Текст', 'Lyrics')}</span>
          </button>
        ) : (
          <span
            key={`lhdr-${lyricsKey}`}
            style={{ animationDelay: '0ms' }}
            className="lyrics-row-in shrink-0"
          >
            {tr('Текст', 'Lyrics')}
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
        {onOpenQuoteCard && (hasSynced || hasPlain) && (
          <button
            type="button"
            onClick={onOpenQuoteCard}
            aria-label={tr('Создать карточку-цитату', 'Create quote card')}
            className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-[0.14em] text-ink/40 transition hover:bg-ink/[0.08] hover:text-ink"
          >
            <Quote className="h-2.5 w-2.5" />
            <span>{tr('Цитата', 'Quote')}</span>
          </button>
        )}
        {focusMode && hasSynced && manualOffset !== null && (
          <button
            type="button"
            onClick={cancelManualScroll}
            className="ml-1 inline-flex shrink-0 items-center rounded-full bg-ink/[0.08] px-2 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-[0.14em] text-ink/70 transition hover:bg-ink hover:text-canvas"
          >
            {tr('К текущей', 'Current line')}
          </button>
        )}
      </div>

      <div
        key={`llist-${lyricsKey}-${focusMode ? 'f' : 'n'}`}
        onWheel={(e) => {
          if (!focusMode || !hasSynced || lines.length === 0) return;
          e.stopPropagation();
          const maxY = measureCenterY(0, viewportH);
          const minY = measureCenterY(lines.length - 1, viewportH);
          const currentY =
            manualOffsetRef.current !== null ? manualOffsetRef.current : scrollState.y;
          const nextY = Math.max(minY, Math.min(maxY, currentY - e.deltaY * 1.15));
          manualOffsetRef.current = nextY;
          setManualOffset(nextY);
          if (manualReturnTimerRef.current !== null) {
            window.clearTimeout(manualReturnTimerRef.current);
          }
          manualReturnTimerRef.current = window.setTimeout(() => {
            manualReturnTimerRef.current = null;
            manualOffsetRef.current = null;
            setScrollState((s) => ({ ...s, animate: true }));
            setManualOffset(null);
          }, 3500);
        }}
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
              transform: `translate3d(0, ${manualOffset !== null ? manualOffset : scrollState.y}px, 0)`,
              transition:
                manualOffset !== null
                  ? 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)'
                  : scrollState.animate
                  ? 'transform 820ms cubic-bezier(0.22, 1, 0.36, 1)'
                  : 'none',
              willChange: manualOffset !== null || scrollState.animate ? 'transform' : 'auto',
            }}
          >
            {lines.map((line, absIdx) => {
              const isActive = absIdx === activeIdx;
              const isManual = manualOffset !== null;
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
                    onClick={() => {
                      cancelManualScroll();
                      onSeekMs(line.time_ms);
                    }}
                    style={{
                      transformOrigin: 'left center',
                      fontSize: focusMode && focusFontScale !== 1 ? `calc(clamp(22px,2.2vw,35px) * ${focusFontScale})` : undefined,
                      transform: isActive ? (focusMode ? 'scale(1.06)' : 'scale(1.10)') : 'scale(1)',
                      fontWeight: isActive ? 700 : 500,
                      transition:
                        'transform 650ms cubic-bezier(0.22, 1, 0.36, 1), color 650ms cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                    className={`block text-left leading-[1.34] ${
                      focusMode ? 'w-[92%] text-[clamp(22px,2.2vw,35px)] tracking-[-0.018em]' : 'w-[86%] text-[0.84375rem]'
                    } ${
                      isActive
                        ? 'text-ink'
                        : isManual
                        ? 'text-ink/55 hover:text-ink/85'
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
                  aria-label={tr('Открыть поиск трека на Genius', 'Search track on Genius')}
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
                  aria-label={tr('Вставить или заменить текст (сохранится для этого трека)', 'Paste or replace lyrics (saved for this track)')}
                >
                  <ClipboardPaste className="h-2.5 w-2.5" />
                  <span>{lyrics?.source_id === 'genius' ? tr('Изменить', 'Edit') : tr('Вставить текст', 'Paste lyrics')}</span>
                </button>
              )}
              {lyrics?.source_id === 'genius' && onDeleteCustomLyrics && (
                <button
                  type="button"
                  onClick={onDeleteCustomLyrics}
                  className="inline-flex items-center gap-1 transition hover:text-ink"
                  aria-label={tr('Удалить сохранённый текст Genius', 'Delete saved Genius lyrics')}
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
                ? tr('Скопируйте текст со страницы Genius и вставьте сюда — он сохранится для этого трека в виде журнального разворота.', 'Copy lyrics from the Genius page and paste them here — they will be saved for this track in editorial layout.')
                : tr(`На ${lyrics?.source || 'этом источнике'} текст не найден — выберите другой или вставьте с Genius.`, `No lyrics found on ${lyrics?.source || 'this source'} — pick another or paste from Genius.`)}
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
                  <span>{tr('Открыть на Genius', 'Open on Genius')}</span>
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
                  <span>{tr('Вставить текст', 'Paste lyrics')}</span>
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
    const lbl = tr('Альбом', 'Album');
    return source.artist ? `${lbl} · ${source.artist} — ${source.title}` : `${lbl} · ${source.title}`;
  }
  if (source?.kind === 'playlist') {
    return `${tr('Плейлист', 'Playlist')} · ${source.title}`;
  }
  return tr('Очередь', 'Queue');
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
        aria-label={tr('Открыть полную очередь в медиатеке', 'Open full queue in library')}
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
                          aria-label={hasSync ? tr('Есть синхронизированный текст', 'Synced lyrics available') : tr('Есть текст', 'Lyrics available')}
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
