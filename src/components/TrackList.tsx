import { useEffect } from 'react';
import { Heart, MoreHorizontal, Music2, Pause, Play } from 'lucide-react';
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
    <div className="glass-panel divide-y divide-ink/[0.07] rounded-2xl overflow-hidden">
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
            onDoubleClick={() => onPlay(track, tracks)}
            onContextMenu={(e) => openMenu(e, makeEntries())}
            onClick={(e) => {
              if (!active) return;
              const target = e.target;
              if (target instanceof Element && target.closest('button, input, a')) return;
              const dur = track.duration_ms || 0;
              if (dur <= 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
              actions.seekMs(ratio * dur);
            }}
            className={`group relative flex items-center gap-3 overflow-hidden px-3.5 py-2.5 text-ink transition-colors ${
              active ? 'cursor-pointer bg-ink/[0.025]' : 'hover:bg-ink/[0.04]'
            }`}
          >
            {active && (
              <>
                <ActiveTrackDustCanvas
                  isPlaying={isPlaying}
                  fallbackDurationMs={track.duration_ms}
                  artworkUrl={track.artwork_url}
                />
                {/* Dedicated bottom scrub strip along the timeline hairline */}
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, track.duration_ms || 1)}
                  step={200}
                  defaultValue={0}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => actions.seekMs(Number(e.target.value))}
                  aria-label={tr('Перемотать трек', 'Seek track')}
                  className="absolute inset-x-0 bottom-0 z-20 h-3 w-full cursor-pointer opacity-0"
                />
              </>
            )}

            {/* Index / Play button */}
            <button
              onClick={() => onPlay(track, tracks)}
              className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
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
            <div className="relative z-10 h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-ink/[0.06]">
              {track.artwork_url ? (
                <img
                  src={track.artwork_url}
                  alt=""
                  className={`h-full w-full object-cover transition duration-300 ${
                    active ? 'grayscale-0' : 'grayscale-[20%]'
                  }`}
                  loading="lazy"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-ink/30">
                  <Music2 className="h-4 w-4" />
                </div>
              )}
            </div>

            {/* Meta */}
            <div className="relative z-10 min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                {Boolean(track.extra?.album_id) ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      actions.openAlbumForTrack(track);
                    }}
                    className={`truncate text-left text-sm hover:underline ${
                      active ? 'font-bold text-ink' : 'font-medium text-ink'
                    }`}
                    aria-label={tr('Открыть альбом', 'Open album')}
                  >
                    {track.title}
                  </button>
                ) : (
                  <span className={`truncate text-sm ${active ? 'font-bold text-ink' : 'font-medium text-ink'}`}>
                    {track.title}
                  </span>
                )}
                {track.explicit && (
                  <span
                    className="shrink-0 rounded bg-ink/10 px-1 py-0.5 text-[0.5625rem] font-bold text-ink/70"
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
                      className="inline-flex shrink-0 items-center justify-center rounded bg-ink/[0.07] px-1 py-0.5 text-ink/60"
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
                    className="shrink-0 rounded-full border border-ink/25 px-1.5 py-0.5 text-[0.5625rem] font-medium text-ink/70"
                    aria-label={String(track.extra?.replaced_reason || tr('Заменён на версию без цензуры', 'Replaced with uncensored version'))}
                  >
                    {tr('Без цензуры', 'Uncensored')}
                  </span>
                )}
                {(!track.available || CLEAN_BADGE_RE.test(`${track.title} ${String(track.extra?.version || '')}`)) && (
                  <span className="shrink-0 rounded-full border border-ink/30 px-1.5 py-0.5 text-[0.5625rem] font-medium text-ink/60">
                    {track.available ? 'Clean' : tr('Недоступен', 'Unavailable')}
                  </span>
                )}
              </div>
              <div className={`flex items-center gap-2 text-xs ${active ? 'text-ink/65' : 'text-ink/55'}`}>
                <span className="truncate">
                  {track.artists.length > 0
                    ? track.artists.map((artistName, ai) => (
                        <span key={`${artistName}-${ai}`}>
                          {ai > 0 && ', '}
                          {onOpenArtistName ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenArtistName(artistName);
                              }}
                              className="hover:underline"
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
                    <span className="opacity-40">•</span>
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
                onClick={() => onToggleLike(track)}
                className={`rounded-full p-1.5 transition ${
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
                onClick={(e) => {
                  e.stopPropagation();
                  openMenuAtElement(e.currentTarget, makeEntries());
                }}
                className="rounded-full p-1.5 text-ink/50 opacity-0 transition hover:bg-ink/10 hover:text-ink group-hover:opacity-100"
                aria-label={tr('Дополнительные действия', 'More actions')}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>

              {active ? (
                <ActiveElapsedTime totalMs={track.duration_ms} />
              ) : (
                <span className="ml-1 inline-block w-[5.375rem] shrink-0 text-right tabular-nums text-xs text-ink/50">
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
