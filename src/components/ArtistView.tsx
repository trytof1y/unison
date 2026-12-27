import { useState } from 'react';
import { ArrowLeft, Disc3, Heart, Loader2, Play, UserRound } from 'lucide-react';
import type { AlbumDetail, AlbumSummary, ArtistDetail, ArtistSummary, PlaylistSummary, Track } from '../types';
import { api } from '../lib/api';
import { ProviderBadge } from './ProviderBadge';
import { TrackList } from './TrackList';

interface ArtistViewProps {
  artist: ArtistDetail | null;
  loading: boolean;
  currentTrack: Track | null;
  isPlaying: boolean;
  likedSet: Set<string>;
  playlists: PlaylistSummary[];
  onBack: () => void;
  onPlay: (track: Track, list: Track[]) => void;
  onToggleLike: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onFindUncensored: (track: Track) => void;
  onOpenArtist: (artist: ArtistSummary) => void;
  onOpenArtistName: (name: string) => void;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
}

function formatLikes(n?: number | null): string | null {
  if (n == null || n <= 0) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} млн`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)} тыс.`;
  return String(n);
}

export function ArtistView({
  artist,
  loading,
  currentTrack,
  isPlaying,
  likedSet,
  playlists,
  onBack,
  onPlay,
  onToggleLike,
  onAddToPlaylist,
  onFindUncensored,
  onOpenArtist,
  onOpenArtistName,
  notify,
}: ArtistViewProps) {
  const [album, setAlbum] = useState<AlbumDetail | null>(null);
  const [loadingAlbum, setLoadingAlbum] = useState(false);

  const handleOpenAlbum = async (al: AlbumSummary) => {
    setLoadingAlbum(true);
    try {
      const detail = await api.getAlbumDetail(al.provider, al.album_id);
      setAlbum(detail);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Не удалось загрузить альбом', 'error');
    } finally {
      setLoadingAlbum(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-sm text-zinc-400">
        <Loader2 className="mb-3 h-6 w-6 animate-spin text-accent" />
        Загружаем карточку артиста…
      </div>
    );
  }

  if (!artist) {
    return (
      <div className="mx-auto max-w-4xl py-16 text-center text-sm text-zinc-400">
        <p>Карточка артиста не найдена.</p>
        <button
          onClick={onBack}
          className="mt-4 rounded-lg border border-border bg-surface px-4 py-2 text-xs text-zinc-200 hover:bg-hover"
        >
          Назад
        </button>
      </div>
    );
  }

  if (album) {
    return (
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center gap-4">
          <button
            onClick={() => setAlbum(null)}
            className="rounded-lg border border-border bg-surface p-2 text-zinc-300 hover:bg-hover"
            title="К артисту"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-border bg-elevated">
            {album.cover_url ? (
              <img src={album.cover_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-zinc-600">
                <Disc3 className="h-8 w-8" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <ProviderBadge provider={album.provider} compact />
              {album.year && <span className="text-xs text-zinc-400">{album.year}</span>}
              <span className="text-xs text-zinc-500">• {album.tracks.length} треков</span>
            </div>
            <h2 className="mt-1 text-2xl font-bold text-zinc-100">{album.title}</h2>
            <p className="text-sm text-zinc-400">{album.artists.join(', ')}</p>
          </div>
          {album.tracks.length > 0 && (
            <button
              onClick={() => onPlay(album.tracks[0], album.tracks)}
              className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-black hover:brightness-110"
            >
              <Play className="h-4 w-4 fill-current" />
              Слушать
            </button>
          )}
        </div>

        <TrackList
          tracks={album.tracks}
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          likedSet={likedSet}
          playlists={playlists}
          onPlay={onPlay}
          onToggleLike={onToggleLike}
          onAddToPlaylist={onAddToPlaylist}
          onFindUncensored={onFindUncensored}
          onOpenArtistName={onOpenArtistName}
        />
      </div>
    );
  }

  const likesText = formatLikes(artist.likes_count);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Hero */}
      <div className="flex flex-wrap items-center gap-5 rounded-2xl border border-border bg-surface p-5">
        <button
          onClick={onBack}
          className="self-start rounded-lg border border-border bg-canvas p-2 text-zinc-300 hover:bg-hover"
          title="Назад"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>

        <div className="h-28 w-28 shrink-0 overflow-hidden rounded-full border border-border bg-elevated">
          {artist.avatar_url ? (
            <img src={artist.avatar_url} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-zinc-600">
              <UserRound className="h-10 w-10" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <ProviderBadge provider={artist.provider} compact />
            {likesText && (
              <span className="inline-flex items-center gap-1 text-xs text-zinc-400">
                <Heart className="h-3 w-3 fill-zinc-400" />
                {likesText}
              </span>
            )}
          </div>
          <h2 className="mt-1 text-2xl font-bold text-zinc-100">{artist.name}</h2>
          {artist.genres.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {artist.genres.slice(0, 6).map((g) => (
                <span key={g} className="rounded-full bg-elevated px-2.5 py-0.5 text-[11px] capitalize text-zinc-300">
                  {g}
                </span>
              ))}
            </div>
          )}
          {artist.description && (
            <p className="mt-2.5 line-clamp-2 max-w-2xl text-xs leading-relaxed text-zinc-400">
              {artist.description}
            </p>
          )}
        </div>

        {artist.popular_tracks.length > 0 && (
          <button
            onClick={() => onPlay(artist.popular_tracks[0], artist.popular_tracks)}
            className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-black hover:brightness-110"
          >
            <Play className="h-4 w-4 fill-current" />
            Топ-треки
          </button>
        )}
      </div>

      {/* Popular Tracks */}
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-zinc-100">Популярные треки</h3>
        <TrackList
          tracks={artist.popular_tracks}
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          likedSet={likedSet}
          playlists={playlists}
          onPlay={onPlay}
          onToggleLike={onToggleLike}
          onAddToPlaylist={onAddToPlaylist}
          onFindUncensored={onFindUncensored}
          onOpenArtistName={onOpenArtistName}
          emptyMessage="Популярные треки не найдены."
        />
      </section>

      {/* Albums & Singles */}
      {artist.albums.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-zinc-100">Альбомы и синглы</h3>
            {loadingAlbum && <Loader2 className="h-4 w-4 animate-spin text-accent" />}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {artist.albums.map((al) => (
              <button
                key={al.album_id}
                onClick={() => void handleOpenAlbum(al)}
                className="group rounded-xl border border-border bg-surface p-2.5 text-left transition hover:border-zinc-700 hover:bg-hover/60"
              >
                <div className="aspect-square w-full overflow-hidden rounded-lg bg-elevated">
                  {al.cover_url ? (
                    <img
                      src={al.cover_url}
                      alt=""
                      className="h-full w-full object-cover transition group-hover:scale-105"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-600">
                      <Disc3 className="h-7 w-7" />
                    </div>
                  )}
                </div>
                <div className="mt-2 truncate text-xs font-medium text-zinc-100">{al.title}</div>
                <div className="text-[11px] text-zinc-500">
                  {al.year ? `${al.year} • ` : ''}
                  {al.album_type === 'single' ? 'Сингл' : `${al.track_count} тр.`}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Similar Artists */}
      {artist.similar_artists.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-base font-semibold text-zinc-100">Похожие артисты</h3>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {artist.similar_artists.map((sim) => (
              <button
                key={`${sim.provider}:${sim.artist_id}`}
                onClick={() => onOpenArtist(sim)}
                className="flex w-28 shrink-0 flex-col items-center rounded-xl border border-border bg-surface p-3 text-center transition hover:border-zinc-700 hover:bg-hover/60"
              >
                <div className="h-16 w-16 overflow-hidden rounded-full bg-elevated">
                  {sim.avatar_url ? (
                    <img src={sim.avatar_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-600">
                      <UserRound className="h-6 w-6" />
                    </div>
                  )}
                </div>
                <span className="mt-2 w-full truncate text-xs font-medium text-zinc-200">{sim.name}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
