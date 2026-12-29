import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Disc3, Heart, Loader2, MoreHorizontal, Play, Shuffle, UserRound, X } from 'lucide-react';
import type { AlbumDetail, AlbumSummary, ArtistDetail, ArtistSummary, PlaylistSummary, Track } from '../types';
import { api, trackUid } from '../lib/api';
import { buildCollectionMenuEntries } from '../lib/menuBuilders';
import { usePlayerActions } from '../lib/playerActions';
import { useContextMenu } from './ContextMenu';
import { ProviderBadge } from './ProviderBadge';
import { TrackList } from './TrackList';
import { getLang, pluralTracks, tr } from '../lib/i18n';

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
  onClose?: () => void;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
}

function formatLikes(n?: number | null): string | null {
  if (n == null || n <= 0) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} ${tr('млн', 'M')}`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)} ${tr('тыс.', 'K')}`;
  return String(n);
}

const INITIAL_VISIBLE_TRACKS = 10;

const RU_MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

const EN_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function groupTracksByYearMonth(tracks: Track[]): {
  year: string;
  months: { key: string; label: string | null; tracks: Track[] }[];
}[] {
  const isEn = getLang() === 'en';
  const yearMap = new Map<string, Map<string, { label: string | null; tracks: Track[] }>>();
  for (const t of tracks) {
    const raw = typeof t.extra?.release_date === 'string' ? t.extra.release_date.trim() : '';
    const m = /^(\d{4})(?:-(\d{2}))?/.exec(raw);
    const year = m ? m[1] : tr('Без даты', 'Undated');
    const monthNum = m && m[2] ? Number(m[2]) : 0;
    const monthKey = monthNum >= 1 && monthNum <= 12 ? String(monthNum).padStart(2, '0') : '00';
    const monthLabel =
      monthNum >= 1 && monthNum <= 12 ? (isEn ? EN_MONTHS[monthNum - 1] : RU_MONTHS[monthNum - 1]) : null;

    if (!yearMap.has(year)) yearMap.set(year, new Map());
    const months = yearMap.get(year)!;
    if (!months.has(monthKey)) months.set(monthKey, { label: monthLabel, tracks: [] });
    months.get(monthKey)!.tracks.push(t);
  }

  return Array.from(yearMap.entries())
    .sort(([a], [b]) => {
      if (a === 'Без даты' || a === 'Undated') return 1;
      if (b === 'Без даты' || b === 'Undated') return -1;
      return b.localeCompare(a);
    })
    .map(([year, monthsMap]) => ({
      year,
      months: Array.from(monthsMap.entries())
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([key, val]) => ({ key, label: val.label, tracks: val.tracks })),
    }));
}

