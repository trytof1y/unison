import { useState } from 'react';
import { Heart, Music2, Pause, Play, Plus, Trash2 } from 'lucide-react';
import type { PlaylistSummary, Track } from '../types';
import { formatDuration, trackUid } from '../lib/api';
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
  emptyMessage?: string;
}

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
  emptyMessage = 'Треков пока нет.',
}: TrackListProps) {
  const [menuUid, setMenuUid] = useState<string | null>(null);

  if (!tracks.length) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface/50 py-14 text-sm text-zinc-400">
        <Music2 className="mb-2.5 h-8 w-8 text-zinc-600" />
        <span>{emptyMessage}</span>
      </div>
    );
  }

  const currentUid = currentTrack ? trackUid(currentTrack) : null;

  return (
    <div className="divide-y divide-border/60 rounded-xl border border-border bg-surface">
      {tracks.map((track, idx) => {
        const uid = trackUid(track);
        const active = uid === currentUid;
        const liked = likedSet.has(uid);
        return (
          <div
            key={`${uid}-${idx}`}
            onDoubleClick={() => onPlay(track, tracks)}
            className={`group relative flex items-center gap-3 px-3.5 py-2.5 transition-colors ${
              active ? 'bg-accent-soft' : 'hover:bg-hover/70'
            }`}
          >
            {/* Index / Play button */}
            <button
              onClick={() => onPlay(track, tracks)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
              title={active && isPlaying ? 'Пауза' : 'Воспроизвести'}
            >
              {active && isPlaying ? (
                <Pause className="h-4 w-4 fill-accent text-accent" />
              ) : (
                <>
                  <span className={`tabular-nums text-xs group-hover:hidden ${active ? 'text-accent font-semibold' : ''}`}>
                    {idx + 1}
                  </span>
                  <Play className={`hidden h-4 w-4 group-hover:block ${active ? 'fill-accent text-accent' : 'fill-current'}`} />
                </>
              )}
            </button>

            {/* Cover */}
            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md bg-elevated">
              {track.artwork_url ? (
                <img src={track.artwork_url} alt="" className="h-full w-full object-cover" loading="lazy" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-zinc-600">
                  <Music2 className="h-4 w-4" />
                </div>
              )}
            </div>

            {/* Meta */}
            <div className="min-w-0 flex-1">
              <div className={`truncate text-sm font-medium ${active ? 'text-accent' : 'text-zinc-100'}`}>
                {track.title}
              </div>
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <span className="truncate">{track.artists.join(', ') || 'Неизвестный исполнитель'}</span>
                {track.album && (
                  <>
                    <span className="text-zinc-600">•</span>
                    <span className="hidden truncate sm:inline text-zinc-500">{track.album}</span>
                  </>
                )}
              </div>
            </div>

            {/* Provider badge */}
            <div className="hidden shrink-0 md:block">
              <ProviderBadge provider={track.provider} compact />
            </div>

            {/* Actions */}
            <div className="flex shrink-0 items-center gap-1">
              <button
                onClick={() => onToggleLike(track)}
                className={`rounded-md p-1.5 transition hover:bg-white/10 ${
                  liked ? 'text-accent' : 'text-zinc-500 opacity-0 group-hover:opacity-100'
                }`}
                title={liked ? 'Убрать из избранного' : 'В избранное'}
              >
                <Heart className={`h-4 w-4 ${liked ? 'fill-accent' : ''}`} />
              </button>

              <div className="relative">
                <button
                  onClick={() => setMenuUid(menuUid === `${uid}-${idx}` ? null : `${uid}-${idx}`)}
                  className="rounded-md p-1.5 text-zinc-500 opacity-0 transition hover:bg-white/10 hover:text-zinc-100 group-hover:opacity-100"
                  title="Добавить в общий плейлист"
                >
                  <Plus className="h-4 w-4" />
                </button>
                {menuUid === `${uid}-${idx}` && (
                  <div
                    className="absolute right-0 top-8 z-30 w-52 rounded-lg border border-border bg-elevated p-1.5 shadow-xl"
                    onMouseLeave={() => setMenuUid(null)}
                  >
                    <div className="px-2 py-1 text-[11px] font-medium text-zinc-400">Добавить в плейлист</div>
                    {playlists.length === 0 ? (
                      <div className="px-2 py-1.5 text-xs text-zinc-500">Сначала создайте плейлист</div>
                    ) : (
                      playlists.map((pl) => (
                        <button
                          key={pl.id}
                          onClick={() => {
                            onAddToPlaylist(pl.id, track);
                            setMenuUid(null);
                          }}
                          className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 transition hover:bg-hover"
                        >
                          <span className="truncate">{pl.name}</span>
                          <span className="ml-2 text-[10px] text-zinc-500">{pl.track_count}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {onRemoveFromPlaylist && (
                <button
                  onClick={() => onRemoveFromPlaylist(track)}
                  className="rounded-md p-1.5 text-zinc-500 opacity-0 transition hover:bg-red-500/15 hover:text-red-400 group-hover:opacity-100"
                  title="Удалить из плейлиста"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}

              <span className="ml-1 w-11 text-right tabular-nums text-xs text-zinc-400">
                {formatDuration(track.duration_ms)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
