import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Heart,
  ListMusic,
  Loader2,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { PlaylistSummary, ProviderId, Track } from '../types';
import { trackUid } from '../lib/api';
import { buildCollectionMenuEntries } from '../lib/menuBuilders';
import { usePlayerActions } from '../lib/playerActions';
import { useContextMenu } from './ContextMenu';
import { getProviderLabel, ProviderIcon } from './ProviderBadge';
import { tr } from '../lib/i18n';
import { TrackList } from './TrackList';

export type LibrarySourceId = 'unison' | ProviderId;

export interface AccountPlaylistEntry {
  provider: ProviderId;
  playlist: PlaylistSummary;
}

const SOURCE_ORDER: LibrarySourceId[] = ['unison', 'yandex', 'spotify', 'vk', 'youtube', 'soundcloud'];

interface LibraryViewProps {
  subTab: 'playlists' | 'tracks';
  onSubTabChange: (tab: 'playlists' | 'tracks') => void;
  enabledSources: LibrarySourceId[];
  connectedProviders: ProviderId[];
  onToggleSource: (src: LibrarySourceId) => void;
  localPlaylists: PlaylistSummary[];
  accountPlaylists: AccountPlaylistEntry[];
  loadingAccountPlaylists: boolean;
  accountTracks: Track[];
  loadingAccountTracks: boolean;
  likedTracks: Track[];
  historyCount: number;
  currentTrack: Track | null;
  isPlaying: boolean;
  likedSet: Set<string>;
  onOpenLiked: () => void;
  onOpenHistory: () => void;
  onOpenLocalPlaylist: (id: string) => void;
  onOpenAccountPlaylist: (provider: ProviderId, pl: PlaylistSummary) => void;
  onSyncAccountPlaylist: (provider: ProviderId, pl: PlaylistSummary) => void;
  onCreatePlaylist: () => void;
  onRefreshAccounts: () => void;
  onEnsureAccountTracks: (force?: boolean) => void;
  onOpenAccounts: () => void;
  onPlay: (track: Track, list: Track[]) => void;
  onToggleLike: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onFindUncensored: (track: Track) => void;
  onOpenArtistName: (name: string) => void;
}

const TRACKS_PAGE_SIZE = 20;