function GroupedRecentTracks({
  tracks,
  currentTrack,
  isPlaying,
  likedSet,
  playlists,
  onPlay,
  onToggleLike,
  onAddToPlaylist,
  onFindUncensored,
  onOpenArtistName,
  emptyMessage,
}: {
  tracks: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  likedSet: Set<string>;
  playlists: PlaylistSummary[];
  onPlay: (track: Track, list: Track[]) => void;
  onToggleLike: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onFindUncensored: (track: Track) => void;
  onOpenArtistName: (name: string) => void;
  emptyMessage: string;
}) {
  if (tracks.length === 0) {
    return (
      <TrackList
        tracks={tracks}
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        likedSet={likedSet}
        playlists={playlists}
        onPlay={onPlay}
        onToggleLike={onToggleLike}
        onAddToPlaylist={onAddToPlaylist}
        onFindUncensored={onFindUncensored}
        onOpenArtistName={onOpenArtistName}
        emptyMessage={emptyMessage}
      />
    );
  }

  const hasAnyDate = tracks.some(
    (t) => typeof t.extra?.release_date === 'string' && /^\d{4}/.test(t.extra.release_date),
  );
  if (!hasAnyDate) {
    return (
      <TrackList
        tracks={tracks}
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        likedSet={likedSet}
        playlists={playlists}
        onPlay={onPlay}
        onToggleLike={onToggleLike}
        onAddToPlaylist={onAddToPlaylist}
        onFindUncensored={onFindUncensored}
        onOpenArtistName={onOpenArtistName}
        emptyMessage={emptyMessage}
      />
    );
  }

  const groups = groupTracksByYearMonth(tracks);
  return (
    <div className="space-y-6">
      {groups.map((yg) => (
        <div key={yg.year} className="space-y-3">
          <div className="border-b border-ink/[0.08] px-1 pb-1.5">
            <span className="tabular-nums text-lg font-bold tracking-tight text-ink">
              {yg.year}
            </span>
          </div>
          <div className="space-y-4">
            {yg.months.map((mg) => (
              <div key={`${yg.year}-${mg.key}`} className="space-y-1.5">
                {mg.label && (
                  <div className="px-1 text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-ink/45">
                    {mg.label}
                  </div>
                )}
                <TrackList
                  tracks={mg.tracks}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  likedSet={likedSet}
                  playlists={playlists}
                  onPlay={(t) => onPlay(t, tracks)}
                  onToggleLike={onToggleLike}
                  onAddToPlaylist={onAddToPlaylist}
                  onFindUncensored={onFindUncensored}
                  onOpenArtistName={onOpenArtistName}
                />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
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
  onClose,
  notify,
}: ArtistViewProps) {
  const [album, setAlbum] = useState<AlbumDetail | null>(null);
  const [loadingAlbum, setLoadingAlbum] = useState(false);
  const { openMenu, openMenuAtElement } = useContextMenu();
  const actions = usePlayerActions();
  const [trackTab, setTrackTab] = useState<'popular' | 'recent'>('popular');
  const [fullTracksMode, setFullTracksMode] = useState<'popular' | 'recent' | null>(null);
  const [fullTracks, setFullTracks] = useState<Track[]>([]);
  const [fullTracksOffset, setFullTracksOffset] = useState(0);
  const [fullTracksHasMore, setFullTracksHasMore] = useState(false);
  const [fullTracksTotal, setFullTracksTotal] = useState<number | null>(null);
  const [loadingFullTracks, setLoadingFullTracks] = useState(false);
  const fullTracksSeqRef = useRef(0);
  const fullSentinelRef = useRef<HTMLDivElement | null>(null);
  const fullLoadingRef = useRef(false);

  useEffect(() => {
    setTrackTab('popular');
    setAlbum(null);
    setFullTracksMode(null);
    setFullTracks([]);
    setFullTracksOffset(0);
    setFullTracksHasMore(false);
    setFullTracksTotal(null);
    fullTracksSeqRef.current++;
    fullLoadingRef.current = false;
  }, [artist?.provider, artist?.artist_id]);

  const loadFullTracksPage = useCallback(
    async (mode: 'popular' | 'recent', offset: number, seq: number) => {
      if (!artist || fullLoadingRef.current) return;
      fullLoadingRef.current = true;
      setLoadingFullTracks(true);
      try {
        const page = await api.getArtistTracks(
          artist.provider,
          artist.artist_id,
          mode,
          offset,
          30,
          artist.name,
        );
        if (fullTracksSeqRef.current !== seq) return;
        setFullTracks((prev) => {
          const base = offset === 0 ? [] : prev;
          const seen = new Set(base.map(trackUid));
          const merged = [...base];
          for (const t of page.tracks) {
            const uid = trackUid(t);
            if (!seen.has(uid)) {
              seen.add(uid);
              merged.push(t);
            }
          }
          return merged;
        });
        setFullTracksOffset(page.next_offset);
        setFullTracksHasMore(page.has_more);
        if (typeof page.total === 'number') setFullTracksTotal(page.total);
      } catch (e) {
        if (fullTracksSeqRef.current === seq) {
          notify(e instanceof Error ? e.message : tr('Не удалось загрузить все треки', 'Failed to load all tracks'), 'error');
          setFullTracksHasMore(false);
        }
      } finally {
        if (fullTracksSeqRef.current === seq) {
          fullLoadingRef.current = false;
          setLoadingFullTracks(false);
        }
      }
    },
    [artist, notify],
  );

  const openAllTracks = useCallback(
    (mode: 'popular' | 'recent') => {
      if (!artist) return;
      const seq = ++fullTracksSeqRef.current;
      fullLoadingRef.current = false;
      setFullTracksMode(mode);
      setFullTracks(mode === 'popular' ? artist.popular_tracks : artist.recent_tracks ?? []);
      setFullTracksOffset(0);
      setFullTracksHasMore(true);
      setFullTracksTotal(null);
      const sheet = document.querySelector('.player-tray-sheet');
      if (sheet) sheet.scrollTop = 0;
      void loadFullTracksPage(mode, 0, seq);
    },
    [artist, loadFullTracksPage],
  );

  useEffect(() => {
    if (!fullTracksMode || !fullTracksHasMore) return;
    const sentinel = fullSentinelRef.current;
    if (!sentinel) return;
    const root = sentinel.closest('.player-tray-sheet') as Element | null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !fullLoadingRef.current) {
          void loadFullTracksPage(fullTracksMode, fullTracksOffset, fullTracksSeqRef.current);
        }
      },
      { root, rootMargin: '260px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [fullTracksMode, fullTracksHasMore, fullTracksOffset, fullTracks.length, loadFullTracksPage]);

  const handleOpenAlbum = async (al: AlbumSummary) => {
    setLoadingAlbum(true);
    try {
      const detail = await api.getAlbumDetail(al.provider, al.album_id);
      setAlbum(detail);
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Не удалось загрузить альбом', 'Failed to load album'), 'error');
    } finally {
      setLoadingAlbum(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-sm text-ink/55">
        <Loader2 className="mb-3 h-6 w-6 animate-spin text-ink" />
        {tr('Загружаем карточку артиста…', 'Loading artist…')}
      </div>
    );
  }

  if (!artist) {
    return (
      <div className="glass-panel mx-auto max-w-md rounded-2xl py-12 text-center text-sm text-ink/60">
        <p>{tr('Карточка артиста не найдена.', 'Artist not found.')}</p>
        <button
          onClick={onBack}
          className="mt-4 rounded-full border border-ink/15 bg-white/70 px-4 py-1.5 text-xs font-medium text-ink hover:bg-ink hover:text-canvas"
        >
          {tr('Назад', 'Back')}
        </button>
      </div>
    );
  }

  if (album) {
    return (
      <div key={`album:${album.album_id}`} className="view-enter mx-auto max-w-5xl space-y-4 text-ink md:space-y-5">
        {/* Mobile 1:1 Yandex Music full-bleed album hero */}
        <div className="md:hidden">
          <div className="relative -mx-3.5 -mt-3 aspect-[1/0.98] max-h-[24rem] overflow-hidden bg-ink/[0.08]">
            {album.cover_url ? (
              <img src={album.cover_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-ink/25">
                <Disc3 className="h-24 w-24" />
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas via-black/40 to-black/35" />
            <button
              onClick={() => setAlbum(null)}
              aria-label={tr('Назад', 'Back')}
              className="absolute left-3.5 top-3.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition active:scale-90"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label={tr('Закрыть медиатеку', 'Close library')}
                className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/35 text-white/90 backdrop-blur-md transition active:scale-90 md:hidden"
              >
                <X strokeWidth={1.6} className="h-4 w-4" />
              </button>
            )}
            <div className="absolute inset-x-0 bottom-0 px-4 pb-3">
              <div className="text-[0.65rem] font-bold uppercase tracking-[0.18em] text-white/65">
                {album.album_type === 'single' ? tr('Сингл', 'Single') : tr('Альбом', 'Album')}
                {album.year ? ` · ${album.year}` : ''}
              </div>
              <h2 className="mt-1 line-clamp-2 text-[1.9rem] font-black leading-[1.08] tracking-tight text-white drop-shadow">
                {album.title}
              </h2>
              <p className="mt-1.5 truncate text-sm font-medium text-white/80">
                {album.artists.join(', ')}
                {` · ${album.tracks.length} ${pluralTracks(album.tracks.length)}`}
              </p>
            </div>
          </div>

          {album.tracks.length > 0 && (
            <div className="mt-3 flex items-center gap-3">
              <button
                onClick={() => onPlay(album.tracks[0], album.tracks)}
                className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-ink px-6 text-[0.95rem] font-bold text-canvas transition active:scale-95"
              >
                <Play className="h-5 w-5 fill-current" />
                {tr('Слушать', 'Play')}
              </button>
              <button
                onClick={() => {
                  const idx = Math.floor(Math.random() * album.tracks.length);
                  onPlay(album.tracks[idx], album.tracks);
                }}
                aria-label={tr('Перемешать', 'Shuffle')}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink transition active:scale-90"
              >
                <Shuffle className="h-5 w-5" />
              </button>
            </div>
          )}
        </div>

        {/* Desktop album header */}
        <div className="glass-panel hidden flex-wrap items-center gap-4 rounded-2xl p-5 md:flex">
          <button
            onClick={() => setAlbum(null)}
            aria-label={tr('Назад', 'Back')}
            className="rounded-full border border-ink/15 bg-white/60 p-2 text-ink/70 hover:bg-ink hover:text-canvas"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-ink/10 bg-ink/[0.06]">
            {album.cover_url ? (
              <img src={album.cover_url} alt="" className="h-full w-full object-cover grayscale-[20%]" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-ink/30">
                <Disc3 className="h-8 w-8" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <ProviderBadge provider={album.provider} compact />
              {album.year && <span className="text-xs text-ink/55">{album.year}</span>}
              <span className="text-xs text-ink/45">• {album.tracks.length} {pluralTracks(album.tracks.length)}</span>
            </div>
            <h2 className="mt-1 text-2xl font-bold tracking-tight">{album.title}</h2>
            <p className="mt-0.5 text-sm text-ink/60">{album.artists.join(', ')}</p>
          </div>
          {album.tracks.length > 0 && (
            <button
              onClick={() => onPlay(album.tracks[0], album.tracks)}
              className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-canvas transition active:scale-95 hover:opacity-90"
            >
              <Play className="h-4 w-4 fill-current" />
              {tr('Слушать', 'Play')}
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

  if (fullTracksMode) {
    const modeLabel = fullTracksMode === 'popular' ? tr('Популярные треки', 'Popular tracks') : tr('Последние треки', 'Latest tracks');
    return (
      <div key={`full:${fullTracksMode}`} className="view-enter mx-auto max-w-5xl space-y-5 text-ink">
        <div className="glass-panel flex flex-wrap items-center gap-4 rounded-2xl p-5">
          <button
            type="button"
            onClick={() => {
              fullTracksSeqRef.current++;
              fullLoadingRef.current = false;
              setFullTracksMode(null);
              const sheet = document.querySelector('.player-tray-sheet');
              if (sheet) sheet.scrollTop = 0;
            }}
            className="rounded-full border border-ink/15 bg-white/60 p-2 text-ink/70 hover:bg-ink hover:text-canvas"
            aria-label={tr('Назад к карточке артиста', 'Back to artist')}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full border border-ink/10 bg-ink/[0.06]">
            {artist.avatar_url ? (
              <img src={artist.avatar_url} alt="" className="h-full w-full object-cover grayscale-[25%]" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-ink/30">
                <UserRound className="h-7 w-7" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <ProviderBadge provider={artist.provider} compact />
              <span className="text-xs text-ink/50">{artist.name}</span>
              <span className="text-xs text-ink/40">
                • {fullTracksTotal ? `${fullTracks.length} ${tr('из', 'of')} ${fullTracksTotal}` : `${fullTracks.length}`} {pluralTracks(fullTracksTotal || fullTracks.length)}
              </span>
            </div>
            <h2 className="mt-1 text-2xl font-bold tracking-tight">{modeLabel}</h2>
          </div>
          {fullTracks.length > 0 && (
            <button
              type="button"
              onClick={() => onPlay(fullTracks[0], fullTracks)}
              className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-canvas hover:opacity-90"
            >
              <Play className="h-4 w-4 fill-current" />
              {tr('Слушать', 'Play')}
            </button>
          )}
        </div>

        {fullTracksMode === 'recent' ? (
          <GroupedRecentTracks
            tracks={fullTracks}
            currentTrack={currentTrack}
            isPlaying={isPlaying}
            likedSet={likedSet}
            playlists={playlists}
            onPlay={onPlay}
            onToggleLike={onToggleLike}
            onAddToPlaylist={onAddToPlaylist}
            onFindUncensored={onFindUncensored}
            onOpenArtistName={onOpenArtistName}
            emptyMessage={
              loadingFullTracks
                ? tr('Загружаем треки…', 'Loading tracks…')
                : tr('Последние треки недоступны для этой платформы.', 'Latest tracks are unavailable for this platform.')
            }
          />
        ) : (
          <TrackList
            tracks={fullTracks}
            currentTrack={currentTrack}
            isPlaying={isPlaying}
            likedSet={likedSet}
            playlists={playlists}
            onPlay={onPlay}
            onToggleLike={onToggleLike}
            onAddToPlaylist={onAddToPlaylist}
            onFindUncensored={onFindUncensored}
            onOpenArtistName={onOpenArtistName}
            emptyMessage={
              loadingFullTracks
                ? tr('Загружаем треки…', 'Loading tracks…')
                : tr('Треки не найдены.', 'No tracks found.')
            }
          />
        )}

        <div ref={fullSentinelRef} className="flex min-h-10 items-center justify-center py-3">
          {loadingFullTracks ? (
            <span className="inline-flex items-center gap-2 text-xs text-ink/50">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {tr('Загружаем ещё треки…', 'Loading more tracks…')}
            </span>
          ) : fullTracksHasMore ? (
            <button
              type="button"
              onClick={() => void loadFullTracksPage(fullTracksMode, fullTracksOffset, fullTracksSeqRef.current)}
              className="rounded-full px-4 py-1.5 text-xs font-medium text-ink/60 transition hover:bg-ink/[0.06] hover:text-ink"
            >
              {tr('Загрузить ещё', 'Load more')}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const likesText = formatLikes(artist.likes_count);

  return (
    <div className="mx-auto max-w-5xl space-y-5 text-ink md:space-y-6">
      {/* Mobile 1:1 Yandex Music full-bleed artist hero */}
      <div className="md:hidden">
        <div className="relative -mx-3.5 -mt-3 aspect-[1/0.95] max-h-[23rem] overflow-hidden bg-ink/[0.08]">
          {artist.avatar_url ? (
            <img src={artist.avatar_url} alt="" className="h-full w-full object-cover object-top" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-ink/25">
              <UserRound className="h-24 w-24" />
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas via-black/40 to-black/35" />
          <button
            onClick={onBack}
            aria-label={tr('Назад', 'Back')}
            className="absolute left-3.5 top-3.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition active:scale-90"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Закрыть медиатеку', 'Close library')}
              className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/35 text-white/90 backdrop-blur-md transition active:scale-90 md:hidden"
            >
              <X strokeWidth={1.6} className="h-4 w-4" />
            </button>
          )}
          <div className="absolute inset-x-0 bottom-0 px-4 pb-3">
            <div className="flex items-center gap-2">
              <span className="text-[0.65rem] font-bold uppercase tracking-[0.2em] text-white/65">
                {tr('Исполнитель', 'Artist')}
              </span>
              <ProviderBadge provider={artist.provider} compact />
            </div>
            <h2 className="mt-0.5 line-clamp-2 text-[2.25rem] font-black leading-[1.04] tracking-tight text-white drop-shadow">
              {artist.name}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-white/75">
              {likesText && (
                <span className="inline-flex items-center gap-1">
                  <Heart className="h-3 w-3 fill-current" />
                  {likesText}
                </span>
              )}
              {artist.genres.length > 0 && (
                <span className="capitalize">
                  {likesText ? '· ' : ''}
                  {artist.genres.slice(0, 3).join(', ')}
                </span>
              )}
            </div>
          </div>
        </div>

        {artist.popular_tracks.length > 0 && (
          <div className="mt-3 flex items-center gap-3">
            <button
              onClick={() => onPlay(artist.popular_tracks[0], artist.popular_tracks)}
              className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-ink px-6 text-[0.95rem] font-bold text-canvas transition active:scale-95"
            >
              <Play className="h-5 w-5 fill-current" />
              {tr('Слушать', 'Play')}
            </button>
            <button
              onClick={() => {
                const idx = Math.floor(Math.random() * artist.popular_tracks.length);
                onPlay(artist.popular_tracks[idx], artist.popular_tracks);
              }}
              aria-label={tr('Перемешать', 'Shuffle')}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink transition active:scale-90"
            >
              <Shuffle className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>

      {/* Desktop artist header */}
      <div className="glass-panel hidden flex-wrap items-center gap-5 rounded-2xl p-5 md:flex">
        <button
          onClick={onBack}
          aria-label={tr('Назад', 'Back')}
          className="self-start rounded-full border border-ink/15 bg-white/60 p-2 text-ink/70 hover:bg-ink hover:text-canvas"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>

        <div className="h-28 w-28 shrink-0 overflow-hidden rounded-full border border-ink/15 bg-ink/[0.06]">
          {artist.avatar_url ? (
            <img src={artist.avatar_url} alt="" className="h-full w-full object-cover grayscale-[25%]" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-ink/30">
              <UserRound className="h-10 w-10" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <ProviderBadge provider={artist.provider} compact />
            {likesText && (
              <span className="inline-flex items-center gap-1 text-xs text-ink/55">
                <Heart className="h-3 w-3 fill-current" />
                {likesText}
              </span>
            )}
          </div>
          <h2 className="mt-1 text-2xl font-bold tracking-tight">{artist.name}</h2>
          {artist.genres.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {artist.genres.slice(0, 6).map((g) => (
                <span key={g} className="rounded-full border border-ink/12 bg-white/55 px-2.5 py-0.5 text-[0.6875rem] capitalize text-ink/70">
                  {g}
                </span>
              ))}
            </div>
          )}
          {artist.description && (
            <p className="mt-2 line-clamp-2 max-w-2xl text-xs leading-relaxed text-ink/60">
              {artist.description}
            </p>
          )}
        </div>

        {artist.popular_tracks.length > 0 && (
          <button
            onClick={() => onPlay(artist.popular_tracks[0], artist.popular_tracks)}
            className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-canvas hover:opacity-90"
          >
            <Play className="h-4 w-4 fill-current" />
            {tr('Слушать', 'Play')}
          </button>
        )}
      </div>

      {(() => {
        const allTabTracks =
          trackTab === 'popular' ? artist.popular_tracks : artist.recent_tracks ?? [];
        const displayedTracks = allTabTracks.slice(0, INITIAL_VISIBLE_TRACKS);

        return (
          <section className="space-y-2.5">
            <div className="flex items-baseline gap-2 overflow-x-auto px-0.5 md:gap-1.5 md:px-1">
              <button
                type="button"
                onClick={() => setTrackTab('popular')}
                aria-pressed={trackTab === 'popular'}
                className={`origin-left whitespace-nowrap uppercase tracking-[0.08em] transition-all duration-300 ease-out md:tracking-[0.12em] ${
                  trackTab === 'popular'
                    ? 'text-[0.8rem] font-bold text-ink md:text-[0.875rem]'
                    : 'text-[0.68rem] font-medium text-ink/40 hover:text-ink/70 md:text-[0.6875rem]'
                }`}
              >
                <span className="md:hidden">{tr('Популярные', 'Popular')}</span>
                <span className="hidden md:inline">{tr('Популярные треки', 'Popular tracks')}</span>
              </button>
              <span className="select-none text-[0.75rem] font-light text-ink/30">/</span>
              <button
                type="button"
                onClick={() => setTrackTab('recent')}
                aria-pressed={trackTab === 'recent'}
                className={`origin-left whitespace-nowrap uppercase tracking-[0.08em] transition-all duration-300 ease-out md:tracking-[0.12em] ${
                  trackTab === 'recent'
                    ? 'text-[0.8rem] font-bold text-ink md:text-[0.875rem]'
                    : 'text-[0.68rem] font-medium text-ink/40 hover:text-ink/70 md:text-[0.6875rem]'
                }`}
              >
                <span className="md:hidden">{tr('Последние', 'Latest')}</span>
                <span className="hidden md:inline">{tr('Последние треки', 'Latest tracks')}</span>
              </button>
            </div>
            <div key={trackTab} className="view-enter">
              {trackTab === 'recent' ? (
                <GroupedRecentTracks
                  tracks={displayedTracks}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  likedSet={likedSet}
                  playlists={playlists}
                  onPlay={onPlay}
                  onToggleLike={onToggleLike}
                  onAddToPlaylist={onAddToPlaylist}
                  onFindUncensored={onFindUncensored}
                  onOpenArtistName={onOpenArtistName}
                  emptyMessage={tr('Последние треки недоступны для этой платформы.', 'Latest tracks are unavailable for this platform.')}
                />
              ) : (
                <TrackList
                  tracks={displayedTracks}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  likedSet={likedSet}
                  playlists={playlists}
                  onPlay={onPlay}
                  onToggleLike={onToggleLike}
                  onAddToPlaylist={onAddToPlaylist}
                  onFindUncensored={onFindUncensored}
                  onOpenArtistName={onOpenArtistName}
                  emptyMessage={tr('Популярные треки не найдены.', 'No popular tracks found.')}
                />
              )}
            </div>
            {allTabTracks.length > 0 && (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={() => openAllTracks(trackTab)}
                  className="inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-medium text-ink/55 transition hover:bg-ink/[0.06] hover:text-ink"
                >
                  {tr('Показать все', 'Show all')}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </section>
        );
      })()}

      {artist.albums.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center gap-2 px-1">
            <h3 className="text-xs font-bold uppercase tracking-widest text-ink/50">{tr('Альбомы и синглы', 'Albums & Singles')}</h3>
            {loadingAlbum && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2 md:grid md:grid-cols-4 md:overflow-visible md:pb-0 lg:grid-cols-6">
            {artist.albums.map((al) => {
              const makeAlbumMenu = () =>
                buildCollectionMenuEntries({
                  onPlay: () => void actions.quickPlayAlbum(al.provider, al.album_id, false),
                  onShufflePlay: () => void actions.quickPlayAlbum(al.provider, al.album_id, true),
                  onAddToQueue: () => void actions.quickQueueAlbum(al.provider, al.album_id),
                  onOpen: () => void handleOpenAlbum(al),
                });
              return (
                <button
                  key={al.album_id}
                  onClick={() => void handleOpenAlbum(al)}
                  onContextMenu={(e) => openMenu(e, makeAlbumMenu())}
                  className="glass-panel group w-32 shrink-0 rounded-2xl p-2 text-left transition hover:bg-ink/[0.05] md:w-auto md:p-2.5"
                >
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-ink/[0.06]">
                    {al.cover_url ? (
                      <img
                        src={al.cover_url}
                        alt=""
                        className="h-full w-full object-cover grayscale-[20%] transition duration-300 group-hover:scale-105 group-hover:grayscale-0"
                        loading="lazy"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-ink/25">
                        <Disc3 className="h-7 w-7" />
                      </div>
                    )}

                    {/* Quick menu button (top-right on hover) */}
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        openMenuAtElement(e.currentTarget, makeAlbumMenu());
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          openMenuAtElement(e.currentTarget, makeAlbumMenu());
                        }
                      }}
                      aria-label={tr('Дополнительные действия', 'More actions')}
                      className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-canvas/90 text-ink opacity-0 shadow-sm backdrop-blur-md transition duration-200 hover:bg-ink hover:text-canvas group-hover:opacity-100"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </span>

                    {/* Quick Play button (bottom-right on hover) */}
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        void actions.quickPlayAlbum(al.provider, al.album_id, false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          void actions.quickPlayAlbum(al.provider, al.album_id, false);
                        }
                      }}
                      aria-label={tr('Слушать альбом', 'Play album')}
                      className="absolute bottom-2 right-2 flex h-8 w-8 translate-y-1 items-center justify-center rounded-full bg-ink text-canvas opacity-0 shadow-md transition duration-200 hover:scale-105 group-hover:translate-y-0 group-hover:opacity-100"
                    >
                      <Play className="h-3.5 w-3.5 translate-x-[0.5px] fill-current" />
                    </span>
                  </div>
                  <div className="mt-2 truncate text-xs font-semibold">{al.title}</div>
                  <div className="text-[0.6875rem] text-ink/50">
                    {al.year ? `${al.year} • ` : ''}
                    {al.album_type === 'single' ? tr('Сингл', 'Single') : `${al.track_count} ${tr('тр.', 'tr.')}`}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {artist.similar_artists.length > 0 && (() => {
        // Ensure half-track is always wide enough even for artists with only a few similar entries
        const base = artist.similar_artists;
        const repeatCount = base.length < 10 ? Math.ceil(10 / base.length) : 1;
        const half: ArtistSummary[] = [];
        for (let r = 0; r < repeatCount; r++) {
          half.push(...base);
        }
        const durationS = Math.max(28, Math.round(half.length * 4.4));

        return (
          <section className="space-y-2.5">
            <h3 className="px-1 text-xs font-bold uppercase tracking-widest text-ink/50">{tr('Похожие артисты', 'Similar artists')}</h3>
            <div
              className="artist-marquee pb-1"
              style={{ ['--marquee-duration' as string]: `${durationS}s` }}
            >
              <div className="artist-marquee-track">
                {[0, 1].map((copyIdx) =>
                  half.map((sim, i) => (
                    <button
                      key={`${copyIdx}-${i}-${sim.provider}:${sim.artist_id}`}
                      type="button"
                      onClick={() => onOpenArtist(sim)}
                      className="group mr-3 flex w-28 shrink-0 flex-col items-center rounded-2xl p-3 text-center transition hover:bg-ink/[0.045]"
                    >
                      <div className="h-16 w-16 overflow-hidden rounded-full bg-ink/[0.06]">
                        {sim.avatar_url ? (
                          <img
                            src={sim.avatar_url}
                            alt=""
                            className="h-full w-full object-cover grayscale-[25%] transition duration-300 group-hover:scale-105 group-hover:grayscale-0"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-ink/30">
                            <UserRound className="h-6 w-6" />
                          </div>
                        )}
                      </div>
                      <span className="mt-2 w-full truncate text-xs font-medium">{sim.name}</span>
                    </button>
                  )),
                )}
              </div>
            </div>
          </section>
        );
      })()}
    </div>
  );
}
