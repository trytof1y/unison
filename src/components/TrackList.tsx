import { useEffect, useRef } from 'react';
import { Heart, MoreHorizontal, MoreVertical, Music2, Pause, Play } from 'lucide-react';
import type { PlaylistSummary, Track } from '../types';
import { formatDuration, trackUid } from '../lib/api';
import { buildTrackMenuEntries } from '../lib/menuBuilders';
import { usePlaybackProgress, usePlayerActions } from '../lib/playerActions';
import { ActiveTrackDustCanvas } from './ActiveTrackDustCanvas';
import { useContextMenu } from './ContextMenu';
import { ProviderBadge } from './ProviderBadge';
import { tr } from '../lib/i18n';

function ActiveElapsedTime({ totalMs }: { totalMs: number }) {
  const { currentTimeMs, durationMs } = usePlaybackProgress();
  const safeTotal = durationMs || totalMs || 0;
  return (
    <span className="ml-1 inline-block w-[5.375rem] shrink-0 whitespace-nowrap text-right tabular-nums text-xs font-medium text-ink/75">
      {formatDuration(currentTimeMs)}
      <span className="mx-0.5 text-ink/30">/</span>
      <span className="text-ink/50">{formatDuration(safeTotal)}</span>
    </span>
  );
}

interface TrackListProps {
  tracks: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  likedSet: Set<string>;
  playlists: PlaylistSummary[];
  onPlay: (track: Track, list: Track[]) => void;
  onToggleLike: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onRemoveFromPlaylist?: (track: Track) => void;
  onFindUncensored?: (track: Track) => void;
  onRevertTrack?: (track: Track) => void;
  onOpenArtistName?: (name: string) => void;
  emptyMessage?: string;
}

const CLEAN_BADGE_RE = /\b(clean|censored|radio\s+edit|edited|без\s+мата|цензур\w*)\b/i;