export function LibraryView({
  subTab,
  onSubTabChange,
  enabledSources,
  connectedProviders,
  onToggleSource,
  localPlaylists,
  accountPlaylists,
  loadingAccountPlaylists,
  accountTracks,
  loadingAccountTracks,
  likedTracks,
  historyCount,
  currentTrack,
  isPlaying,
  likedSet,
  onOpenLiked,
  onOpenHistory,
  onOpenLocalPlaylist,
  onOpenAccountPlaylist,
  onSyncAccountPlaylist,
  onCreatePlaylist,
  onRefreshAccounts,
  onEnsureAccountTracks,
  onOpenAccounts,
  onPlay,
  onToggleLike,
  onAddToPlaylist,
  onFindUncensored,
  onOpenArtistName,
}: LibraryViewProps) {
  const [filterText, setFilterText] = useState('');
  const [visibleTracksCount, setVisibleTracksCount] = useState(TRACKS_PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const { openMenu, openMenuAtElement } = useContextMenu();
  const actions = usePlayerActions();

  useEffect(() => {
    if (subTab === 'tracks') {
      onEnsureAccountTracks(false);
    }
  }, [subTab, onEnsureAccountTracks]);

  useEffect(() => {
    setVisibleTracksCount(TRACKS_PAGE_SIZE);
  }, [filterText, enabledSources, subTab]);

  const normFilter = filterText.trim().toLowerCase();

  const mergedPlaylists = useMemo(() => {
    const list: Array<
      | { kind: 'local'; key: string; pl: PlaylistSummary }
      | { kind: 'account'; key: string; provider: ProviderId; pl: PlaylistSummary }
    > = [];

    if (enabledSources.includes('unison')) {
      for (const pl of localPlaylists) {
        if (!normFilter || pl.name.toLowerCase().includes(normFilter)) {
          list.push({ kind: 'local', key: `local:${pl.id}`, pl });
        }
      }
    }

    for (const entry of accountPlaylists) {
      if (!enabledSources.includes(entry.provider)) continue;
      const pName = entry.playlist.name.toLowerCase();
      const owner = (entry.playlist.owner || '').toLowerCase();
      const provLabel = getProviderLabel(entry.provider).toLowerCase();
      if (
        !normFilter ||
        pName.includes(normFilter) ||
        owner.includes(normFilter) ||
        provLabel.includes(normFilter)
      ) {
        list.push({
          kind: 'account',
          key: `acc:${entry.provider}:${entry.playlist.id}`,
          provider: entry.provider,
          pl: entry.playlist,
        });
      }
    }

    return list;
  }, [enabledSources, localPlaylists, accountPlaylists, normFilter]);

  const mergedTracks = useMemo(() => {
    const seen = new Set<string>();
    const out: Track[] = [];
    const pushIfNew = (t: Track) => {
      const uid = trackUid(t);
      if (seen.has(uid)) return;
      if (normFilter) {
        const hay = `${t.title} ${t.artists.join(' ')} ${t.album || ''}`.toLowerCase();
        if (!hay.includes(normFilter)) return;
      }
      seen.add(uid);
      out.push(t);
    };

    if (enabledSources.includes('unison')) {
      for (const t of likedTracks) pushIfNew(t);
    }
    for (const t of accountTracks) {
      if (enabledSources.includes(t.provider)) pushIfNew(t);
    }
    return out;
  }, [enabledSources, likedTracks, accountTracks, normFilter]);

  const visibleTracks = useMemo(
    () => mergedTracks.slice(0, visibleTracksCount),
    [mergedTracks, visibleTracksCount],
  );

  useEffect(() => {
    if (subTab !== 'tracks' || visibleTracksCount >= mergedTracks.length) return;
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const root = sentinel.closest('.player-tray-sheet') as Element | null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleTracksCount((c) => c + TRACKS_PAGE_SIZE);
        }
      },
      { root, rootMargin: '220px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [subTab, visibleTracksCount, mergedTracks.length]);

  const isBusy = subTab === 'playlists' ? loadingAccountPlaylists : loadingAccountTracks;

  return (
    <div className="space-y-5 px-6 py-4">
      {/* Always-accessible local anchors: Liked & History */}
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={onOpenLiked}
          className="flex items-center justify-between rounded-2xl px-4 py-3 text-left transition hover:bg-ink/[0.05]"
        >
          <span className="flex items-center gap-3">
            <Heart className="h-4 w-4 text-ink/70" />
            <span className="text-sm font-semibold">{tr('Избранное', 'Favorites')}</span>
          </span>
          <span className="tabular-nums text-xs text-ink/45">{likedTracks.length}</span>
        </button>
        <button
          type="button"
          onClick={onOpenHistory}
          className="flex items-center justify-between rounded-2xl px-4 py-3 text-left transition hover:bg-ink/[0.05]"
        >
          <span className="flex items-center gap-3">
            <Clock className="h-4 w-4 text-ink/70" />
            <span className="text-sm font-semibold">{tr('История', 'History')}</span>
          </span>
          <span className="tabular-nums text-xs text-ink/45">{historyCount}</span>
        </button>
      </div>

      {/* Typographic Switcher + Quick Filter & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink/[0.08] pt-4">
        <div className="flex items-baseline gap-1.5 px-1">
          <button
            type="button"
            onClick={() => onSubTabChange('playlists')}
            aria-pressed={subTab === 'playlists'}
            className={`origin-left uppercase tracking-[0.12em] transition-all duration-300 ease-out ${
              subTab === 'playlists'
                ? 'text-[0.875rem] font-bold text-ink'
                : 'text-[0.6875rem] font-medium text-ink/40 hover:text-ink/70'
            }`}
          >
            {tr('Плейлисты', 'Playlists')}
          </button>
          <span className="select-none text-[0.75rem] font-light text-ink/30">/</span>
          <button
            type="button"
            onClick={() => onSubTabChange('tracks')}
            aria-pressed={subTab === 'tracks'}
            className={`origin-left uppercase tracking-[0.12em] transition-all duration-300 ease-out ${
              subTab === 'tracks'
                ? 'text-[0.875rem] font-bold text-ink'
                : 'text-[0.6875rem] font-medium text-ink/40 hover:text-ink/70'
            }`}
          >
            {tr('Треки', 'Tracks')}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* Source icon multi-select toggles */}
          <div className="flex items-center gap-1">
            {SOURCE_ORDER.map((src) => {
              const isUnison = src === 'unison';
              const isConnected = isUnison || connectedProviders.includes(src);
              const on = isConnected && enabledSources.includes(src);
              const label = isUnison ? tr('Unison (локальные)', 'Unison (local)') : getProviderLabel(src);
              const tooltip = !isConnected
                ? `${label} — ${tr('не подключён (нажмите, чтобы подключить)', 'not connected (click to connect)')}`
                : label;
              return (
                <button
                  key={src}
                  type="button"
                  onClick={() => onToggleSource(src)}
                  aria-pressed={on}
                  aria-label={tooltip}
                  className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
                    on
                      ? 'bg-ink text-canvas'
                      : isConnected
                      ? 'text-ink/45 hover:bg-ink/[0.06] hover:text-ink/80'
                      : 'text-ink/25 opacity-60 hover:bg-ink/[0.05] hover:opacity-90'
                  }`}
                >
                  {isUnison ? (
                    <span className={`h-2 w-2 rounded-full ${on ? 'bg-canvas' : 'bg-current'}`} />
                  ) : (
                    <ProviderIcon provider={src} className="h-3.5 w-3.5 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>

          <span className="hidden h-4 w-px bg-ink/[0.1] sm:block" />

          {/* Quick inline library filter */}
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ink/40" />
            <input
              ref={filterInputRef}
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder={subTab === 'playlists' ? tr('Поиск по плейлистам…', 'Filter playlists…') : tr('Поиск по трекам…', 'Filter tracks…')}
              className="h-7 w-44 rounded-full border border-ink/[0.1] bg-ink/[0.03] pl-7 pr-7 text-[0.75rem] text-ink placeholder:text-ink/40 transition focus:w-52 focus:border-ink/25 focus:bg-white/60 focus:outline-none"
            />
            {filterText && (
              <button
                type="button"
                onClick={() => {
                  setFilterText('');
                  filterInputRef.current?.focus();
                }}
                aria-label={tr('Очистить фильтр', 'Clear filter')}
                className="absolute right-1.5 flex h-4 w-4 items-center justify-center rounded-full text-ink/45 hover:bg-ink/[0.08] hover:text-ink"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {subTab === 'playlists' && (
            <button
              type="button"
              onClick={onCreatePlaylist}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-ink/65 transition hover:bg-ink/[0.06] hover:text-ink"
              aria-label={tr('Новый общий плейлист', 'New local playlist')}
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{tr('Новый', 'New')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onRefreshAccounts();
              if (subTab === 'tracks') onEnsureAccountTracks(true);
            }}
            disabled={isBusy}
            aria-label={tr('Обновить медиатеку', 'Refresh library')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink/50 transition hover:bg-ink/[0.06] hover:text-ink disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div key={subTab} className="view-enter">
        {subTab === 'playlists' ? (
          mergedPlaylists.length === 0 ? (
            <div className="py-12 text-center text-xs text-ink/45">
              {loadingAccountPlaylists ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-ink" />
                  {tr('Загружаем плейлисты из подключённых аккаунтов…', 'Loading playlists from connected accounts…')}
                </span>
              ) : normFilter ? (
                tr('По этому фильтру плейлисты не найдены.', 'No playlists match this filter.')
              ) : (
                <div className="space-y-3">
                  <p>{tr('Создайте общий плейлист или подключите аккаунты, чтобы видеть их здесь.', 'Create a playlist or connect accounts to see them here.')}</p>
                  {connectedProviders.length === 0 && (
                    <button
                      type="button"
                      onClick={onOpenAccounts}
                      className="rounded-full border border-ink/15 px-3.5 py-1.5 text-xs font-medium text-ink/75 transition hover:bg-ink hover:text-canvas"
                    >
                      {tr('Подключить аккаунты', 'Connect accounts')}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {mergedPlaylists.map((item) => {
                const { pl } = item;
                const isAccount = item.kind === 'account';
                const provLabel = isAccount ? getProviderLabel(item.provider) : 'Unison';
                const subtitle =
                  pl.track_count > 0 ? `${provLabel} · ${pl.track_count} ${tr('тр.', 'tr.')}` : provLabel;
                const makePlaylistMenu = () =>
                  buildCollectionMenuEntries({
                    onPlay: () =>
                      void actions.quickPlayPlaylist(
                        isAccount ? 'account' : 'local',
                        pl.id,
                        isAccount ? item.provider : undefined,
                        false,
                      ),
                    onShufflePlay: () =>
                      void actions.quickPlayPlaylist(
                        isAccount ? 'account' : 'local',
                        pl.id,
                        isAccount ? item.provider : undefined,
                        true,
                      ),
                    onAddToQueue: () =>
                      void actions.quickQueuePlaylist(
                        isAccount ? 'account' : 'local',
                        pl.id,
                        isAccount ? item.provider : undefined,
                      ),
                    onOpen: () =>
                      isAccount
                        ? onOpenAccountPlaylist(item.provider, pl)
                        : onOpenLocalPlaylist(pl.id),
                    onSyncToLocal: isAccount
                      ? () => onSyncAccountPlaylist(item.provider, pl)
                      : undefined,
                    onRename:
                      isAccount && item.provider === 'yandex' && !pl.is_virtual
                        ? () => actions.renameRemotePlaylist(item.provider, pl)
                        : undefined,
                    onDelete: !isAccount
                      ? () => actions.deletePlaylist(pl.id)
                      : item.provider === 'yandex' && !pl.is_virtual
                      ? () => actions.deleteRemotePlaylist(item.provider, pl)
                      : undefined,
                    deleteLabel:
                      isAccount && item.provider === 'yandex'
                        ? tr('Удалить на Яндексе', 'Delete on Yandex')
                        : tr('Удалить плейлист', 'Delete playlist'),
                  });

                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      isAccount
                        ? onOpenAccountPlaylist(item.provider, pl)
                        : onOpenLocalPlaylist(pl.id)
                    }
                    onContextMenu={(e) => openMenu(e, makePlaylistMenu())}
                    className="group relative flex flex-col rounded-2xl p-2.5 text-left transition hover:bg-ink/[0.05]"
                  >
                    <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-ink/[0.06]">
                      {pl.cover_url ? (
                        <img
                          src={pl.cover_url}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover grayscale-[20%] transition duration-300 group-hover:scale-105 group-hover:grayscale-0"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-ink/30">
                          {pl.is_virtual ? (
                            <Heart className="h-8 w-8" />
                          ) : (
                            <ListMusic className="h-8 w-8" />
                          )}
                        </div>
                      )}

                      {/* Source badge (top-left) */}
                      <span
                        aria-label={provLabel}
                        className="absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-canvas/90 text-ink shadow-sm backdrop-blur-md"
                      >
                        {isAccount ? (
                          <ProviderIcon provider={item.provider} className="h-3.5 w-3.5" />
                        ) : (
                          <span className="h-2 w-2 rounded-full bg-ink" />
                        )}
                      </span>

                      {/* Quick menu button (top-right on hover) */}
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation();
                          openMenuAtElement(e.currentTarget, makePlaylistMenu());
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            openMenuAtElement(e.currentTarget, makePlaylistMenu());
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
                          void actions.quickPlayPlaylist(
                            isAccount ? 'account' : 'local',
                            pl.id,
                            isAccount ? item.provider : undefined,
                            false,
                          );
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            void actions.quickPlayPlaylist(
                              isAccount ? 'account' : 'local',
                              pl.id,
                              isAccount ? item.provider : undefined,
                              false,
                            );
                          }
                        }}
                        aria-label={tr('Слушать плейлист', 'Play playlist')}
                        className="absolute bottom-2 right-2 flex h-8 w-8 translate-y-1 items-center justify-center rounded-full bg-ink text-canvas opacity-0 shadow-md transition duration-200 hover:scale-105 group-hover:translate-y-0 group-hover:opacity-100"
                      >
                        <Play className="h-3.5 w-3.5 translate-x-[0.5px] fill-current" />
                      </span>
                    </div>

                    <span className="mt-2.5 w-full truncate text-[0.8125rem] font-semibold leading-tight text-ink">
                      {pl.name}
                    </span>
                    <span className="mt-0.5 w-full truncate text-[0.6875rem] text-ink/45">
                      {subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          )
        ) : (
          <div>
            {loadingAccountTracks && mergedTracks.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-xs text-ink/50">
                <Loader2 className="mb-2 h-5 w-5 animate-spin text-ink" />
                {tr('Подтягиваем треки из подключённых аккаунтов…', 'Fetching tracks from connected accounts…')}
              </div>
            ) : (
              <>
                <TrackList
                  tracks={visibleTracks}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  likedSet={likedSet}
                  playlists={localPlaylists}
                  onPlay={(t) => onPlay(t, mergedTracks)}
                  onToggleLike={onToggleLike}
                  onAddToPlaylist={onAddToPlaylist}
                  onFindUncensored={onFindUncensored}
                  onOpenArtistName={onOpenArtistName}
                  emptyMessage={
                    normFilter
                      ? tr('По этому фильтру треки не найдены.', 'No tracks match this filter.')
                      : tr('Треки из подключённых аккаунтов и «Избранного» появятся здесь.', 'Tracks from connected accounts and Favorites will appear here.')
                  }
                />
                <div ref={sentinelRef} className="flex min-h-8 items-center justify-center py-2">
                  {loadingAccountTracks && (
                    <span className="inline-flex items-center gap-2 text-xs text-ink/45">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {tr('Догружаем треки…', 'Loading more tracks…')}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {connectedProviders.length < 5 && !normFilter && (
          <div className="mt-4 flex justify-center border-t border-ink/[0.06] pt-3">
            <button
              type="button"
              onClick={onOpenAccounts}
              className="text-[0.6875rem] font-medium text-ink/40 transition hover:text-ink/80"
            >
              {tr(`Подключено аккаунтов: ${connectedProviders.length} из 5 · Управлять аккаунтами`, `Accounts connected: ${connectedProviders.length} of 5 · Manage accounts`)}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
