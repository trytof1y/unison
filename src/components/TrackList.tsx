import { Heart, MoreHorizontal, Music2, Pause, Play } from 'lucide-react';
import type { PlaylistSummary, Track } from '../types';
import { formatDuration, trackUid } from '../lib/api';
import { buildTrackMenuEntries } from '../lib/menuBuilders';
import { usePlayerActions } from '../lib/playerActions';
import { useContextMenu } from './ContextMenu';
import { ProviderBadge } from './ProviderBadge';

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
  emptyMessage = 'Треков пока нет.',
}: TrackListProps) {
  const { openMenu, openMenuAtElement } = useContextMenu();
  const actions = usePlayerActions();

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
            className={`group relative flex items-center gap-3 px-3.5 py-2.5 transition-colors ${
              active ? 'bg-ink text-[#f7f6f3]' : 'text-ink hover:bg-ink/[0.04]'
            }`}
          >
            {/* Index / Play button */}
            <button
              onClick={() => onPlay(track, tracks)}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                active ? 'text-[#f7f6f3] hover:bg-white/15' : 'text-ink/45 hover:bg-ink/10 hover:text-ink'
              }`}
              title={active && isPlaying ? 'Пауза' : 'Воспроизвести'}
            >
              {active && isPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : (
                <>
                  <span className="tabular-nums text-xs group-hover:hidden">{idx + 1}</span>
                  <Play className="hidden h-3.5 w-3.5 fill-current group-hover:block" />
                </>
              )}
            </button>

            {/* Cover */}
            <div className={`h-10 w-10 shrink-0 overflow-hidden rounded-lg ${active ? 'bg-white/10' : 'bg-ink/[0.06]'}`}>
              {track.artwork_url ? (
                <img src={track.artwork_url} alt="" className="h-full w-full object-cover grayscale-[20%]" loading="lazy" />
              ) : (
                <div className={`flex h-full w-full items-center justify-center ${active ? 'text-white/40' : 'text-ink/30'}`}>
                  <Music2 className="h-4 w-4" />
                </div>
              )}
            </div>

            {/* Meta */}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                {Boolean(track.extra?.album_id) ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      actions.openAlbumForTrack(track);
                    }}
                    className="truncate text-left text-sm font-medium hover:underline"
                    title="Открыть альбом"
                  >
                    {track.title}
                  </button>
                ) : (
                  <span className="truncate text-sm font-medium">{track.title}</span>
                )}
                {track.explicit && (
                  <span
                    className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-bold ${
                      active ? 'bg-white/20 text-white' : 'bg-ink/10 text-ink/70'
                    }`}
                    title="Explicit"
                  >
                    E
                  </span>
                )}
                {Boolean(track.extra?.original_censored) && (
                  <span
                    className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-medium ${
                      active ? 'border-white/30 text-white/85' : 'border-ink/25 text-ink/70'
                    }`}
                    title={String(track.extra?.replaced_reason || 'Заменён на версию без цензуры')}
                  >
                    Без цензуры
                  </span>
                )}
                {(!track.available || CLEAN_BADGE_RE.test(`${track.title} ${String(track.extra?.version || '')}`)) && (
                  <span
                    className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-medium ${
                      active ? 'border-white/30 text-white/80' : 'border-ink/30 text-ink/60'
                    }`}
                  >
                    {track.available ? 'Clean' : 'Недоступен'}
                  </span>
                )}
              </div>
              <div className={`flex items-center gap-2 text-xs ${active ? 'text-white/65' : 'text-ink/55'}`}>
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
                    : 'Неизвестный исполнитель'}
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
            <div className="hidden shrink-0 md:block">
              {active ? (
                <span className="rounded-full border border-white/25 px-2 py-0.5 text-[10px] font-medium text-white/85">
                  {track.provider === 'yandex' ? 'Яндекс' : track.provider === 'spotify' ? 'Spotify' : track.provider === 'vk' ? 'VK' : track.provider === 'youtube' ? 'YouTube' : 'SoundCloud'}
                </span>
              ) : (
                <ProviderBadge provider={track.provider} compact />
              )}
            </div>

            {/* Actions */}
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                onClick={() => onToggleLike(track)}
                className={`rounded-full p-1.5 transition ${
                  active
                    ? 'text-white hover:bg-white/15'
                    : liked
                    ? 'text-ink hover:bg-ink/10'
                    : 'text-ink/40 opacity-0 hover:bg-ink/10 hover:text-ink group-hover:opacity-100'
                }`}
                title={liked ? 'Убрать из избранного' : 'В избранное'}
              >
                <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-current' : ''}`} />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openMenuAtElement(e.currentTarget, makeEntries());
                }}
                className={`rounded-full p-1.5 opacity-0 transition group-hover:opacity-100 ${
                  active ? 'text-white/80 hover:bg-white/15' : 'text-ink/50 hover:bg-ink/10 hover:text-ink'
                }`}
                title="Дополнительные действия"
                aria-label="Дополнительные действия"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>

              <span className={`ml-1 w-11 text-right tabular-nums text-xs ${active ? 'text-white/70' : 'text-ink/50'}`}>
                {formatDuration(track.duration_ms)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