export function TrackList({
  tracks,
  currentTrack,
  isPlaying,
  likedSet,
  playlists,
  onPlay,
  onToggleLike,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  onFindUncensored,
  onRevertTrack,
  onOpenArtistName,
  emptyMessage = tr('Треков пока нет.', 'No tracks yet.'),
}: TrackListProps) {
  const { openMenu, openMenuAtElement } = useContextMenu();
  const actions = usePlayerActions();
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressedUidRef = useRef<string | null>(null);
  const lastTapRef = useRef<{ uid: string; ts: number }>({ uid: '', ts: 0 });

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  useEffect(() => () => clearLongPress(), []);

  useEffect(() => {
    if (!tracks.length || !actions.requestLyricsFlags) return;
    actions.requestLyricsFlags(tracks);
  }, [tracks, actions.requestLyricsFlags]);

  if (!tracks.length) {
    return (
      <div className="glass-panel flex flex-col items-center justify-center rounded-2xl py-12 text-sm text-ink/50">
        <Music2 className="mb-2 h-7 w-7 text-ink/25" />
        <span>{emptyMessage}</span>
      </div>
    );
  }

  const currentUid = currentTrack ? trackUid(currentTrack) : null;

  return (
    <div className="glass-panel divide-y-0 rounded-2xl overflow-hidden md:divide-y md:divide-ink/[0.07]">
      {tracks.map((track, idx) => {
        const uid = trackUid(track);
        const active = uid === currentUid;
        const liked = likedSet.has(uid);
        const makeEntries = () =>
          buildTrackMenuEntries({
            track,
            isActive: active,
            isPlaying,
            liked,
            playlists,
            remotePlaylists: actions.remotePlaylists,
            onPlay: () => onPlay(track, tracks),
            onPlayNext: () => actions.playNext(track),
            onAddToQueue: () => actions.addToQueue(track),
            onToggleLike: () => onToggleLike(track),
            onAddToPlaylist: (pid) => onAddToPlaylist(pid, track),
            onAddToRemotePlaylist: (prov, pid) => actions.addTrackToRemotePlaylist(prov, pid, track),
            onFindUncensored: onFindUncensored ? () => onFindUncensored(track) : undefined,
            onOpenBlacklistRule: actions.openBlacklistRule
              ? () => actions.openBlacklistRule?.(track)
              : undefined,
            onRevertTrack: onRevertTrack ? () => onRevertTrack(track) : undefined,
            onRemoveFromPlaylist: onRemoveFromPlaylist ? () => onRemoveFromPlaylist(track) : undefined,
            onOpenArtistName,
            onNotify: (msg) => actions.notify(msg),
          });
        return (
          <div
            key={`${uid}-${idx}`}
            onDoubleClick={() => {
              if (typeof window !== 'undefined' && window.innerWidth <= 768) return;
              onPlay(track, tracks);
            }}
            onContextMenu={(e) => openMenu(e, makeEntries())}
            onTouchStart={(e) => {
              if (typeof window !== 'undefined' && window.innerWidth > 768) return;
              const target = e.target;
              if (target instanceof Element && target.closest('button[data-track-action], input')) return;
              const rowEl = e.currentTarget;
              const touch = e.touches[0];
              clearLongPress();
              longPressStartRef.current = { x: touch.clientX, y: touch.clientY };
              longPressedUidRef.current = null;
              longPressTimerRef.current = window.setTimeout(() => {
                longPressTimerRef.current = null;
                longPressedUidRef.current = uid;
                try {
                  navigator.vibrate?.(15);
                } catch {
                  // ignore
                }
                const menuAnchor = rowEl.querySelector('button[data-track-menu]') || rowEl;
                openMenuAtElement(menuAnchor, makeEntries());
              }, 450);
            }}
            onTouchMove={(e) => {
              if (!longPressStartRef.current) return;
              const touch = e.touches[0];
              const dx = Math.abs(touch.clientX - longPressStartRef.current.x);
              const dy = Math.abs(touch.clientY - longPressStartRef.current.y);
              if (dx > 10 || dy > 10) clearLongPress();
            }}
            onTouchEnd={clearLongPress}
            onTouchCancel={clearLongPress}
            onClick={(e) => {
              const target = e.target;
              if (target instanceof Element && target.closest('button[data-track-action], input')) return;
              if (longPressedUidRef.current === uid) {
                longPressedUidRef.current = null;
                e.preventDefault();
                e.stopPropagation();
                return;
              }
              const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
              if (isMobile) {
                const now = performance.now();
                if (lastTapRef.current.uid === uid && now - lastTapRef.current.ts < 280) {
                  return;
                }
                lastTapRef.current = { uid, ts: now };
                onPlay(track, tracks);
                return;
              }
              if (target instanceof Element && target.closest('button, a')) return;
              if (active) {
                const dur = track.duration_ms || 0;
                if (dur <= 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                actions.seekMs(ratio * dur);
              }
            }}
            data-track-row
            className={`group relative flex cursor-pointer items-center gap-3 overflow-hidden px-1 py-2 text-ink transition-colors md:px-3.5 md:py-2.5 ${
              active ? 'rounded-xl bg-ink/[0.06] md:rounded-none md:bg-ink/[0.04]' : 'active:bg-ink/[0.06] hover:bg-ink/[0.04]'
            }`}
          >
            {active && (
              <>
                <ActiveTrackDustCanvas
                  isPlaying={isPlaying}
                  fallbackDurationMs={track.duration_ms}
                  artworkUrl={track.artwork_url}
                />
                {/* Dedicated bottom scrub strip along the timeline hairline (desktop only) */}
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, track.duration_ms || 1)}
                  step={200}
                  defaultValue={0}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => actions.seekMs(Number(e.target.value))}
                  aria-label={tr('Перемотать трек', 'Seek track')}
                  className="absolute inset-x-0 bottom-0 z-20 hidden h-3 w-full cursor-pointer opacity-0 md:block"
                />
              </>
            )}

            {/* Index / Play button (hidden on mobile to maximize title width) */}
            <button
              onClick={() => onPlay(track, tracks)}
              className={`relative z-10 hidden h-8 w-8 shrink-0 items-center justify-center rounded-full transition md:flex ${
                active
                  ? 'bg-ink text-canvas hover:scale-105'
                  : 'text-ink/45 hover:bg-ink/10 hover:text-ink'
              }`}
              aria-label={active && isPlaying ? tr('Пауза', 'Pause') : tr('Воспроизвести', 'Play')}
            >
              {active && isPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : active ? (
                <Play className="h-3.5 w-3.5 translate-x-[0.5px] fill-current" />
              ) : (
                <>
                  <span className="tabular-nums text-xs group-hover:hidden">{idx + 1}</span>
                  <Play className="hidden h-3.5 w-3.5 fill-current group-hover:block" />
                </>
              )}
            </button>

            {/* Cover */}
            <div className="relative z-10 h-12 w-12 shrink-0 overflow-hidden rounded-[6px] bg-ink/[0.08] md:h-10 md:w-10 md:rounded-lg md:bg-ink/[0.06]">
              {track.artwork_url ? (
                <img
                  src={track.artwork_url}
                  alt=""
                  className={`h-full w-full object-cover transition duration-300 ${
                    active ? 'grayscale-0' : 'md:grayscale-[20%]'
                  }`}
                  loading="lazy"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-ink/30">
                  <Music2 className="h-4 w-4" />
                </div>
              )}
              {active && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/45 text-white md:hidden">
                  {isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 translate-x-[1px] fill-current" />
                  )}
                </div>
              )}
            </div>

            {/* Meta */}
            <div className="relative z-10 min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                {Boolean(track.album_id || track.extra?.album_id) ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      if (typeof window !== 'undefined' && window.innerWidth <= 768) {
                        return;
                      }
                      e.stopPropagation();
                      actions.openAlbumForTrack(track);
                    }}
                    className={`truncate text-left text-[0.95rem] leading-tight md:hover:underline md:text-sm ${
                      active ? 'font-bold text-ink' : 'font-medium text-ink'
                    }`}
                    aria-label={tr('Открыть альбом', 'Open album')}
                  >
                    {track.title}
                  </button>
                ) : (
                  <span className={`truncate text-[0.95rem] leading-tight md:text-sm ${active ? 'font-bold text-ink' : 'font-medium text-ink'}`}>
                    {track.title}
                  </span>
                )}
                {track.explicit && (
                  <span
                    className="inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full border border-ink/40 text-[0.55rem] font-bold leading-none text-ink/65 md:h-auto md:w-auto md:rounded md:border-0 md:bg-ink/10 md:px-1 md:py-0.5 md:text-[0.5625rem] md:text-ink/70"
                    aria-label="Explicit"
                  >
                    E
                  </span>
                )}
                {(() => {
                  const flag = actions.lyricsFlags?.[uid];
                  const hasLyrics = flag ? flag.has_lyrics : Boolean(track.has_lyrics);
                  const hasSync = flag ? flag.has_sync_lyrics : Boolean(track.has_sync_lyrics);
                  if (!hasLyrics) return null;
                  return (
                    <span
                      className="hidden shrink-0 items-center justify-center rounded bg-ink/[0.07] px-1 py-0.5 text-ink/60 md:inline-flex"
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
                  );
                })()}
                {Boolean(track.extra?.original_censored) && (
                  <span
                    className="hidden shrink-0 rounded-full border border-ink/25 px-1.5 py-0.5 text-[0.5625rem] font-medium text-ink/70 md:inline-flex"
                    aria-label={String(track.extra?.replaced_reason || tr('Заменён на версию без цензуры', 'Replaced with uncensored version'))}
                  >
                    {tr('Без цензуры', 'Uncensored')}
                  </span>
                )}
                {(!track.available || CLEAN_BADGE_RE.test(`${track.title} ${String(track.extra?.version || '')}`)) && (
                  <span className="hidden shrink-0 rounded-full border border-ink/30 px-1.5 py-0.5 text-[0.5625rem] font-medium text-ink/60 md:inline-flex">
                    {track.available ? 'Clean' : tr('Недоступен', 'Unavailable')}
                  </span>
                )}
              </div>
              <div className={`mt-0.5 flex items-center gap-2 text-[0.82rem] leading-tight md:mt-0 md:text-xs ${active ? 'text-ink/70 md:text-ink/65' : 'text-ink/55'}`}>
                <span className="truncate">
                  {track.artists.length > 0
                    ? track.artists.map((artistName, ai) => (
                        <span key={`${artistName}-${ai}`}>
                          {ai > 0 && ', '}
                          {onOpenArtistName ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                if (typeof window !== 'undefined' && window.innerWidth <= 768) {
                                  return;
                                }
                                e.stopPropagation();
                                onOpenArtistName(artistName);
                              }}
                              className="md:hover:underline"
                            >
                              {artistName}
                            </button>
                          ) : (
                            artistName
                          )}
                        </span>
                      ))
                    : tr('Неизвестный исполнитель', 'Unknown artist')}
                </span>
                {track.album && (
                  <>
                    <span className="hidden opacity-40 sm:inline">•</span>
                    <span className="hidden truncate opacity-75 sm:inline">{track.album}</span>
                  </>
                )}
              </div>
            </div>

            {/* Provider badge */}
            <div className="relative z-10 hidden shrink-0 md:block">
              <ProviderBadge provider={track.provider} compact />
            </div>

            {/* Actions */}
            <div className="relative z-10 flex shrink-0 items-center gap-0.5">
              <button
                data-track-action
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleLike(track);
                }}
                className={`hidden rounded-full p-1.5 transition md:inline-flex ${
                  liked
                    ? 'text-ink hover:bg-ink/10'
                    : 'text-ink/40 opacity-0 hover:bg-ink/10 hover:text-ink group-hover:opacity-100'
                }`}
                aria-label={liked ? tr('Убрать из избранного', 'Remove from favorites') : tr('В избранное', 'Add to favorites')}
              >
                <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-current' : ''}`} />
              </button>

              <button
                type="button"
                data-track-action
                data-track-menu
                onClick={(e) => {
                  e.stopPropagation();
                  openMenuAtElement(e.currentTarget, makeEntries());
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full text-ink/55 transition active:bg-ink/10 md:h-auto md:w-auto md:p-1.5 md:text-ink/50 md:opacity-0 hover:bg-ink/10 hover:text-ink group-hover:opacity-100"
                aria-label={tr('Дополнительные действия', 'More actions')}
              >
                <MoreVertical className="h-5 w-5 md:hidden" />
                <MoreHorizontal className="hidden h-4 w-4 md:block" />
              </button>

              {active ? (
                <span className="hidden md:inline-flex">
                  <ActiveElapsedTime totalMs={track.duration_ms} />
                </span>
              ) : (
                <span className="ml-1 hidden w-[5.375rem] shrink-0 text-right tabular-nums text-xs text-ink/50 md:inline-block">
                  {formatDuration(track.duration_ms)}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
