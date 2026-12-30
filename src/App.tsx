import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowLeft,
  ArrowUp,
  BarChart3,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Copy,
  Disc3,
  Heart,
  Library,
  ListMusic,
  ListOrdered,
  Loader2,
  Mic2,
  Minus,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Square,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import type {
  AlbumDetail,
  ArtistDetail,
  ArtistSummary,
  LyricsAvailabilityFlag,
  LyricsResult,
  PlaylistDetail,
  PlaylistSummary,
  ProviderId,
  ProviderInfo,
  QueueSource,
  SearchProviderResult,
  SearchSuggestionsResponse,
  SettingsPayload,
  Track,
  UiStatePayload,
  UpdateInfo,
  UpdateProgressEvent,
  WaveSourceId,
} from './types';
import { api, buildStreamUrl, prefetchStream, trackUid } from './lib/api';
import { AudioEngine } from './lib/audioEngine';
import { isAndroidRuntime, isTvRuntime, subscribeTauriEvent } from './lib/desktopBridge';
import { installTvSpatialNav } from './lib/tvSpatialNav';
import { PlaybackProgressProvider, PlayerActionsProvider } from './lib/playerActions';
import { applyUiScale } from './lib/uiScale';
import { ArtistView } from './components/ArtistView';
import { AtlasLyricsColumn, AtlasQueueColumn, formatQueueHeaderTitle } from './components/AtlasSideColumns';
import { BlackHoleCanvas } from './components/BlackHoleCanvas';
import { BlackHoleLauncher } from './components/BlackHoleLauncher';
import { BlacklistPickerModal } from './components/BlacklistPickerModal';
import { CommandPalette, type PaletteCommand } from './components/CommandPalette';
import { ContextMenuProvider } from './components/ContextMenu';
import { EqPanel } from './components/EqPanel';
import { LibraryView, type AccountPlaylistEntry, type LibrarySourceId } from './components/LibraryView';
import { LyricsPanel } from './components/LyricsPanel';
import { MiniPlayer } from './components/MiniPlayer';
import { MobilePlayerSheet } from './components/MobilePlayerSheet';
import { PlayerBar } from './components/PlayerBar';
import { getProviderLabel, ProviderBadge, ProviderIcon } from './components/ProviderBadge';
import { QuoteCardModal } from './components/QuoteCardModal';
import { SettingsView, type SettingsSection } from './components/SettingsView';
import { StartupSplash } from './components/StartupSplash';
import { StatsView } from './components/StatsView';
import { WaveStudioView } from './components/WaveStudioView';
import { TrackList } from './components/TrackList';
import { UpdateBanner } from './components/UpdateBanner';
import { ChangelogModal, CURRENT_APP_VERSION, WhatsNewModal } from './components/WhatsNewModal';
import { isWindowVisible, onWindowVisibleChange } from './lib/windowVisibility';
import { I18nProvider, pluralTracks, syncLanguageOnly, tr } from './lib/i18n';

type View =
  | { kind: 'search' }
  | { kind: 'accounts' }
  | { kind: 'import' }
  | { kind: 'stats' }
  | { kind: 'settings' }
  | { kind: 'liked' }
  | { kind: 'history' }
  | { kind: 'queue' }
  | { kind: 'artist' }
  | { kind: 'album'; provider: ProviderId; id: string; title?: string }
  | { kind: 'playlist'; id: string }
  | { kind: 'account_playlist'; provider: ProviderId; id: string; name: string };

function serializeTrayView(view: View): Record<string, unknown> | null {
  if (
    view.kind === 'accounts' ||
    view.kind === 'import' ||
    view.kind === 'stats' ||
    view.kind === 'settings' ||
    view.kind === 'artist'
  ) {
    return null;
  }
  return { ...view };
}

function parseSavedView(raw: unknown): View | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const kind = v.kind;
  if (kind === 'search' || kind === 'liked' || kind === 'history' || kind === 'queue') {
    return { kind };
  }
  if (kind === 'playlist' && typeof v.id === 'string' && v.id) {
    return { kind: 'playlist', id: v.id };
  }
  if (
    kind === 'account_playlist' &&
    typeof v.provider === 'string' &&
    typeof v.id === 'string' &&
    v.id
  ) {
    return {
      kind: 'account_playlist',
      provider: v.provider as ProviderId,
      id: v.id,
      name: typeof v.name === 'string' && v.name ? v.name : tr('Плейлист', 'Playlist'),
    };
  }
  if (kind === 'album' && typeof v.provider === 'string' && typeof v.id === 'string' && v.id) {
    return {
      kind: 'album',
      provider: v.provider as ProviderId,
      id: v.id,
      title: typeof v.title === 'string' ? v.title : undefined,
    };
  }
  return null;
}

function viewFromQueueSource(src: QueueSource | null | undefined): View | null {
  if (!src) return null;
  if (src.kind === 'playlist' && src.id) {
    if (src.provider) {
      return { kind: 'account_playlist', provider: src.provider, id: src.id, name: src.title || tr('Плейлист', 'Playlist') };
    }
    return { kind: 'playlist', id: src.id };
  }
  if (src.kind === 'album' && src.id && src.provider) {
    return { kind: 'album', provider: src.provider, id: src.id, title: src.title };
  }
  if (src.kind === 'liked') return { kind: 'liked' };
  if (src.kind === 'history') return { kind: 'history' };
  if (src.kind === 'queue' || src.kind === 'wave' || src.kind === 'search' || src.kind === 'artist') {
    return { kind: 'queue' };
  }
  return null;
}

function sameTrayView(a: View, b: View): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'playlist' && b.kind === 'playlist') return a.id === b.id;
  if (a.kind === 'account_playlist' && b.kind === 'account_playlist') {
    return a.provider === b.provider && a.id === b.id;
  }
  if (a.kind === 'album' && b.kind === 'album') {
    return a.provider === b.provider && a.id === b.id;
  }
  return true;
}

interface Toast {
  id: number;
  message: string;
  tone: 'ok' | 'error';
}

const DEFAULT_SETTINGS: SettingsPayload = {
  eq_enabled: true,
  eq_preset: 'Flat',
  eq_gains: new Array(10).fill(0),
  preamp_db: 0,
  balance: 0,
  volume: 0.8,
  audio_quality: 'high',
  auto_match_fallback: true,
  proxy_enabled: false,
  proxy_url: '',
  proxy_scope: 'foreign',
  auto_replace_censored: false,
  prefer_explicit: true,
  uncensored_sources: ['soundcloud', 'youtube', 'vk', 'yandex'],
  close_to_tray: true,
  discord_rpc_enabled: true,
  discord_client_id: '',
  global_hotkeys_enabled: true,
  app_icon_variant: 'dark',
  auto_update: true,
  window_remember_bounds: true,
  window_start_maximized: false,
  crossfade_sec: 0,
  normalize_volume: false,
};

const SEARCH_PROVIDERS: ProviderId[] = ['yandex', 'spotify', 'vk', 'youtube', 'soundcloud'];
const SEARCH_PAGE_SIZE = 20;

export default function App() {
  const [view, setView] = useState<View>({ kind: 'search' });
  const [showHomeLyrics, setShowHomeLyrics] = useState(true);
  const [splashKey, setSplashKey] = useState<number | null>(1);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const whatsNewCheckedRef = useRef(false);
  const autoUpdateStartedRef = useRef<string | null>(null);
  const [updateBannerVisible, setUpdateBannerVisible] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [blacklistBusy, setBlacklistBusy] = useState(false);
  const [shieldBusy, setShieldBusy] = useState(false);
  const blacklistCheckedRef = useRef<Set<string>>(new Set());
  const blacklistInflightRef = useRef<Set<string>>(new Set());
  const blacklistCacheRef = useRef<Map<string, Track>>(new Map());
  const activeUidRef = useRef<string | null>(null);
  const playSeqRef = useRef<number>(0);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      if (document.documentElement.getAttribute('data-theme') === 'dark') return 'dark';
      const saved = localStorage.getItem('unison-theme');
      if (saved === 'dark') return 'dark';
      if (saved === 'light') return 'light';
      return isAndroidRuntime() || isTvRuntime() ? 'dark' : 'light';
    } catch {
      return isAndroidRuntime() || isTvRuntime() ? 'dark' : 'light';
    }
  });
  const [lyricsFocusMode, setLyricsFocusMode] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [hasWindowControls, setHasWindowControls] = useState(
    () => Boolean(typeof window !== 'undefined' && window.__UNISON_RUNTIME__ !== 'android' && !isTvRuntime() && window.pywebview?.api?.close_window),
  );
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [likedTracks, setLikedTracks] = useState<Track[]>([]);
  const [historyTracks, setHistoryTracks] = useState<Track[]>([]);
  const [activePlaylist, setActivePlaylist] = useState<PlaylistDetail | null>(null);
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [librarySources, setLibrarySources] = useState<LibrarySourceId[]>(['unison', ...SEARCH_PROVIDERS]);
  const [accountPlaylists, setAccountPlaylists] = useState<AccountPlaylistEntry[]>([]);
  const [loadingAccountPlaylists, setLoadingAccountPlaylists] = useState(false);
  const [accountTracks, setAccountTracks] = useState<Track[]>([]);
  const [loadingAccountTracks, setLoadingAccountTracks] = useState(false);
  const accountPlaylistsLoadedRef = useRef(false);
  const accountTracksLoadedRef = useRef(false);
  const accPlaylistOriginRef = useRef<'library' | 'accounts'>('library');

  // Search
  const [query, setQuery] = useState('');
  const [enabledProviders, setEnabledProviders] = useState<ProviderId[]>([
    'yandex',
    'youtube',
    'soundcloud',
  ]);
  const [searchTracks, setSearchTracks] = useState<Track[]>([]);
  const [searchArtists, setSearchArtists] = useState<ArtistSummary[]>([]);
  const [searchMeta, setSearchMeta] = useState<SearchProviderResult[]>([]);
  const [pendingProviders, setPendingProviders] = useState<ProviderId[]>([]);
  const [searching, setSearching] = useState(false);
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const searchPerProviderRef = useRef<Map<ProviderId, SearchProviderResult>>(new Map());
  const searchArtistMapRef = useRef<Map<string, ArtistSummary>>(new Map());
  const searchProviderOffsetsRef = useRef<Map<ProviderId, number>>(new Map());
  const searchProviderHasMoreRef = useRef<Map<ProviderId, boolean>>(new Map());
  const searchSeqRef = useRef<number>(0);
  const extraSearchAbortsRef = useRef<AbortController[]>([]);
  const loadingMoreRef = useRef<boolean>(false);
  const searchSentinelRef = useRef<HTMLDivElement | null>(null);
  const [visibleSearchCount, setVisibleSearchCount] = useState(SEARCH_PAGE_SIZE);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  // 0 = closed (player at bottom), 1 = open (player under header), 2 = expanded full-height (player hidden above)
  const [trayStage, setTrayStage] = useState<0 | 1 | 2>(0);
  const [sheetTab, setSheetTab] = useState<'library' | 'search' | 'wave'>('library');
  const [librarySubTab, setLibrarySubTab] = useState<'playlists' | 'tracks'>('playlists');
  const wheelLockRef = useRef<number>(0);
  const savedSheetScrollTopRef = useRef<number>(0);
  const resultsOpen = trayStage > 0;
  const setResultsOpen = useCallback((val: boolean | ((cur: boolean) => boolean)) => {
    setTrayStage((cur) => {
      const open = typeof val === 'function' ? val(cur > 0) : val;
      if (!open) return 0;
      const instantSheet =
        (typeof window !== 'undefined' && window.innerWidth <= 768) || isTvRuntime();
      return instantSheet ? 2 : cur === 2 ? 2 : 1;
    });
  }, []);
  const [mobilePlayerOpen, setMobilePlayerOpen] = useState(false);
  const traySwipeStartYRef = useRef<number | null>(null);
  const traySwipeStartXRef = useRef<number | null>(null);
  const sheetSwipeStartYRef = useRef<number | null>(null);
  const sheetBackSwipeRef = useRef<{ x: number; y: number; ts: number; axis: 'none' | 'h' | 'v' } | null>(null);
  const [sheetBackDragX, setSheetBackDragX] = useState(0);
  const [sheetBackDragging, setSheetBackDragging] = useState(false);

  // Autocomplete
  const [suggestions, setSuggestions] = useState<SearchSuggestionsResponse | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [suggestIdx, setSuggestIdx] = useState(-1);
  const searchAbortRef = useRef<AbortController | null>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const resultsSheetRef = useRef<HTMLDivElement | null>(null);
  const rightDrawerRef = useRef<HTMLElement | null>(null);

  // Artist card
  const [activeArtist, setActiveArtist] = useState<ArtistDetail | null>(null);
  const [activeArtistName, setActiveArtistName] = useState('');
  const [activeArtistProvider, setActiveArtistProvider] = useState<ProviderId>('yandex');
  const [loadingArtist, setLoadingArtist] = useState(false);
  const [switchingArtistProvider, setSwitchingArtistProvider] = useState<ProviderId | null>(null);
  const [prevViewBeforeArtist, setPrevViewBeforeArtist] = useState<View>({ kind: 'search' });
  const [activeAlbum, setActiveAlbum] = useState<AlbumDetail | null>(null);
  const [loadingAlbum, setLoadingAlbum] = useState(false);
  const [prevViewBeforeAlbum, setPrevViewBeforeAlbum] = useState<View>({ kind: 'search' });
  const artistCardCacheRef = useRef<Map<string, ArtistDetail>>(new Map());
  const artistReqSeqRef = useRef<number>(0);
  const [sheetScrolledDown, setSheetScrolledDown] = useState(false);

  // Player
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueSource, setQueueSource] = useState<QueueSource | null>(null);
  const [queueEpoch, setQueueEpoch] = useState<number>(0);
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);

  // Settings / EQ / Lyrics / Mini
  const [settings, setSettings] = useState<SettingsPayload>(DEFAULT_SETTINGS);
  const [waveSelectedSource, setWaveSelectedSource] = useState<WaveSourceId>('yandex');
  const [activeWaveSource, setActiveWaveSource] = useState<WaveSourceId | null>(null);
  const [loadingWave, setLoadingWave] = useState(false);
  const onCoreHoverRef = useRef((h: boolean) => {
    window.dispatchEvent(new CustomEvent('unison-core-hover', { detail: h }));
  });
  const waveBatchIdRef = useRef<string | null>(null);
  const waveFetchingMoreRef = useRef(false);
  const [eqPresets, setEqPresets] = useState<Record<string, number[]>>({
    Flat: new Array(10).fill(0),
  });
  const [rightTab, setRightTab] = useState<'lyrics' | 'eq' | null>(null);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [switchingLyricsSource, setSwitchingLyricsSource] = useState(false);
  const lyricsReqIdRef = useRef(0);
  const [lyricsFlags, setLyricsFlags] = useState<Record<string, LyricsAvailabilityFlag>>({});
  const lyricsCheckedRef = useRef<Set<string>>(new Set());
  const lyricsPendingBatchRef = useRef<Map<string, { provider: ProviderId; track_id: string }>>(new Map());
  const lyricsBatchTimerRef = useRef<number | null>(null);
  const stateHydratedRef = useRef(false);
  const lastTimeUpdateRef = useRef(0);
  const lastSavedQueueRef = useRef<Track[] | null>(null);
  const lastFullSnapRef = useRef<string>('');
  const restoredPendingSeekRef = useRef<number | null>(null);
  const latestSettingsRef = useRef<SettingsPayload>(DEFAULT_SETTINGS);
  const settingsDirtyRef = useRef(false);
  const latestUiStateRef = useRef<UiStatePayload | null>(null);
  const saveUiStateTimerRef = useRef<number | null>(null);
  const [miniMode, setMiniMode] = useState(false);

  // Modals / Toasts
  const [newPlModal, setNewPlModal] = useState(false);
  const [newPlName, setNewPlName] = useState('');
  const [geniusModal, setGeniusModal] = useState(false);
  const [geniusDraft, setGeniusDraft] = useState('');
  const [savingGenius, setSavingGenius] = useState(false);
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [blacklistRuleTarget, setBlacklistRuleTarget] = useState<{
    original: Track;
    currentReplacement?: Track | null;
  } | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('appearance');
  const [sleepTimerMode, setSleepTimerMode] = useState<number | 'track' | null>(null);
  const [sleepEndAt, setSleepEndAt] = useState<number | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const preMuteVolRef = useRef<number>(0.8);
  const [newPlTarget, setNewPlTarget] = useState<'local' | 'yandex'>('local');
  const [renameTarget, setRenameTarget] = useState<{ provider: ProviderId; playlist: PlaylistSummary } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [replacingCensored, setReplacingCensored] = useState(false);
  const [checkNonExplicit, setCheckNonExplicit] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastTimerRef = useRef<number>(1);

  const notify = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => {
    const id = toastTimerRef.current++;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  // Keep module-level tr() synced before App's own JSX renders so RU<->EN has zero 1-render lag
  syncLanguageOnly(settings.language ?? 'ru');

  const currentTrack = currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;
  activeUidRef.current = currentTrack ? trackUid(currentTrack) : null;
  const likedSet = useMemo(() => new Set(likedTracks.map(trackUid)), [likedTracks]);

  const connectedProviders = useMemo(
    () => providers.filter((p) => p.account?.connected).map((p) => p.id),
    [providers],
  );
  const connectedProvidersKey = connectedProviders.join(',');

  const refreshAccountPlaylists = useCallback(
    async (force = false) => {
      if (!connectedProviders.length) {
        setAccountPlaylists([]);
        accountPlaylistsLoadedRef.current = true;
        return;
      }
      if (accountPlaylistsLoadedRef.current && !force) return;
      setLoadingAccountPlaylists(true);
      try {
        const results = await Promise.allSettled(
          connectedProviders.map(async (pid) => {
            const list = await api.getAccountPlaylists(pid);
            return list.map((playlist) => ({ provider: pid, playlist }));
          }),
        );
        const collected: AccountPlaylistEntry[] = [];
        for (const r of results) {
          if (r.status === 'fulfilled') collected.push(...r.value);
        }
        setAccountPlaylists(collected);
        accountPlaylistsLoadedRef.current = true;
      } finally {
        setLoadingAccountPlaylists(false);
      }
    },
    [connectedProviders],
  );

  const ensureAccountTracks = useCallback(
    async (force = false) => {
      if (!connectedProviders.length) {
        setAccountTracks([]);
        accountTracksLoadedRef.current = true;
        return;
      }
      if (accountTracksLoadedRef.current && !force) return;
      setLoadingAccountTracks(true);
      try {
        let sourcePlaylists = accountPlaylists;
        if (!accountPlaylistsLoadedRef.current || force) {
          const pResults = await Promise.allSettled(
            connectedProviders.map(async (pid) => {
              const list = await api.getAccountPlaylists(pid);
              return list.map((playlist) => ({ provider: pid, playlist }));
            }),
          );
          sourcePlaylists = [];
          for (const r of pResults) {
            if (r.status === 'fulfilled') sourcePlaylists.push(...r.value);
          }
          setAccountPlaylists(sourcePlaylists);
          accountPlaylistsLoadedRef.current = true;
        }

        const targets: AccountPlaylistEntry[] = [];
        for (const pid of connectedProviders) {
          const forPid = sourcePlaylists.filter((e) => e.provider === pid);
          const likedVirtual = forPid.find(
            (e) =>
              e.playlist.is_virtual &&
              ['liked', 'my_music', 'likes'].includes(e.playlist.id),
          );
          const fallback = forPid.find((e) => e.playlist.is_virtual) ?? forPid[0];
          const pick = likedVirtual ?? fallback;
          if (pick) targets.push(pick);
        }

        const tResults = await Promise.allSettled(
          targets.map((e) => api.getAccountPlaylistDetail(e.provider, e.playlist.id)),
        );
        const seen = new Set<string>();
        const merged: Track[] = [];
        for (const r of tResults) {
          if (r.status !== 'fulfilled') continue;
          for (const t of r.value.tracks) {
            const uid = trackUid(t);
            if (!seen.has(uid)) {
              seen.add(uid);
              merged.push(t);
            }
          }
        }
        setAccountTracks(merged);
        accountTracksLoadedRef.current = true;
      } finally {
        setLoadingAccountTracks(false);
      }
    },
    [connectedProviders, accountPlaylists],
  );

  // Auto-load account playlists whenever connected accounts set changes
  useEffect(() => {
    accountPlaylistsLoadedRef.current = false;
    accountTracksLoadedRef.current = false;
    void refreshAccountPlaylists(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectedProvidersKey]);

  const toggleLibrarySource = useCallback(
    (src: LibrarySourceId) => {
      if (src !== 'unison' && !connectedProviders.includes(src)) {
        notify(tr(`Сначала подключите ${getProviderLabel(src)} во вкладке «Аккаунты»`, `Connect ${getProviderLabel(src)} in Accounts first`));
        setView({ kind: 'accounts' });
        setResultsOpen(false);
        return;
      }
      setLibrarySources((prev) => {
        const activeList = prev.filter(
          (s) => s === 'unison' || connectedProviders.includes(s),
        );
        if (prev.includes(src)) {
          if (activeList.length <= 1) return prev;
          return prev.filter((x) => x !== src);
        }
        return [...prev, src];
      });
    },
    [connectedProviders, notify, setResultsOpen],
  );

  const refreshProviders = useCallback(async () => {
    try {
      const list = await api.getProviders();
      setProviders(list);
    } catch {
      // ignore while warming up
    }
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const [pls, likes, hist] = await Promise.all([
        api.listPlaylists(),
        api.getLiked(),
        api.getHistory(),
      ]);
      setPlaylists(pls);
      setLikedTracks(likes);
      setHistoryTracks(hist);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (audioRef.current && !engineRef.current) {
      engineRef.current = new AudioEngine(audioRef.current, {
        onState: (s) => nativeAudioHandlersRef.current.onState(s),
        onEnded: () => nativeAudioHandlersRef.current.onEnded(),
        onError: (msg) => nativeAudioHandlersRef.current.onError(msg),
      });
    }
    void refreshProviders();
    void refreshLibrary();
    void api.getEqPresets().then((d) => setEqPresets(d.presets)).catch(() => undefined);
    void api
      .getSettings()
      .then((s) => {
        setSettings(s);
        latestSettingsRef.current = s;
        if (engineRef.current) engineRef.current.setVolume(s.volume);
        else if (audioRef.current) audioRef.current.volume = s.volume;

        // Show "What's New" strictly ONCE after updating (persisted in SQLite settings + localStorage!)
        if (!whatsNewCheckedRef.current) {
          whatsNewCheckedRef.current = true;
          let lsSeen = '';
          try {
            lsSeen = localStorage.getItem('unison-last-seen-version') || '';
          } catch {
            // ignore
          }
          const dbSeen = s.last_seen_version || '';
          if (dbSeen !== CURRENT_APP_VERSION && lsSeen !== CURRENT_APP_VERSION) {
            window.setTimeout(() => setWhatsNewOpen(true), 1600);
            try {
              localStorage.setItem('unison-last-seen-version', CURRENT_APP_VERSION);
            } catch {
              // ignore
            }
            const next = { ...s, last_seen_version: CURRENT_APP_VERSION };
            setSettings(next);
            latestSettingsRef.current = next;
            void api.saveSettings(next).catch(() => undefined);
          } else if (dbSeen !== CURRENT_APP_VERSION && lsSeen === CURRENT_APP_VERSION) {
            const next = { ...s, last_seen_version: CURRENT_APP_VERSION };
            setSettings(next);
            latestSettingsRef.current = next;
            void api.saveSettings(next).catch(() => undefined);
          }
        }
      })
      .catch(() => undefined);
    void api
      .getUiState()
      .then((st) => {
        if (st.enabled_providers?.length) setEnabledProviders(st.enabled_providers);
        if (st.library_sources?.length) setLibrarySources(st.library_sources as LibrarySourceId[]);
        if (st.library_sub_tab === 'playlists' || st.library_sub_tab === 'tracks') {
          setLibrarySubTab(st.library_sub_tab);
        }
        if (st.sheet_tab === 'library' || st.sheet_tab === 'search' || st.sheet_tab === 'wave') {
          setSheetTab(st.sheet_tab);
        }
        if (st.wave_selected_source) {
          setWaveSelectedSource(st.wave_selected_source as WaveSourceId);
        }
        setShuffle(Boolean(st.shuffle));
        setRepeat(Boolean(st.repeat));
        if (typeof st.show_home_lyrics === 'boolean') setShowHomeLyrics(st.show_home_lyrics);
        if (st.theme === 'light' || st.theme === 'dark') {
          setTheme(st.theme);
          if (st.theme === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
          else document.documentElement.removeAttribute('data-theme');
          try {
            localStorage.setItem('unison-theme', st.theme);
          } catch {
            // ignore
          }
          void window.pywebview?.api?.set_native_theme?.(st.theme);
        }
        const restoredView =
          parseSavedView(st.saved_view) ?? viewFromQueueSource(st.queue_source ?? null);
        if (restoredView) {
          setView(restoredView);
        }
        if (Array.isArray(st.queue) && st.queue.length > 0) {
          const validIdx =
            st.current_index >= 0 && st.current_index < st.queue.length ? st.current_index : 0;
          setQueue(st.queue);
          setCurrentIndex(validIdx);
          setQueueSource(st.queue_source ?? { kind: 'queue', title: tr('Очередь', 'Queue') });
          setQueueEpoch((e) => e + 1);
          const restoredTrack = st.queue[validIdx];
          if (restoredTrack) {
            setDurationMs(restoredTrack.duration_ms || 0);
            const savedPos = Math.max(0, Number(st.current_time_ms) || 0);
            setCurrentTimeMs(savedPos);
            restoredPendingSeekRef.current = savedPos > 0 ? savedPos : null;
            // Warm up restored track URL in background so first Play is instant
            void prefetchStream(restoredTrack, latestSettingsRef.current.audio_quality);
          }
        }
      })
      .catch(() => undefined)
      .finally(() => {
        stateHydratedRef.current = true;
      });
  }, [refreshProviders, refreshLibrary]);

  useEffect(() => {
    latestSettingsRef.current = settings;
    engineRef.current?.setEq(
      settings.eq_enabled,
      settings.eq_gains,
      settings.preamp_db,
      settings.balance,
    );
    engineRef.current?.setNormalize(Boolean(settings.normalize_volume));
    if (engineRef.current) engineRef.current.setVolume(settings.volume);
    else if (audioRef.current) audioRef.current.volume = settings.volume;
  }, [settings]);

  const [windowVisible, setWindowVisible] = useState<boolean>(() => isWindowVisible());
  const windowVisibleRef = useRef<boolean>(windowVisible);
  windowVisibleRef.current = windowVisible;

  useEffect(() => {
    return onWindowVisibleChange((vis) => {
      windowVisibleRef.current = vis;
      setWindowVisible(vis);
      if (vis && engineRef.current?.hasLoaded()) {
        setCurrentTimeMs(engineRef.current.getCurrentTimeMs());
      }
    });
  }, []);

  // Sync background quality attribute to <html> for zero-cost CSS backdrop-blur overrides
  useEffect(() => {
    const q = settings.bh_quality ?? 'max';
    document.documentElement.setAttribute('data-bh-quality', q);
  }, [settings.bh_quality]);

  // Disconnect AudioEngine AnalyserNode completely when hidden or no visualizer needs FFT
  useEffect(() => {
    const q = settings.bh_quality ?? 'max';
    const bhNeedsFft = (settings.bh_audio_reactive ?? true) && q !== 'static';
    const eqNeedsFft = rightTab === 'eq';
    engineRef.current?.setAnalyserActive(windowVisible && (bhNeedsFft || eqNeedsFft));
  }, [windowVisible, settings.bh_audio_reactive, settings.bh_quality, rightTab]);

  // Sync chosen dark/light Eclipse app icon to Rust window + tray
  useEffect(() => {
    if (!stateHydratedRef.current) return;
    void window.pywebview?.api?.set_app_icon?.(settings.app_icon_variant === 'light' ? 'light' : 'dark');
  }, [settings.app_icon_variant]);

  // Sync active language to Rust shell (tray menu, window title, auth windows, Discord RPC)
  useEffect(() => {
    if (!stateHydratedRef.current) return;
    void window.pywebview?.api?.set_language?.(settings.language === 'en' ? 'en' : 'ru');
  }, [settings.language]);

  // WhatsNew is checked once after SQLite settings load (see initial mount effect above)

  // Sync window/tray preferences to Rust shell
  useEffect(() => {
    void window.pywebview?.api?.set_window_prefs?.(
      settings.close_to_tray ?? true,
      settings.window_remember_bounds ?? true,
      Boolean(settings.window_start_maximized),
    );
  }, [settings.close_to_tray, settings.window_remember_bounds, settings.window_start_maximized]);

  // Sync global Windows hotkeys to Rust RegisterHotKey
  useEffect(() => {
    const bindings = settings.global_hotkeys || {
      play_pause: 'Ctrl+Alt+Space',
      next: 'Ctrl+Alt+ArrowRight',
      prev: 'Ctrl+Alt+ArrowLeft',
      like: 'Ctrl+Alt+L',
    };
    void window.pywebview?.api?.set_global_hotkeys?.(
      settings.global_hotkeys_enabled ?? true,
      bindings,
    );
  }, [settings.global_hotkeys_enabled, settings.global_hotkeys]);

  // Sync Windows SMTC & Discord Rich Presence metadata
  useEffect(() => {
    const apiRef = window.pywebview?.api?.update_media_metadata;
    if (!apiRef) return;
    void apiRef({
      title: currentTrack?.title || '',
      artist: currentTrack?.artists.join(', ') || '',
      album: currentTrack?.album || '',
      artworkUrl: currentTrack?.artwork_url || null,
      externalUrl: currentTrack?.external_url || null,
      provider: currentTrack?.provider || '',
      isPlaying,
      positionMs: Math.max(0, Math.floor(currentTimeMs)),
      durationMs: Math.max(0, Math.floor(durationMs || currentTrack?.duration_ms || 0)),
      hasTrack: Boolean(currentTrack),
      discordEnabled: settings.discord_rpc_enabled ?? true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentTrack?.provider,
    currentTrack?.track_id,
    currentTrack?.title,
    currentTrack?.artwork_url,
    isPlaying,
    Math.floor(currentTimeMs / 10000),
    durationMs,
    settings.discord_rpc_enabled,
  ]);

  const setSleepTimer = useCallback(
    (mode: number | 'track' | null) => {
      setSleepTimerMode(mode);
      engineRef.current?.setFadeMultiplier(1.0, 0.08);
      if (typeof mode === 'number' && mode > 0) {
        setSleepEndAt(Date.now() + mode * 60 * 1000);
        setSleepRemainingSec(mode * 60);
        notify(tr(`Таймер сна: ${mode} мин`, `Sleep timer: ${mode} min`));
      } else if (mode === 'track') {
        setSleepEndAt(null);
        setSleepRemainingSec(null);
        notify(tr('Таймер сна: после текущего трека', 'Sleep timer: end of current track'));
      } else {
        setSleepEndAt(null);
        setSleepRemainingSec(null);
        notify(tr('Таймер сна выключен', 'Sleep timer off'));
      }
    },
    [notify],
  );

  // Sleep timer countdown with gentle fade-out over the last 15 seconds
  useEffect(() => {
    if (typeof sleepTimerMode !== 'number' || !sleepEndAt) return;
    const id = window.setInterval(() => {
      const remMs = sleepEndAt - Date.now();
      if (remMs <= 0) {
        window.clearInterval(id);
        setSleepTimerMode(null);
        setSleepEndAt(null);
        setSleepRemainingSec(null);
        engineRef.current?.pause();
        setIsPlaying(false);
        engineRef.current?.setFadeMultiplier(1.0, 0.08);
        notify(tr('Таймер сна сработал — пауза', 'Sleep timer finished — paused'));
        return;
      }
      setSleepRemainingSec(Math.ceil(remMs / 1000));
      if (remMs < 15000) {
        engineRef.current?.setFadeMultiplier(Math.max(0.02, remMs / 15000), 0.12);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [sleepTimerMode, sleepEndAt, notify]);

  const saveSettingsTimer = useRef<number | null>(null);
  const updateSettings = useCallback((patch: Partial<SettingsPayload>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      latestSettingsRef.current = next;
      settingsDirtyRef.current = true;
      if (saveSettingsTimer.current) window.clearTimeout(saveSettingsTimer.current);
      saveSettingsTimer.current = window.setTimeout(() => {
        settingsDirtyRef.current = false;
        void api.saveSettings(next).catch(() => undefined);
      }, 250);
      return next;
    });
  }, []);

  // Build latest UI state snapshot for persistence (lightweight PATCH when only track index changed)
  useEffect(() => {
    const curMs = Math.floor(
      engineRef.current?.hasLoaded()
        ? engineRef.current.getCurrentTimeMs()
        : currentTimeMs,
    );
    const snap: UiStatePayload = {
      queue: queue.slice(0, 200),
      current_index: currentIndex,
      queue_source: queueSource,
      current_time_ms: curMs,
      shuffle,
      repeat,
      show_home_lyrics: showHomeLyrics,
      enabled_providers: enabledProviders,
      library_sources: librarySources,
      library_sub_tab: librarySubTab,
      sheet_tab: sheetTab,
      saved_view: serializeTrayView(view),
      wave_selected_source: waveSelectedSource,
      theme,
    };
    latestUiStateRef.current = snap;
    if (!stateHydratedRef.current) return;

    const metaKey = JSON.stringify([
      queueSource,
      shuffle,
      repeat,
      showHomeLyrics,
      enabledProviders,
      librarySources,
      librarySubTab,
      sheetTab,
      snap.saved_view,
      waveSelectedSource,
      theme,
    ]);
    const queueChanged = lastSavedQueueRef.current !== queue;
    const metaChanged = lastFullSnapRef.current !== metaKey;

    if (!queueChanged && !metaChanged) {
      // Only currentIndex changed inside the same queue -> 40-byte PATCH instead of 200-track PUT
      void api.saveUiPosition(currentIndex, curMs).catch(() => undefined);
      return;
    }

    lastSavedQueueRef.current = queue;
    lastFullSnapRef.current = metaKey;
    if (saveUiStateTimerRef.current) window.clearTimeout(saveUiStateTimerRef.current);
    saveUiStateTimerRef.current = window.setTimeout(() => {
      void api.saveUiState(snap).catch(() => undefined);
    }, 900);
  }, [
    queue,
    currentIndex,
    queueSource,
    shuffle,
    repeat,
    showHomeLyrics,
    enabledProviders,
    librarySources,
    librarySubTab,
    sheetTab,
    view,
    waveSelectedSource,
    theme,
  ]);

  // Periodically persist playback position with a tiny PATCH (no 200-track JSON churn)
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      const snap = latestUiStateRef.current;
      if (!stateHydratedRef.current || !snap || !engineRef.current?.hasLoaded()) return;
      const pos = Math.floor(engineRef.current.getCurrentTimeMs());
      latestUiStateRef.current = { ...snap, current_time_ms: pos };
      void api.saveUiPosition(snap.current_index, pos).catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  // Silently prefetch the next track in queue so track transitions & Next start instantly
  useEffect(() => {
    if (!isPlaying || currentIndex < 0) return;
    const nextTrack = queue[currentIndex + 1];
    if (!nextTrack) return;
    const timer = window.setTimeout(() => {
      void prefetchStream(nextTrack, latestSettingsRef.current.audio_quality);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isPlaying, currentIndex, queue, settings.audio_quality]);

  // Flush pending settings and playback state reliably on window close / unload
  useEffect(() => {
    const flushAll = () => {
      if (settingsDirtyRef.current) {
        try {
          void fetch('/api/settings', {
            method: 'PUT',
            keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(latestSettingsRef.current),
          });
          settingsDirtyRef.current = false;
        } catch {
          // ignore
        }
      }
      if (stateHydratedRef.current && latestUiStateRef.current) {
        const snap: UiStatePayload = {
          ...latestUiStateRef.current,
          current_time_ms: Math.floor(
            engineRef.current?.hasLoaded()
              ? engineRef.current.getCurrentTimeMs()
              : latestUiStateRef.current.current_time_ms,
          ),
        };
        try {
          void fetch('/api/state', {
            method: 'PUT',
            keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(snap),
          });
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('beforeunload', flushAll);
    window.addEventListener('pagehide', flushAll);
    return () => {
      window.removeEventListener('beforeunload', flushAll);
      window.removeEventListener('pagehide', flushAll);
    };
  }, []);

  const requestLyricsFlags = useCallback((tracks: Track[]) => {
    let added = false;
    for (const t of tracks) {
      const uid = trackUid(t);
      if (lyricsCheckedRef.current.has(uid)) continue;
      if (typeof t.has_lyrics === 'boolean') {
        lyricsCheckedRef.current.add(uid);
        setLyricsFlags((prev) =>
          prev[uid]?.has_lyrics === t.has_lyrics && prev[uid]?.has_sync_lyrics === Boolean(t.has_sync_lyrics)
            ? prev
            : {
                ...prev,
                [uid]: { has_lyrics: Boolean(t.has_lyrics), has_sync_lyrics: Boolean(t.has_sync_lyrics) },
              },
        );
        continue;
      }
      lyricsCheckedRef.current.add(uid);
      lyricsPendingBatchRef.current.set(uid, { provider: t.provider, track_id: t.track_id });
      added = true;
    }
    if (!added) return;
    if (lyricsBatchTimerRef.current) window.clearTimeout(lyricsBatchTimerRef.current);
    lyricsBatchTimerRef.current = window.setTimeout(() => {
      const items = Array.from(lyricsPendingBatchRef.current.values());
      lyricsPendingBatchRef.current.clear();
      if (!items.length) return;
      for (let i = 0; i < items.length; i += 60) {
        const slice = items.slice(i, i + 60);
        void api
          .checkLyricsBatch(slice)
          .then((map) => {
            if (!map || !Object.keys(map).length) return;
            setLyricsFlags((prev) => ({ ...prev, ...map }));
          })
          .catch(() => undefined);
      }
    }, 120);
  }, []);

  useEffect(() => {
    lyricsReqIdRef.current += 1;
    const reqId = lyricsReqIdRef.current;
    setSwitchingLyricsSource(false);
    if (!currentTrack) {
      setLyrics(null);
      return;
    }
    setLoadingLyrics(true);
    api
      .getLyrics(currentTrack)
      .then((res) => {
        if (lyricsReqIdRef.current === reqId) {
          setLyrics(res);
          const uid = trackUid(currentTrack);
          lyricsCheckedRef.current.add(uid);
          setLyricsFlags((prev) => ({
            ...prev,
            [uid]: { has_lyrics: Boolean(res.found), has_sync_lyrics: Boolean(res.synced) },
          }));
        }
      })
      .catch(() => {
        if (lyricsReqIdRef.current === reqId) setLyrics({ found: false, synced: false, lines: [] });
      })
      .finally(() => {
        if (lyricsReqIdRef.current === reqId) setLoadingLyrics(false);
      });
  }, [currentTrack?.provider, currentTrack?.track_id]);

  const handleSelectLyricsSource = useCallback(
    (sourceId: string) => {
      if (!currentTrack) return;
      lyricsReqIdRef.current += 1;
      const reqId = lyricsReqIdRef.current;
      setSwitchingLyricsSource(true);
      api
        .getLyrics(currentTrack, sourceId)
        .then((res) => {
          if (lyricsReqIdRef.current === reqId) {
            setLyrics(res);
            if (res.found) {
              const uid = trackUid(currentTrack);
              lyricsCheckedRef.current.add(uid);
              setLyricsFlags((prev) => ({
                ...prev,
                [uid]: { has_lyrics: true, has_sync_lyrics: Boolean(res.synced) },
              }));
            }
          }
        })
        .catch(() => {
          // Keep current lyrics intact if switching failed
        })
        .finally(() => {
          if (lyricsReqIdRef.current === reqId) setSwitchingLyricsSource(false);
        });
    },
    [currentTrack],
  );

  const syncTrayViewToSource = useCallback((src: QueueSource | null | undefined) => {
    const target = viewFromQueueSource(src);
    if (!target) return;
    setView((cur) => {
      // Never pull user out of Accounts / Import / Settings overlay
      if (cur.kind === 'accounts' || cur.kind === 'import' || cur.kind === 'settings') {
        return cur;
      }
      return sameTrayView(cur, target) ? cur : target;
    });
  }, []);

  const needsBlacklistCheck = useCallback((t: Track): boolean => {
    if (t.extra?.replaced_reason || t.extra?.original_censored) return false;
    const alreadySc = t.provider === 'soundcloud' && !t.extra?.is_censored;
    if (alreadySc) return false;
    const ruStream = t.provider === 'yandex' || t.provider === 'vk';
    return ruStream || !t.explicit;
  }, []);

  const swapAudioPreservePosition = useCallback((nextTrack: Track) => {
    const eng = engineRef.current;
    if (!eng) return;
    const resumeMs = eng.getCurrentTimeMs();
    const wasPlaying = !eng.isPaused();
    const nextUrl = buildStreamUrl(nextTrack, latestSettingsRef.current.audio_quality);
    void eng.load(nextUrl, wasPlaying, resumeMs > 500 ? resumeMs : 0).catch(() => undefined);
  }, []);

  const playTrack = useCallback(
    async (track: Track, list?: Track[], source?: QueueSource) => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.ensureGraph();

      const nextQueue = list && list.length ? [...list] : queue.length ? [...queue] : [track];
      const uid = trackUid(track);
      const foundIdx = nextQueue.findIndex((t) => trackUid(t) === uid);

      if (currentTrack && trackUid(currentTrack) === uid) {
        if (eng.isPaused()) await eng.play().catch(() => undefined);
        else eng.pause();
        return;
      }

      const mySeq = ++playSeqRef.current;
      let effectiveTrack = track;

      // When BLACK LIST is ON, resolve the uncensored version BEFORE starting playback
      // so the censored audio never plays first and then cuts mid-song.
      const shouldResolveFirst =
        Boolean(latestSettingsRef.current.auto_replace_censored) && needsBlacklistCheck(track);

      if (shouldResolveFirst) {
        const cached = blacklistCacheRef.current.get(uid);
        if (cached) {
          effectiveTrack = cached;
        } else {
          // Show placeholder selection immediately, pause old audio & buffer cleanly
          const targetIdx = foundIdx >= 0 ? foundIdx : nextQueue.length;
          if (list) {
            const sameQueue =
              list === queue ||
              (list.length === queue.length &&
                list.length > 0 &&
                trackUid(list[0]) === trackUid(queue[0]) &&
                trackUid(list[list.length - 1]) === trackUid(queue[queue.length - 1]));
            setQueue(nextQueue);
            setCurrentIndex(foundIdx >= 0 ? foundIdx : 0);
            if (!sameQueue) {
              if (source?.kind !== 'wave') {
                setActiveWaveSource(null);
                waveBatchIdRef.current = null;
              }
              setQueueEpoch((e) => e + 1);
              const nextSource: QueueSource = source ?? { kind: 'queue', title: tr('Очередь', 'Queue') };
              setQueueSource(nextSource);
              syncTrayViewToSource(nextSource);
            } else if (source) {
              setQueueSource(source);
              syncTrayViewToSource(source);
            }
          } else if (foundIdx >= 0) {
            setCurrentIndex(foundIdx);
          } else {
            nextQueue.push(track);
            setQueue(nextQueue);
            setCurrentIndex(targetIdx);
          }
          eng.pause();
          setCurrentTimeMs(0);
          setDurationMs(track.duration_ms || 0);
          restoredPendingSeekRef.current = null;
          setIsBuffering(true);
          setBlacklistBusy(true);
          try {
            const res = await api.findUncensoredTrack(
              track,
              latestSettingsRef.current.prefer_explicit,
              true,
            );
            blacklistCheckedRef.current.add(uid);
            if (mySeq !== playSeqRef.current) return;
            if (res.found && res.track) {
              blacklistCacheRef.current.set(uid, res.track);
              effectiveTrack = res.track;
              notify(`BLACK LIST: ${res.reason || tr('Версия без цензуры', 'Uncensored version')}`);
            }
          } catch {
            blacklistCheckedRef.current.add(uid);
            if (mySeq !== playSeqRef.current) return;
          } finally {
            if (mySeq === playSeqRef.current) setBlacklistBusy(false);
          }
          // Swap the original slot in queue with the resolved uncensored track (keeping original_censored)
          if (effectiveTrack !== track) {
            setQueue((prev) =>
              prev.map((item) => (trackUid(item) === uid ? effectiveTrack : item)),
            );
          }
        }
      } else {
        if (list) {
          const sameQueue =
            list === queue ||
            (list.length === queue.length &&
              list.length > 0 &&
              trackUid(list[0]) === trackUid(queue[0]) &&
              trackUid(list[list.length - 1]) === trackUid(queue[queue.length - 1]));
          setQueue(nextQueue);
          setCurrentIndex(foundIdx >= 0 ? foundIdx : 0);
          if (!sameQueue) {
            if (source?.kind !== 'wave') {
              setActiveWaveSource(null);
              waveBatchIdRef.current = null;
            }
            setQueueEpoch((e) => e + 1);
            const nextSource: QueueSource = source ?? { kind: 'queue', title: tr('Очередь', 'Queue') };
            setQueueSource(nextSource);
            syncTrayViewToSource(nextSource);
          } else if (source) {
            setQueueSource(source);
            syncTrayViewToSource(source);
          }
        } else if (foundIdx >= 0) {
          setCurrentIndex(foundIdx);
        } else {
          setQueue([...nextQueue, track]);
          setCurrentIndex(nextQueue.length);
          if (queue.length === 0) {
            setQueueEpoch((e) => e + 1);
            const nextSource: QueueSource = source ?? { kind: 'queue', title: tr('Очередь', 'Queue') };
            setQueueSource(nextSource);
            syncTrayViewToSource(nextSource);
          }
        }
      }

      // If cached uncensored hit was used synchronously, update the queue slot right away
      if (effectiveTrack !== track) {
        const mappedQueue = nextQueue.map((item) => (trackUid(item) === uid ? effectiveTrack : item));
        if (!shouldResolveFirst || blacklistCacheRef.current.has(uid)) {
          if (list) {
            setQueue(mappedQueue);
            setCurrentIndex(foundIdx >= 0 ? foundIdx : 0);
            const sameQueue =
              list === queue ||
              (list.length === queue.length &&
                list.length > 0 &&
                trackUid(list[0]) === trackUid(queue[0]) &&
                trackUid(list[list.length - 1]) === trackUid(queue[queue.length - 1]));
            if (!sameQueue) {
              if (source?.kind !== 'wave') {
                setActiveWaveSource(null);
                waveBatchIdRef.current = null;
              }
              setQueueEpoch((e) => e + 1);
              const nextSource: QueueSource = source ?? { kind: 'queue', title: tr('Очередь', 'Queue') };
              setQueueSource(nextSource);
              syncTrayViewToSource(nextSource);
            } else if (source) {
              setQueueSource(source);
              syncTrayViewToSource(source);
            }
          } else if (foundIdx >= 0) {
            setQueue(mappedQueue);
            setCurrentIndex(foundIdx);
          }
        }
      }

      const effUid = trackUid(effectiveTrack);
      setCurrentTimeMs(0);
      setDurationMs(effectiveTrack.duration_ms || track.duration_ms || 0);
      restoredPendingSeekRef.current = null;
      setIsBuffering(true);
      try {
        await eng.load(buildStreamUrl(effectiveTrack, latestSettingsRef.current.audio_quality), true, 0);
        void api.recordHistory(effectiveTrack).then(() => {
          setHistoryTracks((prev) =>
            [effectiveTrack, ...prev.filter((t) => trackUid(t) !== effUid)].slice(0, 50),
          );
        });
      } catch {
        setIsBuffering(false);
        notify(tr('Не удалось начать воспроизведение трека', 'Could not start playback'), 'error');
      }
    },
    [currentTrack, queue, notify, syncTrayViewToSource, needsBlacklistCheck],
  );

  const handlePlayPause = useCallback(() => {
    const eng = engineRef.current;
    if (!eng || !currentTrack) return;
    eng.ensureGraph();
    if (!eng.hasLoaded()) {
      const seekMs = restoredPendingSeekRef.current ?? 0;
      restoredPendingSeekRef.current = null;
      setIsBuffering(true);
      void eng
        .load(buildStreamUrl(currentTrack, settings.audio_quality), true, seekMs)
        .catch(() => setIsBuffering(false));
      return;
    }
    if (eng.isPaused()) void eng.play().catch(() => undefined);
    else eng.pause();
  }, [currentTrack, settings.audio_quality]);

  const launchWave = useCallback(
    async (src: WaveSourceId) => {
      if (activeWaveSource === src && currentTrack) {
        handlePlayPause();
        return;
      }
      if ((src === 'spotify' || src === 'vk') && !connectedProviders.includes(src)) {
        notify(tr(`Подключите ${getProviderLabel(src)} во вкладке «Аккаунты»`, `Connect ${getProviderLabel(src)} in Accounts`), 'error');
        setView({ kind: 'accounts' });
        setResultsOpen(false);
        return;
      }
      setLoadingWave(true);
      try {
        const res = await api.getRecommendations(src, 18);
        if (!res.tracks.length) {
          notify(tr(`Поток «${res.label}» пока не вернул треков`, `Stream “${res.label}” returned no tracks`), 'error');
          return;
        }
        waveBatchIdRef.current = res.batch_id ?? null;
        setActiveWaveSource(src);
        await playTrack(res.tracks[0], res.tracks, {
          kind: 'wave',
          title: res.label,
        });
        if (res.tracks[0].provider === 'yandex' && res.batch_id) {
          void api
            .sendWaveFeedback('yandex', res.tracks[0].track_id, 'started', res.batch_id)
            .catch(() => undefined);
        }
        notify(tr(`Запущен поток: ${res.label}`, `Started stream: ${res.label}`));
      } catch (e) {
        notify(e instanceof Error ? e.message : tr('Не удалось запустить рекомендации', 'Could not start recommendations'), 'error');
      } finally {
        setLoadingWave(false);
      }
    },
    [activeWaveSource, currentTrack, connectedProviders, handlePlayPause, notify, playTrack, setResultsOpen],
  );

  // Auto-extend infinite recommendation wave when approaching the end of the queue
  useEffect(() => {
    if (!activeWaveSource || waveFetchingMoreRef.current) return;
    if (queue.length === 0 || currentIndex < queue.length - 3) return;
    waveFetchingMoreRef.current = true;
    const lastTrack = queue[queue.length - 1];
    const lastYandexId =
      activeWaveSource === 'yandex' || activeWaveSource === 'mix'
        ? [...queue].reverse().find((t) => t.provider === 'yandex')?.track_id
        : lastTrack?.track_id;

    api
      .getRecommendations(activeWaveSource, 14, lastYandexId)
      .then((res) => {
        if (res.batch_id) waveBatchIdRef.current = res.batch_id;
        if (!res.tracks.length) return;
        setQueue((prev) => {
          const seen = new Set(prev.map(trackUid));
          const extra = res.tracks.filter((t) => !seen.has(trackUid(t)));
          return extra.length ? [...prev, ...extra] : prev;
        });
      })
      .catch(() => undefined)
      .finally(() => {
        waveFetchingMoreRef.current = false;
      });
  }, [activeWaveSource, currentIndex, queue.length]);

  const handleNext = useCallback(() => {
    if (!queue.length) return;
    // Send skip/finish feedback to Yandex Rotor when in wave mode
    if (
      activeWaveSource &&
      currentTrack?.provider === 'yandex' &&
      waveBatchIdRef.current
    ) {
      const playedSec = engineRef.current ? engineRef.current.getCurrentTimeMs() / 1000 : 0;
      const durSec = (durationMs || currentTrack.duration_ms || 0) / 1000;
      const ev = durSec > 0 && playedSec >= durSec * 0.75 ? 'finished' : 'skip';
      void api
        .sendWaveFeedback('yandex', currentTrack.track_id, ev, waveBatchIdRef.current, playedSec)
        .catch(() => undefined);
    }

    let nextIdx = currentIndex + 1;
    if (shuffle && queue.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * queue.length);
      } while (nextIdx === currentIndex);
    } else if (nextIdx >= queue.length) {
      nextIdx = repeat ? 0 : -1;
    }
    if (nextIdx >= 0) void playTrack(queue[nextIdx], queue);
    else setIsPlaying(false);
  }, [queue, currentIndex, shuffle, repeat, playTrack, activeWaveSource, currentTrack, durationMs]);

  const handlePrev = useCallback(() => {
    const eng = engineRef.current;
    if (!queue.length) return;
    if (eng && eng.getCurrentTimeMs() > 3000) {
      eng.seekMs(0);
      setCurrentTimeMs(0);
      return;
    }
    const prevIdx = currentIndex > 0 ? currentIndex - 1 : queue.length - 1;
    void playTrack(queue[prevIdx], queue);
  }, [queue, currentIndex, playTrack]);

  const handleSeekMs = useCallback((ms: number) => {
    const eng = engineRef.current;
    if (!eng) return;
    if (!eng.hasLoaded()) {
      restoredPendingSeekRef.current = Math.max(0, ms);
      setCurrentTimeMs(Math.max(0, ms));
      return;
    }
    eng.seekMs(Math.max(0, ms));
    setCurrentTimeMs(ms);
  }, []);

  const toggleMini = useCallback(async () => {
    const next = !miniMode;
    setMiniMode(next);
    if (next) setIsMaximized(false);
    try {
      if (window.pywebview?.api?.toggle_mini) {
        await window.pywebview.api.toggle_mini(next);
      }
      if (!next && window.pywebview?.api?.is_maximized) {
        const mx = await window.pywebview.api.is_maximized();
        setIsMaximized(Boolean(mx));
      }
    } catch {
      // ignore
    }
  }, [miniMode]);

  const handleMinimizeWindow = useCallback(() => {
    void window.pywebview?.api?.minimize_window?.();
  }, []);

  // BLACK LIST: pre-resolve ONLY upcoming tracks (never interrupts the currently playing track
  // if toggled mid-song; new tracks are resolved before play inside playTrack).
  useEffect(() => {
    if (!settings.auto_replace_censored) {
      setBlacklistBusy(false);
      return;
    }
    if (queue.length === 0 || currentIndex < 0) return;

    const slice = queue.slice(currentIndex + 1, Math.min(queue.length, currentIndex + 4));
    const targets = slice.filter((t) => {
      const uid = trackUid(t);
      if (!needsBlacklistCheck(t)) return false;
      if (blacklistCacheRef.current.has(uid)) return true;
      if (blacklistCheckedRef.current.has(uid)) return false;
      if (blacklistInflightRef.current.has(uid)) return false;
      return true;
    });
    if (targets.length === 0) return;

    let cancelled = false;
    const swapUpcoming = (origUid: string, replacement: Track) => {
      setQueue((prev) =>
        prev.map((item) => (trackUid(item) === origUid ? replacement : item)),
      );
      void prefetchStream(replacement, latestSettingsRef.current.audio_quality);
    };

    const run = async () => {
      setBlacklistBusy(true);
      try {
        for (const t of targets) {
          if (cancelled || !latestSettingsRef.current.auto_replace_censored) break;
          const uid = trackUid(t);
          const cached = blacklistCacheRef.current.get(uid);
          if (cached) {
            swapUpcoming(uid, cached);
            continue;
          }
          blacklistInflightRef.current.add(uid);
          try {
            const res = await api.findUncensoredTrack(t, latestSettingsRef.current.prefer_explicit, true);
            blacklistCheckedRef.current.add(uid);
            if (res.found && res.track && !cancelled && latestSettingsRef.current.auto_replace_censored) {
              blacklistCacheRef.current.set(uid, res.track);
              swapUpcoming(uid, res.track);
            }
          } catch {
            blacklistCheckedRef.current.add(uid);
          } finally {
            blacklistInflightRef.current.delete(uid);
          }
        }
      } finally {
        if (!cancelled) setBlacklistBusy(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [settings.auto_replace_censored, currentIndex, queue, needsBlacklistCheck]);

  const handleToggleBlacklist = useCallback(() => {
    const next = !latestSettingsRef.current.auto_replace_censored;
    updateSettings({ auto_replace_censored: next });
  }, [updateSettings]);

  // Shield button on PlayerBar:
  // - Intact shield: find uncensored version, remember original, swap & break shield.
  // - Broken shield: repair shield & restore the remembered original version.
  const handleToggleCurrentShield = useCallback(async () => {
    if (!currentTrack || shieldBusy) return;
    const origSnapshot = currentTrack.extra?.original_censored as Track | undefined;
    const curUid = trackUid(currentTrack);

    if (origSnapshot && origSnapshot.provider && origSnapshot.track_id) {
      const origTrack: Track = {
        ...origSnapshot,
        extra: { ...(origSnapshot.extra || {}) },
      };
      const origUid = trackUid(origTrack);
      blacklistCacheRef.current.set(origUid, currentTrack);
      blacklistCheckedRef.current.add(origUid);
      setQueue((prev) =>
        prev.map((item) => (trackUid(item) === curUid ? origTrack : item)),
      );
      swapAudioPreservePosition(origTrack);
      notify(tr(`Возвращён оригинал (${origTrack.provider})`, `Restored original (${origTrack.provider})`));
      return;
    }

    const cachedRepl = blacklistCacheRef.current.get(curUid);
    if (cachedRepl) {
      setQueue((prev) =>
        prev.map((item) => (trackUid(item) === curUid ? cachedRepl : item)),
      );
      swapAudioPreservePosition(cachedRepl);
      notify(String(cachedRepl.extra?.replaced_reason || tr('Включена версия без цензуры', 'Playing uncensored version')));
      return;
    }

    setShieldBusy(true);
    try {
      const res = await api.findUncensoredTrack(
        currentTrack,
        latestSettingsRef.current.prefer_explicit,
        true,
      );
      blacklistCheckedRef.current.add(curUid);
      if (!res.found || !res.track) {
        notify(res.reason || tr('Версия без цензуры не найдена', 'No uncensored version found'), 'error');
        return;
      }
      blacklistCacheRef.current.set(curUid, res.track);
      setQueue((prev) =>
        prev.map((item) => (trackUid(item) === curUid ? res.track! : item)),
      );
      swapAudioPreservePosition(res.track);
      notify(res.reason || tr('Включена версия без цензуры', 'Playing uncensored version'));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка поиска версии без цензуры', 'Failed to search uncensored version'), 'error');
    } finally {
      setShieldBusy(false);
    }
  }, [currentTrack, shieldBusy, swapAudioPreservePosition, notify]);

  const handleToggleMaximize = useCallback(async () => {
    try {
      if (window.pywebview?.api?.toggle_maximize) {
        const next = await window.pywebview.api.toggle_maximize();
        setIsMaximized(Boolean(next));
      }
    } catch {
      // ignore
    }
  }, []);

  const checkForAppUpdate = useCallback(
    async (force = false) => {
      if (force) setCheckingUpdate(true);
      try {
        const info = await api.checkUpdate(force);
        setUpdateInfo(info);
        if (info.has_update) {
          let dismissed = '';
          try {
            dismissed = localStorage.getItem('unison-dismissed-update') || '';
          } catch {
            // ignore
          }
          if (force || dismissed !== info.latest_version) {
            setUpdateBannerVisible(true);
          }
          // Auto-download & install when auto_update is enabled and a new installer is available
          if (
            !force &&
            (latestSettingsRef.current.auto_update ?? true) &&
            info.download_url &&
            window.pywebview?.api?.download_and_install_update &&
            autoUpdateStartedRef.current !== info.latest_version
          ) {
            autoUpdateStartedRef.current = info.latest_version;
            notify(tr(`Автообновление: загружаем Unison v${info.latest_version}…`, `Auto-update: downloading Unison v${info.latest_version}…`));
            setUpdateBannerVisible(true);
            setInstallingUpdate(true);
            setUpdateProgress({ phase: 'downloading', percent: 0 });
            void window.pywebview.api
              .download_and_install_update(info.download_url, info.latest_version, info.sha256)
              .then((res) => {
                if (!res.ok) {
                  setInstallingUpdate(false);
                  setUpdateProgress({ phase: 'error', error: res.error || tr('Не удалось начать обновление', 'Could not start update') });
                }
              })
              .catch(() => {
                setInstallingUpdate(false);
                setUpdateProgress({ phase: 'error', error: tr('Ошибка запуска автообновления', 'Auto-update launch failed') });
              });
          }
        } else if (force) {
          notify(
            info.error
              ? tr('Не удалось проверить обновления на GitHub', 'Could not check updates on GitHub')
              : tr(`Установлена последняя версия (v${info.current_version})`, `You are up to date (v${info.current_version})`),
            info.error ? 'error' : 'ok',
          );
        }
      } catch {
        if (force) notify(tr('Не удалось проверить обновления', 'Could not check for updates'), 'error');
      } finally {
        if (force) setCheckingUpdate(false);
      }
    },
    [notify],
  );

  const startAppUpdate = useCallback(() => {
    if (!updateInfo?.download_url) {
      if (updateInfo?.release_url) {
        if (window.pywebview?.api?.open_external) {
          void window.pywebview.api.open_external(updateInfo.release_url);
        } else {
          window.open(updateInfo.release_url, '_blank', 'noopener,noreferrer');
        }
      }
      return;
    }
    const runner = window.pywebview?.api?.download_and_install_update;
    if (!runner) {
      window.open(updateInfo.download_url, '_blank', 'noopener,noreferrer');
      return;
    }
    setUpdateBannerVisible(true);
    setInstallingUpdate(true);
    setUpdateProgress({ phase: 'downloading', percent: 0 });
    void runner(updateInfo.download_url, updateInfo.latest_version, updateInfo.sha256)
      .then((res) => {
        if (!res.ok) {
          setInstallingUpdate(false);
          setUpdateProgress({ phase: 'error', error: res.error || tr('Не удалось начать обновление', 'Could not start update') });
        }
      })
      .catch(() => {
        setInstallingUpdate(false);
        setUpdateProgress({ phase: 'error', error: tr('Ошибка вызова установщика', 'Failed to launch installer') });
      });
  }, [updateInfo]);

  useEffect(() => {
    const onProgress = (e: Event) => {
      const detail = (e as CustomEvent<UpdateProgressEvent>).detail;
      if (!detail) return;
      setUpdateProgress(detail);
      if (detail.phase === 'error') {
        setInstallingUpdate(false);
      }
    };
    window.addEventListener('unison-update-progress', onProgress);
    const t = window.setTimeout(() => {
      void checkForAppUpdate(false);
    }, 4500);
    const interval = window.setInterval(() => {
      void checkForAppUpdate(false);
    }, 30 * 60 * 1000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(interval);
      window.removeEventListener('unison-update-progress', onProgress);
    };
  }, [checkForAppUpdate]);

  const applyThemeDom = useCallback((next: 'light' | 'dark') => {
    if (next === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    try {
      localStorage.setItem('unison-theme', next);
    } catch {
      // ignore
    }
    void window.pywebview?.api?.set_native_theme?.(next);
  }, []);

  const toggleThemeWithWave = useCallback(
    (e: ReactMouseEvent<HTMLButtonElement>) => {
      const next: 'light' | 'dark' = theme === 'dark' ? 'light' : 'dark';
      const rect = e.currentTarget.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxX = Math.max(cx, window.innerWidth - cx);
      const maxY = Math.max(cy, window.innerHeight - cy);
      const endRadius = Math.hypot(maxX, maxY);

      const reduceMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => {
          ready: Promise<void>;
          finished: Promise<void>;
        };
      };

      const spawnRing = () => {
        const ring = document.createElement('div');
        const diameter = endRadius * 2;
        ring.className = 'theme-wave-ring';
        ring.style.left = `${cx}px`;
        ring.style.top = `${cy}px`;
        ring.style.width = `${diameter}px`;
        ring.style.height = `${diameter}px`;
        document.body.appendChild(ring);
        window.setTimeout(() => ring.remove(), 760);
      };

      if (!doc.startViewTransition || reduceMotion) {
        applyThemeDom(next);
        setTheme(next);
        return;
      }

      const transition = doc.startViewTransition(() => {
        applyThemeDom(next);
        flushSync(() => {
          setTheme(next);
        });
      });

      transition.ready
        .then(() => {
          spawnRing();
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${cx}px ${cy}px)`,
                `circle(${endRadius}px at ${cx}px ${cy}px)`,
              ],
            },
            {
              duration: 700,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              pseudoElement: '::view-transition-new(root)',
            },
          );
        })
        .catch(() => undefined);
    },
    [theme, applyThemeDom],
  );

  const handleCloseWindow = useCallback(() => {
    const tasks: Promise<unknown>[] = [];
    if (saveSettingsTimer.current) {
      window.clearTimeout(saveSettingsTimer.current);
      saveSettingsTimer.current = null;
    }
    if (saveUiStateTimerRef.current) {
      window.clearTimeout(saveUiStateTimerRef.current);
      saveUiStateTimerRef.current = null;
    }
    if (settingsDirtyRef.current) {
      settingsDirtyRef.current = false;
      tasks.push(api.saveSettings(latestSettingsRef.current).catch(() => undefined));
    }
    if (stateHydratedRef.current && latestUiStateRef.current) {
      const snap: UiStatePayload = {
        ...latestUiStateRef.current,
        current_time_ms: Math.floor(
          engineRef.current?.hasLoaded()
            ? engineRef.current.getCurrentTimeMs()
            : latestUiStateRef.current.current_time_ms,
        ),
      };
      tasks.push(api.saveUiState(snap).catch(() => undefined));
    }
    const closeNow = () => {
      void window.pywebview?.api?.close_window?.();
    };
    if (tasks.length === 0) {
      closeNow();
      return;
    }
    void Promise.race([
      Promise.allSettled(tasks),
      new Promise((resolve) => window.setTimeout(resolve, 350)),
    ]).finally(closeNow);
  }, []);

  const isInteractiveTarget = (target: EventTarget | null) =>
    target instanceof Element &&
    Boolean(target.closest('button, input, a, select, textarea, [data-no-drag]'));

  const handleHeaderMouseDown = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      if (e.button !== 0 || isInteractiveTarget(e.target)) return;
      if (e.detail === 2) {
        e.preventDefault();
        void handleToggleMaximize();
        return;
      }
      if (!window.pywebview?.api?.start_drag) return;
      e.preventDefault();
      void window.pywebview.api.start_drag();
    },
    [handleToggleMaximize],
  );

  useEffect(() => {
    const syncBridge = () => {
      const apiBridge = window.pywebview?.api;
      const available = Boolean(window.__UNISON_RUNTIME__ !== 'android' && apiBridge?.close_window);
      setHasWindowControls(available);
      if (apiBridge?.is_maximized) {
        void apiBridge
          .is_maximized()
          .then((mx) => setIsMaximized(Boolean(mx)))
          .catch(() => {});
      }
    };
    syncBridge();
    window.addEventListener('pywebviewready', syncBridge);
    let timer: number | null = null;
    const onResize = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (window.pywebview?.api?.is_maximized) {
          void window.pywebview.api
            .is_maximized()
            .then((mx) => setIsMaximized(Boolean(mx)))
            .catch(() => {});
        }
      }, 120);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pywebviewready', syncBridge);
      window.removeEventListener('resize', onResize);
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  // Signal native desktop shell once fonts, persisted state, and first WebGL frames are settled
  useEffect(() => {
    let cancelled = false;
    let readySent = false;
    let timer = 0;
    let raf1 = 0;
    let raf2 = 0;
    let raf3 = 0;
    let readyToNotify = false;

    const sendReady = () => {
      if (cancelled || readySent || !readyToNotify) return;
      const fn = window.pywebview?.api?.app_ready;
      if (!fn) return;
      readySent = true;
      void fn().catch(() => undefined);
    };

    const waitFonts = Promise.race([
      document.fonts?.ready?.catch(() => undefined) ?? Promise.resolve(),
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, 500);
      }),
    ]);

    const waitState = new Promise<void>((resolve) => {
      const started = performance.now();
      const poll = () => {
        if (cancelled || stateHydratedRef.current || performance.now() - started > 800) {
          resolve();
          return;
        }
        window.setTimeout(poll, 25);
      };
      poll();
    });

    void Promise.all([waitFonts, waitState]).then(() => {
      if (cancelled) return;
      raf1 = requestAnimationFrame(() => {
        if (cancelled) return;
        raf2 = requestAnimationFrame(() => {
          if (cancelled) return;
          raf3 = requestAnimationFrame(() => {
            if (cancelled) return;
            timer = window.setTimeout(() => {
              readyToNotify = true;
              sendReady();
            }, 160);
          });
        });
      });
    });

    window.addEventListener('pywebviewready', sendReady);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (raf3) cancelAnimationFrame(raf3);
      window.removeEventListener('pywebviewready', sendReady);
    };
  }, []);

  // Keep root rem UI scale smoothly synced to window size * user scale multiplier
  const uiScaleMul = settings.ui_scale_mul ?? 1;
  useEffect(() => {
    let rafId = 0;
    let resizeEndTimer: number | null = null;
    applyUiScale(miniMode, true, uiScaleMul);
    const onResize = () => {
      document.documentElement.classList.add('is-resizing');
      if (resizeEndTimer) window.clearTimeout(resizeEndTimer);
      resizeEndTimer = window.setTimeout(() => {
        document.documentElement.classList.remove('is-resizing');
        applyUiScale(miniMode, true, uiScaleMul);
      }, 140);
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        applyUiScale(miniMode, false, uiScaleMul);
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (rafId) cancelAnimationFrame(rafId);
      if (resizeEndTimer) window.clearTimeout(resizeEndTimer);
      document.documentElement.classList.remove('is-resizing');
    };
  }, [miniMode, uiScaleMul]);

  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentTrack) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artists.join(', '),
        album: currentTrack.album || 'Unison',
        artwork: currentTrack.artwork_url
          ? [{ src: currentTrack.artwork_url, sizes: '400x400', type: 'image/jpeg' }]
          : [],
      });
      navigator.mediaSession.setActionHandler('play', handlePlayPause);
      navigator.mediaSession.setActionHandler('pause', handlePlayPause);
      navigator.mediaSession.setActionHandler('previoustrack', handlePrev);
      navigator.mediaSession.setActionHandler('nexttrack', handleNext);
    } catch {
      // ignore
    }
  }, [currentTrack, handlePlayPause, handlePrev, handleNext]);

  useEffect(() => {
    const matchCombo = (e: KeyboardEvent, combo: string) => {
      const parts = combo.split('+').filter(Boolean);
      const wantCtrl = parts.includes('Ctrl');
      const wantShift = parts.includes('Shift');
      const wantAlt = parts.includes('Alt');
      const key = parts[parts.length - 1] || '';
      if (e.ctrlKey !== wantCtrl || e.shiftKey !== wantShift || e.altKey !== wantAlt) return false;
      if (key === 'Space') return e.code === 'Space';
      return e.code === key || e.key.toUpperCase() === key.toUpperCase();
    };
    const hk = {
      command_palette: 'Ctrl+K',
      play_pause: 'Space',
      next: 'Ctrl+ArrowRight',
      prev: 'Ctrl+ArrowLeft',
      like: 'Ctrl+Shift+L',
      lyrics: 'Ctrl+L',
      blacklist: 'Ctrl+Shift+B',
      theme: 'Ctrl+Shift+T',
      volume_up: 'Ctrl+ArrowUp',
      volume_down: 'Ctrl+ArrowDown',
      mute: 'Ctrl+M',
      mini: 'Ctrl+Shift+M',
      ...(settings.hotkeys || {}),
    };
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (hk.command_palette && matchCombo(e, hk.command_palette)) {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (hk.mini && matchCombo(e, hk.mini)) {
        e.preventDefault();
        void toggleMini();
        return;
      }
      if (inInput) return;
      if (hk.play_pause && matchCombo(e, hk.play_pause)) {
        e.preventDefault();
        handlePlayPause();
      } else if (hk.next && matchCombo(e, hk.next)) {
        e.preventDefault();
        handleNext();
      } else if (hk.prev && matchCombo(e, hk.prev)) {
        e.preventDefault();
        handlePrev();
      } else if (hk.like && matchCombo(e, hk.like) && currentTrack) {
        e.preventDefault();
        void handleToggleLike(currentTrack);
      } else if (hk.lyrics && matchCombo(e, hk.lyrics) && currentTrack) {
        e.preventDefault();
        if (lyrics?.found) {
          setShowHomeLyrics((v) => !v);
        } else {
          setLyricsFocusMode((v) => !v);
        }
      } else if (hk.blacklist && matchCombo(e, hk.blacklist)) {
        e.preventDefault();
        handleToggleBlacklist();
      } else if (hk.theme && matchCombo(e, hk.theme)) {
        e.preventDefault();
        const next: 'light' | 'dark' = theme === 'dark' ? 'light' : 'dark';
        applyThemeDom(next);
        setTheme(next);
      } else if (hk.volume_up && matchCombo(e, hk.volume_up)) {
        e.preventDefault();
        updateSettings({ volume: Math.min(1, Number((settings.volume + 0.05).toFixed(2))) });
      } else if (hk.volume_down && matchCombo(e, hk.volume_down)) {
        e.preventDefault();
        updateSettings({ volume: Math.max(0, Number((settings.volume - 0.05).toFixed(2))) });
      } else if (hk.mute && matchCombo(e, hk.mute)) {
        e.preventDefault();
        if (settings.volume > 0.01) {
          preMuteVolRef.current = settings.volume;
          updateSettings({ volume: 0 });
        } else {
          updateSettings({ volume: preMuteVolRef.current || 0.8 });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    handlePlayPause,
    handleNext,
    handlePrev,
    toggleMini,
    settings.hotkeys,
    settings.volume,
    currentTrack,
    lyrics?.found,
    theme,
    updateSettings,
  ]);

  // Listen to native Windows SMTC, System Tray menu & Global Win32 Hotkey events
  useEffect(() => {
    const off = subscribeTauriEvent('unison-media-action', (payload) => {
      const action = String(payload || '');
      if (action === 'play_pause' || action === 'toggle') handlePlayPause();
      else if (action === 'play') {
        if (!isPlaying) handlePlayPause();
      } else if (action === 'pause' || action === 'stop') {
        if (isPlaying) handlePlayPause();
      } else if (action === 'next') handleNext();
      else if (action === 'prev') handlePrev();
      else if (action === 'like' && currentTrack) void handleToggleLike(currentTrack);
    });
    return off;
  }, [handlePlayPause, handleNext, handlePrev, isPlaying, currentTrack]);

  useEffect(() => {
    if (view.kind === 'playlist') {
      setLoadingPlaylist(true);
      api
        .getPlaylist(view.id)
        .then(setActivePlaylist)
        .catch((e) => notify(e.message, 'error'))
        .finally(() => setLoadingPlaylist(false));
    } else if (view.kind === 'account_playlist') {
      setLoadingPlaylist(true);
      api
        .getAccountPlaylistDetail(view.provider, view.id)
        .then(setActivePlaylist)
        .catch((e) => notify(e.message, 'error'))
        .finally(() => setLoadingPlaylist(false));
    } else {
      setActivePlaylist(null);
    }
  }, [view, notify]);

  // Automatically load album detail whenever view switches to an album (e.g. from playback sync or restored state)
  useEffect(() => {
    if (view.kind !== 'album') return;
    if (activeAlbum && activeAlbum.provider === view.provider && activeAlbum.album_id === view.id) {
      return;
    }
    let cancelled = false;
    setLoadingAlbum(true);
    setActiveAlbum(null);
    api
      .getAlbumDetail(view.provider, view.id)
      .then((det) => {
        if (!cancelled) setActiveAlbum(det);
      })
      .catch((e) => {
        if (!cancelled) notify(e instanceof Error ? e.message : tr('Не удалось загрузить альбом', 'Could not load album'), 'error');
      })
      .finally(() => {
        if (!cancelled) setLoadingAlbum(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, activeAlbum, notify]);

  // Autocomplete suggestions
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions(null);
      return;
    }
    const timer = window.setTimeout(() => {
      suggestAbortRef.current?.abort();
      const ctrl = new AbortController();
      suggestAbortRef.current = ctrl;
      api
        .getSuggestions(trimmed, ctrl.signal)
        .then((res) => {
          setSuggestions(res);
          setSuggestIdx(-1);
        })
        .catch(() => undefined);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const navigate = (next: View) => {
    setView(next);
    if (
      next.kind === 'accounts' ||
      next.kind === 'import' ||
      next.kind === 'stats' ||
      next.kind === 'settings'
    ) {
      setResultsOpen(false);
    } else {
      setResultsOpen(true);
    }
  };

  const toggleOverlayView = (kind: 'accounts' | 'import' | 'stats' | 'settings') => {
    setResultsOpen(false);
    setView((cur) => (cur.kind === kind ? { kind: 'search' } : { kind }));
  };

  const isOverlayView =
    view.kind === 'accounts' ||
    view.kind === 'import' ||
    view.kind === 'stats' ||
    view.kind === 'settings';
  const isTrayView = !isOverlayView;
  const isSubViewInTray =
    view.kind === 'artist' ||
    view.kind === 'album' ||
    view.kind === 'liked' ||
    view.kind === 'history' ||
    view.kind === 'queue' ||
    view.kind === 'playlist' ||
    view.kind === 'account_playlist';

  const returnToSheetRoot = (tab: 'library' | 'search' | 'wave' = sheetTab) => {
    setSheetTab(tab);
    setView({ kind: 'search' });
    setTrayStage((cur) => (cur === 2 ? 2 : 1));
    savedSheetScrollTopRef.current = 0;
    if (resultsSheetRef.current) resultsSheetRef.current.scrollTop = 0;
  };

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (rightTab) {
        const insideRight = rightDrawerRef.current?.contains(target);
        const onToggle = target.closest('[data-player-drawer-toggle]');
        if (!insideRight && !onToggle) {
          setRightTab(null);
        }
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (newPlModal) return;
      if (rightTab) setRightTab(null);
      else if (isOverlayView) setView({ kind: 'search' });
      else if (isTrayView && trayStage === 2) setTrayStage(isTvRuntime() ? 0 : 1);
      else if (isTrayView && trayStage === 1) setTrayStage(0);
      else if (lyricsFocusMode) setLyricsFocusMode(false);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [rightTab, lyricsFocusMode, isOverlayView, isTrayView, newPlModal, trayStage]);

  // Android hardware / gesture back button support
  useEffect(() => {
    const onBack = () => {
      if (mobilePlayerOpen) setMobilePlayerOpen(false);
      else if (blacklistRuleTarget) setBlacklistRuleTarget(null);
      else if (paletteOpen) setPaletteOpen(false);
      else if (quoteModalOpen) setQuoteModalOpen(false);
      else if (whatsNewOpen) setWhatsNewOpen(false);
      else if (changelogOpen) setChangelogOpen(false);
      else if (newPlModal) setNewPlModal(false);
      else if (renameTarget) setRenameTarget(null);
      else if (geniusModal) setGeniusModal(false);
      else if (rightTab) setRightTab(null);
      else if (isOverlayView) setView({ kind: 'search' });
      else if (trayStage > 0) {
        if (view.kind === 'artist') {
          const prev = prevViewBeforeArtist;
          if (prev.kind === 'artist' || prev.kind === 'accounts' || prev.kind === 'import' || prev.kind === 'settings') {
            returnToSheetRoot(sheetTab);
          } else {
            setView(prev);
          }
        } else if (view.kind === 'album') {
          const prev = prevViewBeforeAlbum;
          if (prev.kind === 'album' || prev.kind === 'accounts' || prev.kind === 'import' || prev.kind === 'settings') {
            returnToSheetRoot(sheetTab);
          } else {
            setView(prev);
          }
        } else if (isSubViewInTray) {
          returnToSheetRoot('library');
        } else {
          setTrayStage(0);
        }
      }
      else if (lyricsFocusMode) setLyricsFocusMode(false);
      else if (showSuggestions) setShowSuggestions(false);
      else if (typeof window.UnisonAndroid?.moveTaskToBack === 'function') {
        window.UnisonAndroid.moveTaskToBack();
      }
    };
    window.addEventListener('unison-back', onBack);
    return () => window.removeEventListener('unison-back', onBack);
  }, [mobilePlayerOpen, blacklistRuleTarget, paletteOpen, quoteModalOpen, whatsNewOpen, changelogOpen, newPlModal, renameTarget, geniusModal, isOverlayView, trayStage, rightTab, lyricsFocusMode, showSuggestions, view.kind, isSubViewInTray, prevViewBeforeArtist, prevViewBeforeAlbum, sheetTab]);

  // Strict D-Pad spatial navigation & window focus trapping on Android TV (and ?tv=1 preview)
  useEffect(() => {
    if (!isTvRuntime()) return;
    return installTvSpatialNav();
  }, []);

  // Reset sheet scroll to top whenever the view inside the tray changes
  useEffect(() => {
    savedSheetScrollTopRef.current = 0;
    if (resultsSheetRef.current) {
      resultsSheetRef.current.scrollTop = 0;
    }
    setSheetScrolledDown(false);
  }, [view.kind, sheetTab, activePlaylist?.id, activeArtist?.artist_id]);

  useEffect(() => {
    if (trayStage !== 2) setSheetScrolledDown(false);
    else setSheetScrolledDown(savedSheetScrollTopRef.current > 180);
  }, [trayStage]);

  // Lock root document scroll at (0, 0) so lyrics/focus mode can never shift the shell or PlayerBar
  useEffect(() => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const rootEl = document.getElementById('root');
    if (rootEl) rootEl.scrollTop = 0;
  }, [lyricsFocusMode, currentIndex]);

  // Automatically fly back home only if track disappears or home lyrics are hidden for a track with lyrics
  useEffect(() => {
    if (lyricsFocusMode && (!currentTrack || (!showHomeLyrics && lyrics?.found))) {
      setLyricsFocusMode(false);
    }
  }, [lyricsFocusMode, currentTrack, showHomeLyrics, lyrics?.found]);

  const handleTrayWheel = useCallback(
    (e: ReactWheelEvent<HTMLDivElement>) => {
      if (!isTrayView || rightTab || showSuggestions) return;
      const now = performance.now();
      const target = e.target;
      const sheetEl = resultsSheetRef.current;
      const insideSheet =
        target instanceof Element && sheetEl ? sheetEl.contains(target) : false;

      if (trayStage === 0) {
        if (e.deltaY > 12 && now > wheelLockRef.current) {
          wheelLockRef.current = now + 460;
          setTrayStage(1);
        } else if (
          e.deltaY < -12 &&
          !lyricsFocusMode &&
          currentTrack &&
          !newPlModal &&
          !renameTarget &&
          now > wheelLockRef.current
        ) {
          wheelLockRef.current = now + 560;
          if (lyrics?.found) setShowHomeLyrics(true);
          setLyricsFocusMode(true);
        }
        return;
      }

      if (trayStage === 1) {
        if (now > wheelLockRef.current) {
          if (e.deltaY > 12) {
            wheelLockRef.current = now + 520;
            setTrayStage(2);
          } else if (e.deltaY < -12) {
            wheelLockRef.current = now + 520;
            setTrayStage(0);
          }
        }
        return;
      }

      // trayStage === 2 (full-height sheet, player hidden above)
      if (e.deltaY > 0 && !insideSheet && sheetEl) {
        sheetEl.scrollTop += e.deltaY;
        return;
      }
      if (e.deltaY < -12 && now > wheelLockRef.current) {
        if (!insideSheet || (sheetEl && sheetEl.scrollTop <= 0)) {
          wheelLockRef.current = now + 520;
          setTrayStage(1);
        }
      }
    },
    [
      isTrayView,
      rightTab,
      showSuggestions,
      trayStage,
      lyricsFocusMode,
      currentTrack,
      newPlModal,
      renameTarget,
      lyrics?.found,
    ],
  );

  const openArtist = useCallback(
    async (artist: ArtistSummary) => {
      setShowSuggestions(false);
      setPrevViewBeforeArtist((cur) => (cur.kind === 'artist' ? cur : view));
      setView({ kind: 'artist' });
      setResultsOpen(true);
      setActiveArtistName(artist.name);
      setActiveArtistProvider(artist.provider);
      setSwitchingArtistProvider(null);
      const seq = ++artistReqSeqRef.current;

      const cacheKey = `${artist.provider}:${artist.name.trim().toLowerCase()}`;
      const cached = artistCardCacheRef.current.get(cacheKey);
      if (cached && cached.artist_id === artist.artist_id) {
        setActiveArtist(cached);
        setLoadingArtist(false);
        return;
      }

      setLoadingArtist(true);
      setActiveArtist(null);
      try {
        const detail = await api.getArtistDetail(artist.provider, artist.artist_id);
        if (artistReqSeqRef.current !== seq) return;
        artistCardCacheRef.current.set(cacheKey, detail);
        artistCardCacheRef.current.set(`${detail.provider}:${detail.name.trim().toLowerCase()}`, detail);
        setActiveArtist(detail);
        setActiveArtistName(detail.name);
        setActiveArtistProvider(detail.provider);
      } catch (e) {
        if (artistReqSeqRef.current === seq) {
          notify(e instanceof Error ? e.message : tr('Не удалось загрузить артиста', 'Could not load artist'), 'error');
        }
      } finally {
        if (artistReqSeqRef.current === seq) setLoadingArtist(false);
      }
    },
    [view, notify, setResultsOpen],
  );

  const openArtistByName = useCallback(
    async (name: string) => {
      setShowSuggestions(false);
      setPrevViewBeforeArtist((cur) => (cur.kind === 'artist' ? cur : view));
      setView({ kind: 'artist' });
      setResultsOpen(true);
      setActiveArtistName(name);
      setSwitchingArtistProvider(null);
      const seq = ++artistReqSeqRef.current;

      setLoadingArtist(true);
      setActiveArtist(null);
      try {
        const detail = await api.getArtistByName(name);
        if (artistReqSeqRef.current !== seq) return;
        artistCardCacheRef.current.set(`${detail.provider}:${name.trim().toLowerCase()}`, detail);
        artistCardCacheRef.current.set(`${detail.provider}:${detail.name.trim().toLowerCase()}`, detail);
        setActiveArtist(detail);
        setActiveArtistName(detail.name);
        setActiveArtistProvider(detail.provider);
      } catch (e) {
        if (artistReqSeqRef.current === seq) {
          notify(e instanceof Error ? e.message : tr(`Артист «${name}» не найден`, `Artist “${name}” not found`), 'error');
        }
      } finally {
        if (artistReqSeqRef.current === seq) setLoadingArtist(false);
      }
    },
    [view, notify, setResultsOpen],
  );

  const switchArtistPlatform = useCallback(
    async (pid: ProviderId) => {
      const targetName = (activeArtistName || activeArtist?.name || '').trim();
      if (!targetName || pid === activeArtistProvider || switchingArtistProvider === pid) return;
      const cacheKey = `${pid}:${targetName.toLowerCase()}`;
      const cached = artistCardCacheRef.current.get(cacheKey);
      if (cached) {
        setActiveArtist(cached);
        setActiveArtistProvider(pid);
        setSwitchingArtistProvider(null);
        savedSheetScrollTopRef.current = 0;
        if (resultsSheetRef.current) resultsSheetRef.current.scrollTop = 0;
        setSheetScrolledDown(false);
        return;
      }

      const seq = ++artistReqSeqRef.current;
      setSwitchingArtistProvider(pid);
      try {
        const detail = await api.getArtistByName(targetName, pid);
        if (artistReqSeqRef.current !== seq) return;
        artistCardCacheRef.current.set(cacheKey, detail);
        artistCardCacheRef.current.set(`${detail.provider}:${detail.name.trim().toLowerCase()}`, detail);
        setActiveArtist(detail);
        setActiveArtistProvider(detail.provider);
        savedSheetScrollTopRef.current = 0;
        if (resultsSheetRef.current) resultsSheetRef.current.scrollTop = 0;
        setSheetScrolledDown(false);
      } catch (e) {
        if (artistReqSeqRef.current === seq) {
          notify(
            e instanceof Error ? e.message : tr(`Карточка «${targetName}» недоступна на ${getProviderLabel(pid)}`, `Artist “${targetName}” unavailable on ${getProviderLabel(pid)}`),
            'error',
          );
        }
      } finally {
        if (artistReqSeqRef.current === seq) setSwitchingArtistProvider(null);
      }
    },
    [activeArtistName, activeArtist?.name, activeArtistProvider, switchingArtistProvider, notify],
  );

  const rebuildMergedSearch = useCallback(() => {
    const perProvider = searchPerProviderRef.current;
    const lists = SEARCH_PROVIDERS
      .map((pid) => perProvider.get(pid)?.tracks ?? [])
      .filter((l) => l.length > 0);
    const merged: Track[] = [];
    const maxLen = Math.max(...lists.map((l) => l.length), 0);
    for (let i = 0; i < maxLen; i++) {
      for (const list of lists) {
        if (i < list.length) merged.push(list[i]);
      }
    }
    setSearchTracks(merged);
    setSearchArtists(Array.from(searchArtistMapRef.current.values()));
    setSearchMeta(Array.from(perProvider.values()));
  }, []);

  const mergeProviderPage = useCallback((res: SearchProviderResult, requestedOffset: number) => {
    const perProvider = searchPerProviderRef.current;
    const existing = perProvider.get(res.provider);
    const baseTracks = requestedOffset === 0 ? [] : existing?.tracks ?? [];
    const seen = new Set(baseTracks.map(trackUid));
    const mergedTracks = [...baseTracks];
    for (const t of res.tracks) {
      const uid = trackUid(t);
      if (!seen.has(uid)) {
        seen.add(uid);
        mergedTracks.push(t);
      }
    }
    const mergedArtists =
      requestedOffset === 0 ? res.artists ?? [] : existing?.artists ?? res.artists ?? [];
    perProvider.set(res.provider, {
      ...res,
      tracks: mergedTracks,
      artists: mergedArtists,
    });
    for (const a of res.artists ?? []) {
      searchArtistMapRef.current.set(`${a.provider}:${a.artist_id}`, a);
    }
    searchProviderOffsetsRef.current.set(
      res.provider,
      requestedOffset + SEARCH_PAGE_SIZE,
    );
    searchProviderHasMoreRef.current.set(
      res.provider,
      Boolean(res.has_more ?? (res.tracks.length >= SEARCH_PAGE_SIZE)),
    );
  }, []);

  const fetchSingleProviderForCurrentQuery = useCallback(
    async (q: string, pid: ProviderId, seq: number, offset = 0) => {
      const ctrl = new AbortController();
      extraSearchAbortsRef.current.push(ctrl);
      setPendingProviders((prev) => (prev.includes(pid) ? prev : [...prev, pid]));
      try {
        await api.streamSearch(
          q,
          [pid],
          SEARCH_PAGE_SIZE,
          (res) => {
            if (searchSeqRef.current !== seq) return;
            mergeProviderPage(res, offset);
            setPendingProviders((prev) => prev.filter((p) => p !== res.provider));
            rebuildMergedSearch();
          },
          ctrl.signal,
          offset,
        );
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return;
        if (searchSeqRef.current === seq) {
          notify(e instanceof Error ? e.message : tr(`Ошибка поиска (${getProviderLabel(pid)})`, `Search failed (${getProviderLabel(pid)})`), 'error');
        }
      } finally {
        extraSearchAbortsRef.current = extraSearchAbortsRef.current.filter((c) => c !== ctrl);
        if (searchSeqRef.current === seq) {
          setPendingProviders((prev) => prev.filter((p) => p !== pid));
        }
      }
    },
    [mergeProviderPage, rebuildMergedSearch, notify],
  );

  const toggleSearchProvider = useCallback(
    (pid: ProviderId) => {
      const currentlyOn = enabledProviders.includes(pid);
      if (currentlyOn) {
        if (enabledProviders.length <= 1) return;
        setEnabledProviders((prev) => prev.filter((x) => x !== pid));
        return;
      }
      setEnabledProviders((prev) => (prev.includes(pid) ? prev : [...prev, pid]));
      const q = lastSearchedQuery.trim();
      if (
        q &&
        !searchPerProviderRef.current.has(pid) &&
        !pendingProviders.includes(pid)
      ) {
        void fetchSingleProviderForCurrentQuery(q, pid, searchSeqRef.current, 0);
      }
    },
    [enabledProviders, lastSearchedQuery, pendingProviders, fetchSingleProviderForCurrentQuery],
  );

  const handleSearch = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    if (overrideQuery !== undefined) setQuery(overrideQuery);
    setShowSuggestions(false);
    setSearchFocused(false);
    searchInputRef.current?.blur();
    setLastSearchedQuery(q);
    setVisibleSearchCount(SEARCH_PAGE_SIZE);
    setLoadingMoreSearch(false);
    loadingMoreRef.current = false;
    setView({ kind: 'search' });
    setSheetTab('search');
    setResultsOpen(true);

    searchAbortRef.current?.abort();
    for (const c of extraSearchAbortsRef.current) c.abort();
    extraSearchAbortsRef.current = [];
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;
    const seq = ++searchSeqRef.current;

    searchPerProviderRef.current.clear();
    searchArtistMapRef.current.clear();
    searchProviderOffsetsRef.current.clear();
    searchProviderHasMoreRef.current.clear();
    const providersToQuery = [...enabledProviders];

    setSearching(true);
    setSearchTracks([]);
    setSearchArtists([]);
    setSearchMeta([]);
    setPendingProviders(providersToQuery);

    try {
      await api.streamSearch(
        q,
        providersToQuery,
        SEARCH_PAGE_SIZE,
        (res) => {
          if (searchSeqRef.current !== seq) return;
          mergeProviderPage(res, 0);
          setPendingProviders((prev) => prev.filter((p) => p !== res.provider));
          rebuildMergedSearch();
        },
        ctrl.signal,
        0,
      );
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      notify(e instanceof Error ? e.message : tr('Ошибка поиска', 'Search failed'), 'error');
    } finally {
      if (searchAbortRef.current === ctrl && searchSeqRef.current === seq) {
        setSearching(false);
        setPendingProviders((prev) => prev.filter((p) => !providersToQuery.includes(p)));
      }
    }
  };

  const handleToggleLike = async (track: Track) => {
    try {
      const res = await api.toggleLiked(track);
      const uid = trackUid(track);
      setLikedTracks((prev) =>
        res.liked ? [track, ...prev.filter((t) => trackUid(t) !== uid)] : prev.filter((t) => trackUid(t) !== uid),
      );
      notify(res.liked ? tr('Добавлено в «Избранное»', 'Added to Favorites') : tr('Удалено из «Избранного»', 'Removed from Favorites'));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка', 'Error'), 'error');
    }
  };

  const yandexConnected = connectedProviders.includes('yandex');
  const editableRemotePlaylists = useMemo(
    () =>
      yandexConnected
        ? accountPlaylists.filter((e) => e.provider === 'yandex')
        : [],
    [yandexConnected, accountPlaylists],
  );

  const handleCreatePlaylist = async () => {
    const name = newPlName.trim();
    if (!name) return;
    try {
      if (newPlTarget === 'yandex' && yandexConnected) {
        const created = await api.createAccountPlaylist('yandex', name);
        setNewPlName('');
        setNewPlModal(false);
        await refreshAccountPlaylists(true);
        accPlaylistOriginRef.current = 'library';
        navigate({ kind: 'account_playlist', provider: 'yandex', id: created.id, name: created.name });
        notify(tr(`Создан плейлист в Яндекс Музыке: «${created.name}»`, `Created Yandex Music playlist: “${created.name}”`));
        return;
      }
      const pl = await api.createPlaylist(name);
      setNewPlName('');
      setNewPlModal(false);
      await refreshLibrary();
        navigate({ kind: 'playlist', id: pl.id });
      notify(tr(`Создан плейлист «${pl.name}»`, `Created playlist “${pl.name}”`));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка создания', 'Create failed'), 'error');
    }
  };

  const handleAddTrackToRemotePlaylist = async (
    provider: ProviderId,
    playlistId: string,
    track: Track,
  ) => {
    if (track.provider !== provider) {
      notify(tr(`Ищем «${track.title}» в Яндекс Музыке…`, `Searching “${track.title}” on Yandex Music…`));
    }
    try {
      const updated = await api.addTrackToAccountPlaylist(provider, playlistId, track);
      if (view.kind === 'account_playlist' && view.provider === provider && view.id === playlistId) {
        setActivePlaylist(updated);
      }
      void refreshAccountPlaylists(true);
      notify(tr(`Добавлено в «${updated.name}» на Яндексе`, `Added to “${updated.name}” on Yandex`));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Не удалось добавить трек на платформу', 'Failed to add track on platform'), 'error');
    }
  };

  const handleRemoveFromAccountPlaylist = async (track: Track) => {
    if (view.kind !== 'account_playlist' || view.provider !== 'yandex') return;
    const pos = activePlaylist?.tracks.findIndex((t) => trackUid(t) === trackUid(track));
    try {
      const updated = await api.removeTrackFromAccountPlaylist(
        view.provider,
        view.id,
        track.track_id,
        pos !== undefined && pos >= 0 ? pos : undefined,
      );
      setActivePlaylist(updated);
      void refreshAccountPlaylists(true);
      notify(tr('Трек удалён из плейлиста Яндекс Музыки', 'Track removed from Yandex Music playlist'));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка удаления с платформы', 'Failed to remove from platform'), 'error');
    }
  };

  const openRenameRemotePlaylist = (provider: ProviderId, pl: PlaylistSummary) => {
    setRenameTarget({ provider, playlist: pl });
    setRenameValue(pl.name);
  };

  const handleConfirmRenameRemote = async () => {
    if (!renameTarget) return;
    const nextName = renameValue.trim();
    if (!nextName) return;
    try {
      const updated = await api.renameAccountPlaylist(
        renameTarget.provider,
        renameTarget.playlist.id,
        nextName,
      );
      if (
        view.kind === 'account_playlist' &&
        view.provider === renameTarget.provider &&
        view.id === renameTarget.playlist.id
      ) {
        setActivePlaylist(updated);
      }
      setRenameTarget(null);
      setRenameValue('');
      void refreshAccountPlaylists(true);
      notify(tr(`Переименовано в «${updated.name}»`, `Renamed to “${updated.name}”`));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Не удалось переименовать плейлист', 'Failed to rename playlist'), 'error');
    }
  };

  const handleDeleteRemotePlaylist = async (provider: ProviderId, pl: PlaylistSummary) => {
    try {
      await api.deleteAccountPlaylist(provider, pl.id);
      if (view.kind === 'account_playlist' && view.provider === provider && view.id === pl.id) {
        returnToSheetRoot('library');
      }
      void refreshAccountPlaylists(true);
      notify(tr(`Удалён с Яндекс Музыки: «${pl.name}»`, `Deleted from Yandex Music: “${pl.name}”`));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Не удалось удалить плейлист на платформе', 'Failed to delete playlist on platform'), 'error');
    }
  };

  const handleAddToPlaylist = async (playlistId: string, track: Track) => {
    try {
      const updated = await api.addTrackToPlaylist(playlistId, track);
      await refreshLibrary();
      if (view.kind === 'playlist' && view.id === playlistId) setActivePlaylist(updated);
      notify(tr(`Добавлено в «${updated.name}»`, `Added to “${updated.name}”`));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка добавления', 'Failed to add'), 'error');
    }
  };

  const handleRemoveFromPlaylist = async (track: Track) => {
    if (view.kind !== 'playlist') return;
    try {
      const updated = await api.removeTrackFromPlaylist(view.id, track.provider, track.track_id);
      setActivePlaylist(updated);
      await refreshLibrary();
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка удаления', 'Failed to delete'), 'error');
    }
  };

  const handleDeletePlaylist = async (id: string) => {
    try {
      await api.deletePlaylist(id);
      await refreshLibrary();
      setView({ kind: 'search' });
      notify(tr('Плейлист удалён', 'Playlist deleted'));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка удаления', 'Failed to delete'), 'error');
    }
  };

  const handleSyncAccountPlaylist = async (provider: ProviderId, pl: PlaylistSummary) => {
    try {
      const saved = await api.syncAccountPlaylist(provider, pl.id);
      await refreshLibrary();
      notify(tr(`Синхронизирован «${saved.name}» (${saved.track_count} треков)`, `Synced “${saved.name}” (${saved.track_count} ${pluralTracks(saved.track_count)})`));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка синхронизации', 'Sync failed'), 'error');
    }
  };

  const handleReplaceCensored = async (playlistId: string) => {
    setReplacingCensored(true);
    try {
      const res = await api.replaceCensoredInPlaylist(
        playlistId,
        checkNonExplicit,
        settings.uncensored_sources,
      );
      setActivePlaylist(res.playlist);
      await refreshLibrary();
      notify(
        res.replaced_count > 0
          ? tr(`Заменено без цензуры: ${res.replaced_count} (не найдено: ${res.not_found_count})`, `Replaced uncensored: ${res.replaced_count} (not found: ${res.not_found_count})`)
          : tr(`Цензурированных треков не найдено (проверено: ${res.scanned})`, `No censored tracks found (scanned: ${res.scanned})`),
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка поиска версий без цензуры', 'Failed to search uncensored versions'), 'error');
    } finally {
      setReplacingCensored(false);
    }
  };

  const handleFindUncensoredSingle = async (track: Track) => {
    notify(tr(`Ищем без цензуры: ${track.title}…`, `Searching uncensored: ${track.title}…`));
    try {
      const res = await api.findUncensoredTrack(track, settings.prefer_explicit, true);
      if (!res.found || !res.track) {
        notify(res.reason || tr('Версия без цензуры не найдена', 'No uncensored version found'), 'error');
        return;
      }
      notify(`${res.reason} (${Math.round(res.score)}%)`);
      await playTrack(res.track, [res.track]);
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка поиска', 'Search failed'), 'error');
    }
  };

  const handleRevertTrack = async (track: Track) => {
    if (view.kind !== 'playlist') return;
    try {
      const updated = await api.revertReplacedTrack(view.id, track.provider, track.track_id);
      setActivePlaylist(updated);
      await refreshLibrary();
      notify(tr('Возвращён исходный трек', 'Original track restored'));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Не удалось вернуть оригинал', 'Could not restore original'), 'error');
    }
  };

  const filteredSearchTracks = useMemo(
    () => searchTracks.filter((t) => enabledProviders.includes(t.provider)),
    [searchTracks, enabledProviders],
  );

  const visibleSearchTracks = useMemo(
    () => filteredSearchTracks.slice(0, visibleSearchCount),
    [filteredSearchTracks, visibleSearchCount],
  );

  const filteredSearchArtists = useMemo(
    () => searchArtists.filter((a) => enabledProviders.includes(a.provider)),
    [searchArtists, enabledProviders],
  );

  const loadMoreSearchResults = useCallback(async () => {
    if (isSubViewInTray || sheetTab !== 'search') return;
    const q = lastSearchedQuery.trim();
    if (!q || searching) return;

    const revealedLocally = filteredSearchTracks.length > visibleSearchCount;
    const nextVisible = visibleSearchCount + SEARCH_PAGE_SIZE;
    if (revealedLocally) {
      setVisibleSearchCount(nextVisible);
    }

    // Fetch next backend page when buffered tracks run low
    const needsFetch = filteredSearchTracks.length <= nextVisible;
    if (!needsFetch || loadingMoreRef.current) return;

    const targets = enabledProviders.filter(
      (pid) =>
        searchProviderHasMoreRef.current.get(pid) === true &&
        !pendingProviders.includes(pid),
    );
    if (!targets.length) return;

    loadingMoreRef.current = true;
    setLoadingMoreSearch(true);
    const seq = searchSeqRef.current;
    try {
      await Promise.all(
        targets.map((pid) => {
          const offset = searchProviderOffsetsRef.current.get(pid) ?? SEARCH_PAGE_SIZE;
          return fetchSingleProviderForCurrentQuery(q, pid, seq, offset);
        }),
      );
      if (searchSeqRef.current === seq && !revealedLocally) {
        setVisibleSearchCount((c) => c + SEARCH_PAGE_SIZE);
      }
    } finally {
      if (searchSeqRef.current === seq) {
        loadingMoreRef.current = false;
        setLoadingMoreSearch(false);
      }
    }
  }, [
    isSubViewInTray,
    sheetTab,
    lastSearchedQuery,
    searching,
    visibleSearchCount,
    filteredSearchTracks.length,
    enabledProviders,
    pendingProviders,
    fetchSingleProviderForCurrentQuery,
  ]);

  // Trigger infinite scroll when sentinel comes into view inside the expanded sheet
  useEffect(() => {
    if (isSubViewInTray || sheetTab !== 'search' || trayStage !== 2) return;
    const root = resultsSheetRef.current;
    const sentinel = searchSentinelRef.current;
    if (!root || !sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadMoreSearchResults();
        }
      },
      { root, rootMargin: '220px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    isSubViewInTray,
    sheetTab,
    trayStage,
    loadMoreSearchResults,
    visibleSearchTracks.length,
  ]);

  const connectedAccountsCount = providers.filter((p) => p.account?.connected).length;
  const hasSearchResults = Boolean(lastSearchedQuery || searchTracks.length > 0 || searching);
  const showEmptyHole = isTrayView;
  const trayTriggerLabel =
    view.kind === 'liked'
      ? tr('Избранное', 'Favorites')
      : view.kind === 'history'
      ? tr('История', 'History')
      : view.kind === 'queue'
      ? tr('Очередь', 'Queue')
      : view.kind === 'playlist' || view.kind === 'account_playlist'
      ? activePlaylist?.name || (view.kind === 'account_playlist' ? view.name : tr('Плейлист', 'Playlist'))
      : view.kind === 'artist'
      ? activeArtist?.name || tr('Исполнитель', 'Artist')
      : view.kind === 'album'
      ? activeAlbum?.title || view.title || tr('Альбом', 'Album')
      : sheetTab === 'search' && hasSearchResults
      ? `${tr('Результаты', 'Results')}: «${lastSearchedQuery}»`
      : tr('Медиатека', 'Library');

  const nativeAudioHandlersRef = useRef({
    onEnded: () => {},
    onError: (_msg: string) => {},
    onState: (_s: { position_ms: number; duration_ms: number; playing: boolean; buffering: boolean }) => {},
  });
  nativeAudioHandlersRef.current = {
    onState: (s) => {
      setIsPlaying((prev) => (prev === s.playing ? prev : s.playing));
      setIsBuffering((prev) => (prev === s.buffering ? prev : s.buffering));
      if (s.duration_ms > 0) {
        setDurationMs((prev) => (Math.abs(prev - s.duration_ms) > 500 ? s.duration_ms : prev));
      }
      if (windowVisibleRef.current) {
        setCurrentTimeMs(s.position_ms);
      }
      const cfSec = latestSettingsRef.current.crossfade_sec || 0;
      const durMs = s.duration_ms || durationMs;
      if (cfSec > 0 && durMs > cfSec * 2000 && sleepTimerMode === null && s.playing) {
        const cfMs = cfSec * 1000;
        const remMs = durMs - s.position_ms;
        if (s.position_ms < cfMs) {
          engineRef.current?.setFadeMultiplier(Math.max(0.08, s.position_ms / cfMs), 0.1);
        } else if (remMs < cfMs) {
          engineRef.current?.setFadeMultiplier(Math.max(0.05, remMs / cfMs), 0.1);
        } else {
          engineRef.current?.setFadeMultiplier(1.0, 0.1);
        }
      }
    },
    onEnded: () => {
      engineRef.current?.setFadeMultiplier(1.0, 0.08);
      if (sleepTimerMode === 'track') {
        setSleepTimerMode(null);
        setIsPlaying(false);
        notify(tr('Таймер сна: воспроизведение остановлено после трека', 'Sleep timer: stopped after track'));
        return;
      }
      if (repeat && queue.length === 1 && engineRef.current) {
        engineRef.current.seekMs(0);
        void engineRef.current.play();
      } else {
        handleNext();
      }
    },
    onError: (msg) => {
      setIsBuffering(false);
      setIsPlaying(false);
      notify(msg || (currentTrack ? `${tr('Ошибка потока', 'Stream error')}: ${currentTrack.title}` : tr('Ошибка аудиопотока', 'Audio stream error')), 'error');
    },
  };

  const audioNode = (
    <audio
      ref={audioRef}
      crossOrigin="anonymous"
      onPlay={() => setIsPlaying(true)}
      onPause={() => setIsPlaying(false)}
      onWaiting={() => setIsBuffering(true)}
      onCanPlay={() => setIsBuffering(false)}
      onPlaying={() => setIsBuffering(false)}
      onTimeUpdate={(e) => {
        const now = performance.now();
        if (now - lastTimeUpdateRef.current < 250) return;
        lastTimeUpdateRef.current = now;
        const curMs = e.currentTarget.currentTime * 1000;
        // Skip React re-renders of the full App tree while minimized / hidden in tray
        if (windowVisibleRef.current) {
          setCurrentTimeMs(curMs);
        }
        // Gentle crossfade envelope when crossfade_sec > 0
        const cfSec = latestSettingsRef.current.crossfade_sec || 0;
        const durMs = (isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0)
          ? e.currentTarget.duration * 1000
          : durationMs;
        if (cfSec > 0 && durMs > cfSec * 2000 && sleepTimerMode === null) {
          const cfMs = cfSec * 1000;
          const remMs = durMs - curMs;
          if (curMs < cfMs) {
            engineRef.current?.setFadeMultiplier(Math.max(0.08, curMs / cfMs), 0.1);
          } else if (remMs < cfMs) {
            engineRef.current?.setFadeMultiplier(Math.max(0.05, remMs / cfMs), 0.1);
          } else {
            engineRef.current?.setFadeMultiplier(1.0, 0.1);
          }
        }
      }}
      onLoadedMetadata={(e) => {
        if (isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
          setDurationMs(e.currentTarget.duration * 1000);
        }
      }}
      onEnded={() => {
        engineRef.current?.setFadeMultiplier(1.0, 0.08);
        if (sleepTimerMode === 'track') {
          setSleepTimerMode(null);
          setIsPlaying(false);
          notify(tr('Таймер сна: воспроизведение остановлено после трека', 'Sleep timer: stopped after track'));
          return;
        }
        if (repeat && queue.length === 1 && engineRef.current) {
          engineRef.current.seekMs(0);
          void engineRef.current.play();
        } else {
          handleNext();
        }
      }}
      onError={() => {
        setIsBuffering(false);
        setIsPlaying(false);
        if (currentTrack) {
          notify(`${tr('Ошибка потока', 'Stream error')}: ${currentTrack.title} (${currentTrack.provider})`, 'error');
        }
      }}
    />
  );

  const playNext = useCallback(
    (track: Track) => {
      setQueue((prev) => {
        if (!prev.length) return [track];
        const insertAt = Math.min(prev.length, Math.max(0, currentIndex + 1));
        const next = [...prev];
        next.splice(insertAt, 0, track);
        return next;
      });
      notify(tr(`Будет играть следующим: ${track.title}`, `Playing next: ${track.title}`));
    },
    [currentIndex, notify],
  );

  const addToQueue = useCallback(
    (track: Track) => {
      setQueue((prev) => [...prev, track]);
      notify(tr(`Добавлено в очередь: ${track.title}`, `Added to queue: ${track.title}`));
    },
    [notify],
  );

  const appendTracksToQueue = useCallback(
    (tracksToAdd: Track[]) => {
      if (!tracksToAdd.length) return;
      setQueue((prev) => [...prev, ...tracksToAdd]);
      notify(tr(`Добавлено в очередь: ${tracksToAdd.length} тр.`, `Added to queue: ${tracksToAdd.length} ${pluralTracks(tracksToAdd.length)}`));
    },
    [notify],
  );

  const playTracksList = useCallback(
    (list: Track[], shouldShuffle = false, source?: QueueSource) => {
      if (!list.length) return;
      const ordered = shouldShuffle ? [...list].sort(() => Math.random() - 0.5) : list;
      setShuffle(shouldShuffle);
      void playTrack(ordered[0], ordered, source);
    },
    [playTrack],
  );

  const fetchCollectionTracks = useCallback(
    async (kind: 'local' | 'account', id: string, provider?: ProviderId): Promise<Track[]> => {
      if (kind === 'local') {
        const det = await api.getPlaylist(id);
        return det.tracks;
      }
      if (!provider) return [];
      const det = await api.getAccountPlaylistDetail(provider, id);
      return det.tracks;
    },
    [],
  );

  const quickPlayPlaylist = useCallback(
    async (kind: 'local' | 'account', id: string, provider?: ProviderId, shouldShuffle = false) => {
      try {
        const det =
          kind === 'local'
            ? await api.getPlaylist(id)
            : provider
            ? await api.getAccountPlaylistDetail(provider, id)
            : null;
        if (!det || !det.tracks.length) {
          notify(tr('В этом плейлисте пока нет треков', 'This playlist is empty'), 'error');
          return;
        }
        playTracksList(det.tracks, shouldShuffle, {
          kind: 'playlist',
          title: det.name,
          artist: provider ? getProviderLabel(provider) : undefined,
          id,
          provider: kind === 'account' ? provider : undefined,
        });
      } catch (e) {
        notify(e instanceof Error ? e.message : tr('Не удалось запустить плейлист', 'Could not play playlist'), 'error');
      }
    },
    [playTracksList, notify],
  );

  const quickQueuePlaylist = useCallback(
    async (kind: 'local' | 'account', id: string, provider?: ProviderId) => {
      try {
        const list = await fetchCollectionTracks(kind, id, provider);
        if (!list.length) {
          notify(tr('В этом плейлисте пока нет треков', 'This playlist is empty'), 'error');
          return;
        }
        appendTracksToQueue(list);
      } catch (e) {
        notify(e instanceof Error ? e.message : tr('Не удалось загрузить плейлист', 'Could not load playlist'), 'error');
      }
    },
    [fetchCollectionTracks, appendTracksToQueue, notify],
  );

  const quickPlayAlbum = useCallback(
    async (provider: ProviderId, albumId: string, shouldShuffle = false) => {
      try {
        const det = await api.getAlbumDetail(provider, albumId);
        if (!det.tracks.length) {
          notify(tr('В этом альбоме нет доступных треков', 'No playable tracks in this album'), 'error');
          return;
        }
        playTracksList(det.tracks, shouldShuffle, {
          kind: 'album',
          title: det.title,
          artist: det.artists.join(', ') || undefined,
          id: albumId,
          provider,
        });
      } catch (e) {
        notify(e instanceof Error ? e.message : tr('Не удалось запустить альбом', 'Could not play album'), 'error');
      }
    },
    [playTracksList, notify],
  );

  const quickQueueAlbum = useCallback(
    async (provider: ProviderId, albumId: string) => {
      try {
        const det = await api.getAlbumDetail(provider, albumId);
        if (!det.tracks.length) {
          notify(tr('В этом альбоме нет доступных треков', 'No playable tracks in this album'), 'error');
          return;
        }
        appendTracksToQueue(det.tracks);
      } catch (e) {
        notify(e instanceof Error ? e.message : tr('Не удалось загрузить альбом', 'Could not load album'), 'error');
      }
    },
    [appendTracksToQueue, notify],
  );

  const openAlbumForTrack = useCallback(
    async (track: Track) => {
      const rawAlbumId = track.album_id ?? track.extra?.album_id;
      const albumId = typeof rawAlbumId === 'string' ? rawAlbumId.trim() : '';
      if (!albumId) {
        notify(tr('Альбом этого трека недоступен', 'Album unavailable for this track'), 'error');
        return;
      }
      setPrevViewBeforeAlbum((cur) => (cur.kind === 'album' ? cur : view));
      setView({ kind: 'album', provider: track.provider, id: albumId, title: track.album || track.title });
      setResultsOpen(true);
    },
    [view, notify, setResultsOpen],
  );

  return (
    <ContextMenuProvider>
      <PlayerActionsProvider
        value={{
          playlists,
          remotePlaylists: editableRemotePlaylists,
          playNext,
          addToQueue,
          appendTracksToQueue,
          playTracksList,
          quickPlayPlaylist,
          quickQueuePlaylist,
          quickPlayAlbum,
          quickQueueAlbum,
          deletePlaylist: (id) => void handleDeletePlaylist(id),
          addTrackToPlaylist: (pid, tr) => void handleAddToPlaylist(pid, tr),
          addTrackToRemotePlaylist: (prov, pid, tr) =>
            void handleAddTrackToRemotePlaylist(prov, pid, tr),
          renameRemotePlaylist: openRenameRemotePlaylist,
          deleteRemotePlaylist: (prov, pl) => void handleDeleteRemotePlaylist(prov, pl),
          toggleLike: (tr) => void handleToggleLike(tr),
          findUncensored: (tr) => void handleFindUncensoredSingle(tr),
          openBlacklistRule: (tr) => {
            const orig = (tr.extra?.original_censored as Track | undefined) || tr;
            const repl = tr.extra?.original_censored ? tr : null;
            setBlacklistRuleTarget({ original: orig, currentReplacement: repl });
          },
          openArtistName: (name) => void openArtistByName(name),
          openAlbumForTrack: (tr) => void openAlbumForTrack(tr),
          seekMs: handleSeekMs,
          notify,
          lyricsFlags,
          requestLyricsFlags,
        }}
      >
        <PlaybackProgressProvider
          value={{
            currentTimeMs,
            durationMs,
            getLiveTimeMs: () => (engineRef.current?.hasLoaded() ? engineRef.current.getCurrentTimeMs() : currentTimeMs),
          }}
        >
        <I18nProvider language={settings.language ?? 'ru'}>
        <div
          onWheel={handleTrayWheel}
          onTouchStart={(e) => {
            if (!isTrayView || resultsOpen || mobilePlayerOpen || isOverlayView || rightTab || showSuggestions) {
              traySwipeStartYRef.current = null;
              return;
            }
            const t = e.target;
            if (t instanceof Element && t.closest('input, textarea, select, [role="slider"]')) {
              traySwipeStartYRef.current = null;
              return;
            }
            traySwipeStartYRef.current = e.touches[0].clientY;
            traySwipeStartXRef.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (traySwipeStartYRef.current === null || traySwipeStartXRef.current === null) return;
            const dy = traySwipeStartYRef.current - e.changedTouches[0].clientY;
            const dx = Math.abs(e.changedTouches[0].clientX - traySwipeStartXRef.current);
            traySwipeStartYRef.current = null;
            traySwipeStartXRef.current = null;
            if (isTrayView && !resultsOpen && !mobilePlayerOpen && !isOverlayView && dy > 55 && dy > dx * 1.4) {
              setResultsOpen(true);
            }
          }}
          className="relative h-screen w-screen overflow-hidden overscroll-none bg-canvas text-ink"
        >
      {audioNode}

      {/* Invisible edge/corner resize handles for frameless desktop window */}
      {hasWindowControls && !miniMode && !isMaximized && (
        <>
          <div onMouseDown={(e) => { if (e.button === 0) void window.pywebview?.api?.start_resize?.('top'); }} className="absolute left-2 right-2 top-0 z-50 h-1 cursor-ns-resize" />
          <div onMouseDown={(e) => { if (e.button === 0) void window.pywebview?.api?.start_resize?.('bottom'); }} className="absolute bottom-0 left-2 right-2 z-50 h-1 cursor-ns-resize" />
          <div onMouseDown={(e) => { if (e.button === 0) void window.pywebview?.api?.start_resize?.('left'); }} className="absolute bottom-2 left-0 top-2 z-50 w-1 cursor-ew-resize" />
          <div onMouseDown={(e) => { if (e.button === 0) void window.pywebview?.api?.start_resize?.('right'); }} className="absolute bottom-2 right-0 top-2 z-50 w-1 cursor-ew-resize" />
          <div onMouseDown={(e) => { if (e.button === 0) void window.pywebview?.api?.start_resize?.('top-left'); }} className="absolute left-0 top-0 z-50 h-2.5 w-2.5 cursor-nwse-resize" />
          <div onMouseDown={(e) => { if (e.button === 0) void window.pywebview?.api?.start_resize?.('top-right'); }} className="absolute right-0 top-0 z-50 h-2.5 w-2.5 cursor-nesw-resize" />
          <div onMouseDown={(e) => { if (e.button === 0) void window.pywebview?.api?.start_resize?.('bottom-left'); }} className="absolute bottom-0 left-0 z-50 h-2.5 w-2.5 cursor-nesw-resize" />
          <div onMouseDown={(e) => { if (e.button === 0) void window.pywebview?.api?.start_resize?.('bottom-right'); }} className="absolute bottom-0 right-0 z-50 h-2.5 w-2.5 cursor-nwse-resize" />
        </>
      )}

      {/* Permanent live monochrome WebGL black hole + Atlas side columns — puddle ripple runs strictly on this layer */}
      <div id="unison-puddle-surface" className="pointer-events-none absolute inset-0 z-0 bg-canvas">
        <BlackHoleCanvas
          hoverPull={false}
          engineRef={engineRef}
          isPlaying={isPlaying}
          focusLyrics={lyricsFocusMode}
          throttleBehindSheet={(isTrayView && trayStage === 2) || isOverlayView}
          paused={
            (isTrayView && trayStage > 0) ||
            isOverlayView ||
            mobilePlayerOpen ||
            quoteModalOpen ||
            blacklistRuleTarget !== null ||
            changelogOpen ||
            whatsNewOpen
          }
          darkTheme={theme === 'dark'}
          audioReactive={settings.bh_audio_reactive ?? true}
          kickIntensity={settings.bh_kick_intensity ?? 1}
          bassTremor={settings.bh_bass_tremor ?? 1}
          quality={settings.bh_quality ?? 'max'}
        />
        {!miniMode && (showEmptyHole || lyricsFocusMode) && (
          <div
            className={`pointer-events-none absolute inset-0 flex items-center transition-opacity duration-200 ${
              isOverlayView || (isTrayView && trayStage === 2) || quoteModalOpen || blacklistRuleTarget || changelogOpen || whatsNewOpen
                ? 'opacity-0'
                : 'opacity-100'
            } ${
              lyricsFocusMode
                ? 'justify-start px-0 pb-[6.75rem] pt-[3.875rem]'
                : 'justify-between gap-6 px-8 pb-[8.5rem] pt-[4.625rem]'
            }`}
          >
            <div
              className={`hidden md:flex ${
                lyricsFocusMode ? 'w-[66.666vw] shrink-0 items-center justify-center' : 'items-center justify-start'
              }`}
            >
              {(lyricsFocusMode || showHomeLyrics) && (
                <AtlasLyricsColumn
                  track={currentTrack}
                  lyrics={lyrics}
                  loading={loadingLyrics}
                  isPlaying={isPlaying}
                  switchingSource={switchingLyricsSource}
                  onSelectSource={handleSelectLyricsSource}
                  focusMode={lyricsFocusMode}
                  onToggleFocus={() => setLyricsFocusMode((v) => !v)}
                  onPlayPause={handlePlayPause}
                  onOpenArtistName={(name) => void openArtistByName(name)}
                  onOpenAlbum={(t) => void openAlbumForTrack(t)}
                  currentTimeMs={currentTimeMs}
                  durationMs={durationMs}
                  autoFollowPlain={settings.lyrics_auto_follow ?? true}
                  focusFontScale={settings.lyrics_font_scale ?? 1}
                  onOpenGeniusPaste={() => {
                    setGeniusDraft(lyrics?.source_id === 'genius' && lyrics.plain_lyrics ? lyrics.plain_lyrics : '');
                    setGeniusModal(true);
                  }}
                  onDeleteCustomLyrics={() => {
                    if (!currentTrack) return;
                    void api
                      .deleteCustomLyrics(currentTrack.provider, currentTrack.track_id)
                      .then(() => {
                        notify(tr('Текст Genius удалён', 'Genius lyrics deleted'));
                        void handleSelectLyricsSource('lrclib');
                      })
                      .catch(() => notify(tr('Не удалось удалить текст', 'Could not delete lyrics'), 'error'));
                  }}
                  onOpenQuoteCard={() => setQuoteModalOpen(true)}
                  onSeekMs={handleSeekMs}
                />
              )}
            </div>
            <div
              className={`hidden transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] md:block ${
                lyricsFocusMode ? 'pointer-events-none translate-x-10 opacity-0' : 'translate-x-0 opacity-100'
              }`}
            >
              {!rightTab && (
                <AtlasQueueColumn
                  queue={queue}
                  currentTrack={currentTrack}
                  queueSource={queueSource}
                  queueEpoch={queueEpoch}
                  lyricsFlags={lyricsFlags}
                  onRequestLyricsFlags={requestLyricsFlags}
                  onPlayTrack={(t, list) => void playTrack(t, list)}
                  onOpenQueue={() => navigate({ kind: 'queue' })}
                />
              )}
            </div>
          </div>
        )}
      </div>

      {miniMode ? (
        <MiniPlayer
          track={currentTrack}
          isPlaying={isPlaying}
          currentTimeMs={currentTimeMs}
          durationMs={durationMs}
          onPlayPause={handlePlayPause}
          onPrev={handlePrev}
          onNext={handleNext}
          onSeekMs={handleSeekMs}
          onExpand={() => void toggleMini()}
        />
      ) : (
        <div className="pointer-events-none relative z-10 flex h-full flex-col overflow-hidden">
          {/* Floating Minimal "Orbital" Top Bar (also serves as frameless drag region) */}
          <header
            onMouseDown={handleHeaderMouseDown}
            className="pointer-events-auto relative z-30 grid shrink-0 select-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-3 pb-2 pt-3 md:grid-cols-[1fr_minmax(13.75rem,23.75rem)_1fr] md:gap-4 md:px-5 md:pt-3.5"
          >
            {((isTrayView && trayStage > 0) || isOverlayView) && (
              <div
                className="mobile-header-glass pointer-events-none absolute inset-0 -z-10 md:hidden"
                aria-hidden="true"
              />
            )}
            {/* Left: Brand */}
            <div className="flex shrink-0 items-center justify-start">
              <button
                type="button"
                onClick={toggleThemeWithWave}
                className="glass-pill flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-1 text-[0.75rem] font-extrabold uppercase tracking-[0.18em] transition hover:opacity-70 md:gap-2.5 md:text-[0.8125rem] md:tracking-[0.22em]"
                aria-label={theme === 'dark' ? tr('Включить светлую тему', 'Switch to light theme') : tr('Включить тёмную тему', 'Switch to dark theme')}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-ink" />
                <span>Unison</span>
              </button>
            </div>

            {/* Center: Single Morphing Frosted Search Capsule */}
            <div ref={searchBoxRef} className={`relative h-9 w-full min-w-0 ${lyricsFocusMode && trayStage === 0 ? 'tv-focus-scrim' : ''}`}>
              {(() => {
                const hasSuggestions = Boolean(
                  showSuggestions &&
                    suggestions &&
                    query.trim().length >= 2 &&
                    ((suggestions.suggestions?.length ?? 0) > 0 ||
                      (suggestions.artists?.length ?? 0) > 0 ||
                      Boolean(suggestions.best_track)),
                );
                const searchActive = searchFocused || hasSuggestions;
                let animIdx = 0;

                return (
                  <>
                  {searchActive && (
                    <div
                      onClick={() => {
                        setShowSuggestions(false);
                        setSearchFocused(false);
                        searchInputRef.current?.blur();
                      }}
                      className="mobile-search-scrim md:hidden"
                      aria-hidden="true"
                    />
                  )}
                  <div
                    className={`search-morph mobile-glass-search absolute left-0 right-0 top-0 z-40 overflow-hidden rounded-[1.25rem] ${
                      searchActive ? 'is-active' : ''
                    }`}
                  >
                    <div
                      onClick={() => searchInputRef.current?.focus()}
                      className="relative flex h-9 w-full cursor-text items-center"
                    >
                      <Search
                        className={`pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 transition-colors duration-200 ${
                          searchActive ? 'text-ink/70' : 'text-ink/45'
                        }`}
                      />
                      <input
                        ref={searchInputRef}
                        value={query}
                        onFocus={() => {
                          setSearchFocused(true);
                          setShowSuggestions(true);
                        }}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setSearchFocused(true);
                          setShowSuggestions(true);
                        }}
                        onKeyDown={(e) => {
                          const list = (suggestions?.suggestions ?? []).slice(0, 5);
                          if (e.key === 'ArrowDown' && list.length) {
                            e.preventDefault();
                            setSuggestIdx((i) => (i + 1) % list.length);
                          } else if (e.key === 'ArrowUp' && list.length) {
                            e.preventDefault();
                            setSuggestIdx((i) => (i <= 0 ? list.length - 1 : i - 1));
                          } else if (e.key === 'Escape') {
                            setShowSuggestions(false);
                            setSearchFocused(false);
                            searchInputRef.current?.blur();
                          } else if (e.key === 'Enter') {
                            const pick = suggestIdx >= 0 && list[suggestIdx] ? list[suggestIdx] : undefined;
                            void handleSearch(pick);
                          }
                        }}
                        placeholder={
                          searchFocused
                            ? ''
                            : typeof window !== 'undefined' && window.innerWidth <= 768
                            ? tr('Поиск…', 'Search…')
                            : tr('Поиск треков и артистов…', 'Search tracks and artists…')
                        }
                        className="w-full select-text bg-transparent px-9 text-center text-[0.8125rem] text-ink placeholder:text-ink/40 focus:outline-none"
                      />
                      {searching && !query && (
                        <span className="pointer-events-none absolute right-3 top-1/2 flex -translate-y-1/2 items-center justify-center">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-ink/45" />
                        </span>
                      )}
                      {searching && query && (
                        <span className="pointer-events-none absolute right-8 top-1/2 flex -translate-y-1/2 items-center justify-center">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-ink/45" />
                        </span>
                      )}
                      <button
                        type="button"
                        data-no-drag
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          suggestAbortRef.current?.abort();
                          if (query.length > 0) {
                            setQuery('');
                            setSuggestions(null);
                            setSuggestIdx(-1);
                            setSearchFocused(true);
                            setShowSuggestions(false);
                            searchInputRef.current?.focus();
                          } else {
                            setSearchFocused(false);
                            setShowSuggestions(false);
                            searchInputRef.current?.blur();
                          }
                        }}
                        aria-label={query.length > 0 ? tr('Очистить поиск', 'Clear search') : tr('Закрыть поиск', 'Close search')}
                        className={`absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-ink/55 transition-all duration-200 hover:bg-ink/[0.08] hover:text-ink md:h-5 md:w-5 ${
                          query.length > 0 || searchActive
                            ? 'pointer-events-auto scale-100 opacity-100'
                            : 'pointer-events-none scale-75 opacity-0'
                        }`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className={`search-expand ${hasSuggestions ? 'is-open' : ''}`}>
                      <div className="search-expand-inner">
                        {suggestions &&
                          query.trim().length >= 2 &&
                          ((suggestions.suggestions?.length ?? 0) > 0 ||
                            (suggestions.artists?.length ?? 0) > 0 ||
                            Boolean(suggestions.best_track)) && (
                          <div className="border-t border-ink/[0.08]">
                            {(suggestions.artists ?? []).slice(0, 1).map((a) => {
                              const delay = 65 + animIdx++ * 42;
                              return (
                                <button
                                  key={`a-${query.trim()}-${a.provider}:${a.artist_id}`}
                                  onClick={() => {
                                    setSearchFocused(false);
                                    void openArtist(a);
                                  }}
                                  style={{ animationDelay: `${delay}ms` }}
                                  className="suggest-item-in flex w-full items-center gap-3 border-b border-ink/[0.06] px-3.5 py-2.5 text-left transition hover:bg-ink/[0.05]"
                                >
                                  <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-ink/[0.07]">
                                    {a.avatar_url ? (
                                      <img src={a.avatar_url} alt="" className="h-full w-full object-cover grayscale-[25%]" />
                                    ) : (
                                      <div className="flex h-full w-full items-center justify-center text-ink/40">
                                        <UserRound className="h-4 w-4" />
                                      </div>
                                    )}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-sm font-semibold">{a.name}</div>
                                    <div className="text-[0.6875rem] text-ink/50">{tr('Исполнитель • карточка', 'Artist • profile')}</div>
                                  </div>
                                  <ProviderBadge provider={a.provider} compact />
                                </button>
                              );
                            })}

                            {suggestions.best_track && (() => {
                              const delay = 65 + animIdx++ * 42;
                              const bt = suggestions.best_track;
                              return (
                                <button
                                  key={`bt-${query.trim()}-${trackUid(bt)}`}
                                  onClick={() => {
                                    setShowSuggestions(false);
                                    setSearchFocused(false);
                                    void playTrack(bt, [bt]);
                                  }}
                                  style={{ animationDelay: `${delay}ms` }}
                                  className="suggest-item-in flex w-full items-center gap-3 border-b border-ink/[0.06] px-3.5 py-2 text-left transition hover:bg-ink/[0.05]"
                                >
                                  <div className="h-8 w-8 shrink-0 overflow-hidden rounded-md bg-ink/[0.07]">
                                    {bt.artwork_url && (
                                      <img src={bt.artwork_url} alt="" className="h-full w-full object-cover grayscale-[20%]" />
                                    )}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-[0.8125rem] font-semibold">{bt.title}</div>
                                    <div className="truncate text-[0.6875rem] text-ink/55">
                                      {bt.artists.join(', ')}
                                    </div>
                                  </div>
                                  <span className="text-[0.6875rem] font-medium text-ink/50">{tr('Играть', 'Play')}</span>
                                </button>
                              );
                            })()}

                            <div className="py-1.5">
                              {(suggestions.suggestions ?? []).slice(0, 5).map((s, i) => {
                                const delay = 65 + animIdx++ * 42;
                                return (
                                  <button
                                    key={`s-${query.trim()}-${s}`}
                                    onClick={() => void handleSearch(s)}
                                    style={{ animationDelay: `${delay}ms` }}
                                    className={`suggest-item-in flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] transition ${
                                      i === suggestIdx ? 'bg-ink text-canvas' : 'text-ink/80 hover:bg-ink/[0.05]'
                                    }`}
                                  >
                                    <Search className="h-3.5 w-3.5 shrink-0 opacity-45" />
                                    <span className="truncate">{s}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  </>
                );
              })()}
            </div>

            {/* Right: Icon-only Navigation (Library lives in bottom scroll-up sheet) + Window Controls */}
            {(() => {
              const overBlackRim = lyricsFocusMode && theme === 'light';
              return (
                <nav className="flex shrink-0 items-center justify-end gap-2">
                  <div className="glass-pill flex h-9 items-center gap-1 rounded-full">
                    <NavIconButton
                      active={view.kind === 'stats'}
                      inverted={overBlackRim}
                      icon={<BarChart3 className="h-[1.0625rem] w-[1.0625rem]" />}
                      title={tr('Статистика прослушиваний', 'Listening stats')}
                      toggleKey="stats"
                      onClick={() => toggleOverlayView('stats')}
                    />
                    <NavIconButton
                      active={view.kind === 'settings' || view.kind === 'accounts'}
                      inverted={overBlackRim}
                      icon={<Settings className="h-[1.0625rem] w-[1.0625rem]" />}
                      title={tr('Настройки и аккаунты', 'Settings & accounts')}
                      toggleKey="settings"
                      onClick={() => {
                        setSettingsSection('appearance');
                        toggleOverlayView('settings');
                      }}
                    />
                  </div>

                  {hasWindowControls && (
                    <div
                      data-no-drag
                      onMouseDown={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      className="glass-pill ml-1 flex h-9 items-center gap-0.5 rounded-full"
                    >
                      <button
                        onClick={handleMinimizeWindow}
                        className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                          overBlackRim
                            ? 'text-[#f7f6f3]/75 hover:bg-white/15 hover:text-[#f7f6f3]'
                            : 'text-ink/65 hover:bg-ink/[0.08] hover:text-ink'
                        }`}
                        aria-label={tr('Свернуть', 'Minimize')}
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => void handleToggleMaximize()}
                        className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                          overBlackRim
                            ? 'text-[#f7f6f3]/75 hover:bg-white/15 hover:text-[#f7f6f3]'
                            : 'text-ink/65 hover:bg-ink/[0.08] hover:text-ink'
                        }`}
                        aria-label={isMaximized ? tr('Восстановить', 'Restore') : tr('Развернуть', 'Maximize')}
                      >
                        {isMaximized ? (
                          <Copy className="h-3 w-3 -scale-x-100" />
                        ) : (
                          <Square className="h-3 w-3" />
                        )}
                      </button>
                      <button
                        onClick={handleCloseWindow}
                        className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                          overBlackRim
                            ? 'text-[#f7f6f3]/75 hover:bg-[#f7f6f3] hover:text-[#0a0a0c]'
                            : 'text-ink/65 hover:bg-ink hover:text-canvas'
                        }`}
                        aria-label={tr('Закрыть', 'Close')}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </nav>
              );
            })()}
          </header>

          {/* Middle Layer + Unified 3-Stage Sliding Player/Library/Results Tray */}
          <div className="relative min-h-0 flex-1 overflow-clip">
            {/* Main Content */}
            <main
              onClick={(e) => {
                const target = e.target;
                if (!(target instanceof Element)) return;
                if (
                  isOverlayView &&
                  !target.closest('.frosted-window, .surface-popover, button, input, select, textarea, a')
                ) {
                  setView({ kind: 'search' });
                } else if (
                  isTrayView &&
                  resultsOpen &&
                  !target.closest('.player-tray-sheet, .frosted-window, .surface-popover, button, input, select, textarea, a')
                ) {
                  setResultsOpen(false);
                }
              }}
              className={`h-full overflow-y-auto px-5 pt-3 ${
                isOverlayView ? 'relative z-40 flex items-center justify-center pb-6 pt-4' : 'pb-32'
              } ${isOverlayView || resultsOpen ? 'pointer-events-auto' : 'pointer-events-none'}`}
            >
              {(
                <>
                  {view.kind === 'stats' && (
                    <div
                      key="overlay-stats"
                      data-tv-scope="overlay"
                      className="absolute inset-0 z-40 h-full w-full md:static md:view-enter md:h-[min(calc(100vh-7.5rem),42rem)] md:w-full"
                    >
                      <StatsView
                        onPlayTrack={(tr, list) => {
                          setView({ kind: 'search' });
                          void playTrack(tr, list);
                        }}
                        onOpenArtistName={(name) => void openArtistByName(name)}
                        onClose={() => setView({ kind: 'search' })}
                      />
                    </div>
                  )}

                  {(view.kind === 'settings' || view.kind === 'accounts') && (
                    <div
                      key="overlay-settings"
                      data-tv-scope="overlay"
                      className="absolute inset-0 z-40 h-full w-full md:static md:h-auto md:w-full md:view-enter"
                    >
                      <SettingsView
                        settings={settings}
                        initialSection={view.kind === 'accounts' ? 'accounts' : settingsSection}
                        theme={theme}
                        showHomeLyrics={showHomeLyrics}
                        providers={providers}
                        onChange={updateSettings}
                        onToggleTheme={toggleThemeWithWave}
                        onToggleHomeLyrics={setShowHomeLyrics}
                        onReplaySplash={() => {
                          setView({ kind: 'search' });
                          setSplashKey((k) => (k ?? 0) + 1);
                        }}
                        onOpenEq={() => {
                          setView({ kind: 'search' });
                          setRightTab('eq');
                        }}
                        onRefreshProviders={refreshProviders}
                        onClose={() => setView({ kind: 'search' })}
                        onOpenAccountPlaylist={(provider, pl) => {
                          accPlaylistOriginRef.current = 'accounts';
                          navigate({ kind: 'account_playlist', provider, id: pl.id, name: pl.name });
                        }}
                        onSyncAccountPlaylist={handleSyncAccountPlaylist}
                        sleepTimerMode={sleepTimerMode}
                        sleepRemainingSec={sleepRemainingSec}
                        onSetSleepTimer={setSleepTimer}
                        updateInfo={updateInfo}
                        checkingUpdate={checkingUpdate}
                        onCheckUpdate={() => void checkForAppUpdate(true)}
                        onInstallUpdate={startAppUpdate}
                        onOpenChangelog={() => setChangelogOpen(true)}
                        notify={notify}
                      />
                    </div>
                  )}
                </>
              )}
            </main>

            {/* Interactive in-core orbital recommendation launcher (above <main>, below header/drawers/tray) */}
            {showEmptyHole &&
              trayStage === 0 &&
              !(
                showSuggestions &&
                suggestions &&
                query.trim().length >= 2 &&
                ((suggestions.suggestions?.length ?? 0) > 0 ||
                  (suggestions.artists?.length ?? 0) > 0 ||
                  Boolean(suggestions.best_track))
              ) &&
              !rightTab &&
              !newPlModal &&
              !renameTarget &&
              !lyricsFocusMode && (
                <BlackHoleLauncher
                  selectedSource={waveSelectedSource}
                  activeWaveSource={activeWaveSource}
                  connectedProviders={connectedProviders}
                  hasTrack={Boolean(currentTrack)}
                  isPlaying={isPlaying}
                  loading={loadingWave}
                  onSelectSource={setWaveSelectedSource}
                  onLaunch={(src) => void launchWave(src)}
                  onPlayPause={handlePlayPause}
                  onHoverChange={onCoreHoverRef.current}
                />
              )}

            {/* In Lyrics Focus Mode: click anywhere on the towering right-side black hole to fly back out */}
            {!miniMode && showEmptyHole && lyricsFocusMode && trayStage === 0 && (
              <button
                type="button"
                onClick={() => setLyricsFocusMode(false)}
                aria-label={tr('Вернуться к обычному виду', 'Back to default view')}
                className="pointer-events-auto fixed bottom-[6.5rem] right-0 top-[4rem] z-10 w-[34vw] cursor-pointer bg-transparent focus:outline-none"
              />
            )}

            {/* Floating EQ console (centered strictly above PlayerBar, z-30) — smooth slow fade/lift open & close */}
            {(!isAndroidRuntime() || isTvRuntime() || rightTab === 'eq') && (
            <aside
              ref={rightTab === 'eq' ? rightDrawerRef : undefined}
              data-tv-scope="drawer"
              aria-hidden={rightTab !== 'eq'}
              className={`eq-console frosted-window absolute bottom-[7.5rem] left-1/2 z-30 w-[min(calc(100%-2rem),49rem)] overflow-hidden rounded-2xl ${
                rightTab === 'eq'
                  ? 'pointer-events-auto -translate-x-1/2 translate-y-0 scale-100 opacity-100'
                  : 'pointer-events-none -translate-x-1/2 translate-y-4 scale-[0.975] opacity-0'
              }`}
            >
              <EqPanel
                enabled={settings.eq_enabled}
                preset={settings.eq_preset}
                gains={settings.eq_gains}
                preampDb={settings.preamp_db}
                balance={settings.balance}
                presets={eqPresets}
                isPlaying={isPlaying && rightTab === 'eq'}
                engineRef={engineRef}
                onChange={updateSettings}
                onClose={() => setRightTab(null)}
              />
            </aside>
            )}
            {/* Floating Lyrics drawer — smooth slow slide open & close */}
            <aside
              ref={rightTab === 'lyrics' ? rightDrawerRef : undefined}
              data-tv-scope="drawer"
              aria-hidden={rightTab !== 'lyrics'}
              className={`lyrics-drawer frosted-window absolute bottom-[7.5rem] right-4 top-2 z-30 flex w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl ${
                rightTab === 'lyrics'
                  ? 'pointer-events-auto translate-x-0 opacity-100'
                  : 'pointer-events-none translate-x-7 opacity-0'
              }`}
            >
              <div className="flex h-11 shrink-0 items-center justify-between border-b border-ink/[0.08] px-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-ink/80">
                  <Mic2 className="h-3.5 w-3.5" />
                  <span>{tr('Текст', 'Lyrics')}</span>
                </div>
                <button
                  type="button"
                  tabIndex={rightTab === 'lyrics' ? 0 : -1}
                  onClick={() => setRightTab(null)}
                  className="rounded-full p-1 text-ink/45 transition hover:bg-ink/10 hover:text-ink"
                  aria-label={tr('Закрыть панель', 'Close panel')}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                <LyricsPanel
                  lyrics={lyrics}
                  loading={loadingLyrics}
                  active={rightTab === 'lyrics'}
                  switchingSource={switchingLyricsSource}
                  onSelectSource={handleSelectLyricsSource}
                  currentTimeMs={currentTimeMs}
                  onSeekMs={handleSeekMs}
                />
              </div>
            </aside>
            {/* Unified 3-Stage Sliding Player + Library/Results/Artist/Playlist Tray */}
            <div
              className={`player-tray pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col ${
                isTrayView && trayStage === 1 ? 'stage-1' : isTrayView && trayStage === 2 ? 'stage-2' : ''
              } ${isOverlayView ? 'max-md:pointer-events-none max-md:opacity-0' : ''}`}
            >
              {/* Top 104px Dock: Hairline Timeline + Centered PlayerBar + Handle underneath */}
              <div className={`player-tray-dock flex h-[6.5rem] shrink-0 flex-col justify-end ${lyricsFocusMode && trayStage === 0 ? 'tv-focus-scrim-wrap' : ''}`}>
                <div className={lyricsFocusMode && trayStage === 0 ? 'tv-focus-scrim mx-auto w-full max-w-4xl py-1' : ''}>
                <PlayerBar
                  track={currentTrack}
                  isPlaying={isPlaying}
                  isBuffering={isBuffering}
                  currentTimeMs={currentTimeMs}
                  durationMs={durationMs}
                  volume={settings.volume}
                  shuffle={shuffle}
                  repeat={repeat}
                  liked={currentTrack ? likedSet.has(trackUid(currentTrack)) : false}
                  hasLyrics={Boolean(currentTrack && lyrics?.found)}
                  lyricsLoading={loadingLyrics}
                  lyricsActive={
                    Boolean(currentTrack && lyrics?.found) &&
                    (showEmptyHole && !resultsOpen ? showHomeLyrics : rightTab === 'lyrics')
                  }
                  eqActive={rightTab === 'eq'}
                  blacklistActive={Boolean(settings.auto_replace_censored)}
                  blacklistBusy={blacklistBusy}
                  isUncensored={Boolean(currentTrack?.extra?.original_censored)}
                  shieldBusy={shieldBusy}
                  onPlayPause={handlePlayPause}
                  onPrev={handlePrev}
                  onNext={handleNext}
                  onSeekMs={handleSeekMs}
                  onVolume={(v) => updateSettings({ volume: v })}
                  onToggleShuffle={() => setShuffle((s) => !s)}
                  onToggleRepeat={() => setRepeat((r) => !r)}
                  onToggleLike={() => currentTrack && void handleToggleLike(currentTrack)}
                  onToggleLyrics={() => {
                    if (resultsOpen) setResultsOpen(false);
                    if (showEmptyHole) {
                      setShowHomeLyrics((v) => !v);
                    } else {
                      setRightTab((cur) => (cur === 'lyrics' ? null : 'lyrics'));
                    }
                  }}
                  onToggleEq={() => {
                    if (resultsOpen) setResultsOpen(false);
                    setRightTab((cur) => (cur === 'eq' ? null : 'eq'));
                  }}
                  onToggleBlacklist={handleToggleBlacklist}
                  onToggleShield={() => void handleToggleCurrentShield()}
                  onOpenShieldRules={() => {
                    if (!currentTrack) return;
                    const orig = (currentTrack.extra?.original_censored as Track | undefined) || currentTrack;
                    const repl = currentTrack.extra?.original_censored ? currentTrack : null;
                    setBlacklistRuleTarget({ original: orig, currentReplacement: repl });
                  }}
                  sleepTimerMode={sleepTimerMode}
                  sleepRemainingSec={sleepRemainingSec}
                  onSetSleepTimer={setSleepTimer}
                  onOpenArtistName={(n) => void openArtistByName(n)}
                  onOpenMobilePlayer={() => setMobilePlayerOpen(true)}
                  popoverDown={isTrayView && resultsOpen}
                />
                </div>

                <div className="pointer-events-auto mt-1 flex h-7 shrink-0 items-center justify-center pb-1">
                  {isTrayView ? (
                    <button
                      type="button"
                      onClick={() => setResultsOpen((v) => !v)}
                      className="relative inline-flex max-w-xs items-center justify-center text-[0.6875rem] font-medium text-ink/45 transition hover:text-ink"
                      aria-label={resultsOpen ? tr('Свернуть вниз (скролл вверх или Escape)', 'Collapse (scroll up or Escape)') : tr('Прокрутите вниз или нажмите, чтобы открыть', 'Scroll down or click to open')}
                    >
                      {resultsOpen ? (
                        <ChevronDown className="absolute right-full mr-1 h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ChevronUp className="absolute right-full mr-1 h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="truncate">{resultsOpen ? tr('Скрыть', 'Hide') : trayTriggerLabel}</span>
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Frosted Library / Search Results / Artist / Playlist Sheet filling all the way to the bottom */}
              <div
                ref={resultsSheetRef}
                data-tv-scope="sheet"
                data-tv-open={isTrayView && trayStage === 2 ? 'true' : 'false'}
                onTouchStart={(e) => {
                  const t = e.target;
                  if (e.currentTarget.scrollTop <= 2) {
                    sheetSwipeStartYRef.current = e.touches[0].clientY;
                  } else {
                    sheetSwipeStartYRef.current = null;
                  }
                  const canSwipeBack =
                    typeof window !== 'undefined' &&
                    window.innerWidth <= 768 &&
                    (isSubViewInTray || sheetTab === 'search') &&
                    !(t instanceof Element && t.closest('.overflow-x-auto, input, textarea, [data-ctx-menu-panel]'));
                  if (canSwipeBack) {
                    sheetBackSwipeRef.current = {
                      x: e.touches[0].clientX,
                      y: e.touches[0].clientY,
                      ts: performance.now(),
                      axis: 'none',
                    };
                  } else {
                    sheetBackSwipeRef.current = null;
                  }
                }}
                onTouchMove={(e) => {
                  const s = sheetBackSwipeRef.current;
                  if (!s) return;
                  const dx = e.touches[0].clientX - s.x;
                  const dy = e.touches[0].clientY - s.y;
                  if (s.axis === 'none' && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
                    if (dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.35) {
                      s.axis = 'h';
                      sheetSwipeStartYRef.current = null;
                    } else {
                      s.axis = 'v';
                    }
                  }
                  if (s.axis === 'h' && dx > 0) {
                    setSheetBackDragging(true);
                    setSheetBackDragX(Math.min(dx, window.innerWidth));
                  }
                }}
                onTouchEnd={(e) => {
                  const s = sheetBackSwipeRef.current;
                  sheetBackSwipeRef.current = null;
                  if (s && s.axis === 'h') {
                    const dx = e.changedTouches[0].clientX - s.x;
                    const dt = Math.max(1, performance.now() - s.ts);
                    const vx = dx / dt;
                    setSheetBackDragging(false);
                    setSheetBackDragX(0);
                    if (dx > 85 || (dx > 40 && vx > 0.45)) {
                      if (view.kind === 'artist') {
                        const prev = prevViewBeforeArtist;
                        if (prev.kind === 'artist' || prev.kind === 'accounts' || prev.kind === 'import' || prev.kind === 'settings') {
                          returnToSheetRoot(sheetTab);
                        } else {
                          setView(prev);
                        }
                      } else if (view.kind === 'album') {
                        const prev = prevViewBeforeAlbum;
                        if (prev.kind === 'album' || prev.kind === 'accounts' || prev.kind === 'import' || prev.kind === 'settings') {
                          returnToSheetRoot(sheetTab);
                        } else {
                          setView(prev);
                        }
                      } else if (view.kind === 'account_playlist' && accPlaylistOriginRef.current === 'accounts') {
                        navigate({ kind: 'accounts' });
                      } else {
                        returnToSheetRoot('library');
                      }
                    }
                    sheetSwipeStartYRef.current = null;
                    return;
                  }
                  setSheetBackDragging(false);
                  setSheetBackDragX(0);
                  if (sheetSwipeStartYRef.current !== null && e.currentTarget.scrollTop <= 2) {
                    const dy = e.changedTouches[0].clientY - sheetSwipeStartYRef.current;
                    if (dy > 80) setResultsOpen(false);
                  }
                  sheetSwipeStartYRef.current = null;
                }}
                onTouchCancel={() => {
                  sheetBackSwipeRef.current = null;
                  sheetSwipeStartYRef.current = null;
                  setSheetBackDragging(false);
                  setSheetBackDragX(0);
                }}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (trayStage !== 2) {
                    if (el.scrollTop !== savedSheetScrollTopRef.current) {
                      el.scrollTop = savedSheetScrollTopRef.current;
                    }
                    return;
                  }
                  savedSheetScrollTopRef.current = el.scrollTop;
                  const scrolled = el.scrollTop > 180;
                  setSheetScrolledDown((cur) => (cur === scrolled ? cur : scrolled));
                  if (isSubViewInTray || sheetTab !== 'search') return;
                  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 180) {
                    void loadMoreSearchResults();
                  }
                }}
                className={`player-tray-sheet frosted-window mx-auto min-h-0 flex-1 w-[min(calc(100%-2rem),65rem)] border-b-0 pb-12 ${
                  isTrayView && trayStage === 2
                    ? 'pointer-events-auto rounded-t-2xl'
                    : isTrayView && trayStage === 1
                    ? 'pointer-events-auto rounded-t-3xl'
                    : 'pointer-events-none rounded-t-3xl'
                }`}
              >
                {/* Sticky Sheet Header (desktop only — on mobile tabs live in the bottom capsule) */}
                <div className="sticky top-0 z-10 hidden border-b border-ink/[0.08] bg-canvas/75 px-6 pb-3 pt-3 backdrop-blur-xl md:block">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => returnToSheetRoot('library')}
                        className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                          !isSubViewInTray && sheetTab === 'library'
                            ? 'bg-ink text-canvas'
                            : 'text-ink/55 hover:bg-ink/[0.06] hover:text-ink'
                        }`}
                      >
                        {tr('Медиатека', 'Library')}
                      </button>
                      {hasSearchResults && (
                        <button
                          type="button"
                          onClick={() => returnToSheetRoot('search')}
                          className={`max-w-[16.25rem] shrink-0 truncate rounded-full px-3 py-1 text-xs font-semibold transition ${
                            !isSubViewInTray && sheetTab === 'search'
                              ? 'bg-ink text-canvas'
                              : 'text-ink/55 hover:bg-ink/[0.06] hover:text-ink'
                          }`}
                        >
                          {tr('Результаты', 'Results')}: «{lastSearchedQuery}»
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {view.kind === 'artist' && (
                        <>
                          {SEARCH_PROVIDERS.map((pid) => {
                            const active = activeArtistProvider === pid;
                            const isLoading = switchingArtistProvider === pid;
                            const label = getProviderLabel(pid);
                            const tooltip = isLoading
                              ? tr(`Загружаем карточку (${label})…`, `Loading artist (${label})…`)
                              : tr(`Карточка артиста: ${label}`, `Artist profile: ${label}`);
                            return (
                              <button
                                key={pid}
                                type="button"
                                onClick={() => void switchArtistPlatform(pid)}
                                disabled={Boolean(switchingArtistProvider && !isLoading)}
                                aria-pressed={active}
                                aria-label={tooltip}
                                className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition disabled:opacity-40 ${
                                  active
                                    ? 'bg-ink text-canvas'
                                    : 'text-ink/45 hover:bg-ink/[0.06] hover:text-ink/80'
                                }`}
                              >
                                {isLoading ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ProviderIcon provider={pid} className="h-3.5 w-3.5 shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </>
                      )}

                      {!isSubViewInTray && sheetTab === 'search' && (
                        <>
                          {SEARCH_PROVIDERS.map((pid) => {
                            const on = enabledProviders.includes(pid);
                            const meta = searchMeta.find((m) => m.provider === pid);
                            const isPending = pendingProviders.includes(pid);
                            const cnt = meta?.tracks.length ?? 0;
                            const label = getProviderLabel(pid);
                            const tooltip = isPending
                              ? `${label} — ${tr('поиск…', 'searching…')}`
                              : meta?.error
                              ? `${label} (${cnt}) — ${meta.error}`
                              : meta
                              ? `${label} (${cnt})`
                              : `${label} — ${tr('нажмите, чтобы включить поиск', 'click to enable search')}`;
                            return (
                              <button
                                key={pid}
                                type="button"
                                onClick={() => toggleSearchProvider(pid)}
                                aria-pressed={on}
                                aria-label={tooltip}
                                className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${
                                  on
                                    ? 'bg-ink text-canvas'
                                    : 'text-ink/45 hover:bg-ink/[0.06] hover:text-ink/80'
                                }`}
                              >
                                {isPending ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ProviderIcon provider={pid} className="h-3.5 w-3.5 shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </>
                      )}
                      {isTvRuntime() && (
                        <button
                          type="button"
                          onClick={() => setResultsOpen(false)}
                          aria-label={tr('Закрыть медиатеку', 'Close library')}
                          data-tv-role="close"
                          className="ml-2 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink/75 transition hover:bg-ink hover:text-canvas"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Sheet Body */}
                <div
                  key={
                    view.kind === 'artist'
                      ? `artist:${activeArtistProvider}:${activeArtist?.artist_id ?? 'loading'}`
                      : view.kind === 'album'
                      ? `album:${view.provider}:${view.id}`
                      : view.kind === 'playlist'
                      ? `playlist:${view.id}`
                      : view.kind === 'account_playlist'
                      ? `accpl:${view.provider}:${view.id}`
                      : view.kind === 'liked' || view.kind === 'history' || view.kind === 'queue'
                      ? view.kind
                      : `root:${sheetTab}`
                  }
                  className="view-enter"
                  style={
                    sheetBackDragX > 0 || sheetBackDragging
                      ? {
                          transform: `translate3d(${sheetBackDragX}px, 0, 0)`,
                          opacity: Math.max(0.45, 1 - sheetBackDragX / (window.innerWidth * 1.1)),
                          transition: sheetBackDragging ? 'none' : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease',
                          willChange: 'transform',
                        }
                      : undefined
                  }
                >
                {view.kind === 'artist' ? (
                  <div className="px-3.5 py-3 md:px-6 md:py-4">
                    <ArtistView
                      artist={activeArtist}
                      loading={loadingArtist}
                      currentTrack={currentTrack}
                      isPlaying={isPlaying}
                      likedSet={likedSet}
                      playlists={playlists}
                      onBack={() => {
                        const prev = prevViewBeforeArtist;
                        if (prev.kind === 'artist' || prev.kind === 'accounts' || prev.kind === 'import' || prev.kind === 'settings') {
                          returnToSheetRoot(sheetTab);
                        } else {
                          setView(prev);
                        }
                      }}
                      onPlay={(t, list) =>
                        void playTrack(
                          t,
                          list,
                          activeArtist
                            ? { kind: 'artist', title: activeArtist.name }
                            : undefined,
                        )
                      }
                      onToggleLike={handleToggleLike}
                      onAddToPlaylist={handleAddToPlaylist}
                      onFindUncensored={handleFindUncensoredSingle}
                      onOpenArtist={(a) => void openArtist(a)}
                      onOpenArtistName={(n) => void openArtistByName(n)}
                      onClose={() => setResultsOpen(false)}
                      notify={notify}
                    />
                  </div>
                ) : view.kind === 'album' ? (
                  <div className="px-3.5 py-3 md:divide-y md:divide-ink/[0.08] md:px-6 md:py-4">
                    {/* Mobile 1:1 Yandex Music full-bleed album hero */}
                    <div className="mb-3 md:hidden">
                      <div className="relative -mx-3.5 -mt-3 aspect-[1/0.98] max-h-[24rem] overflow-hidden bg-ink/[0.08]">
                        {activeAlbum?.cover_url ? (
                          <img
                            src={activeAlbum.cover_url}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-ink/25">
                            <Disc3 className="h-24 w-24" />
                          </div>
                        )}
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas via-black/40 to-black/35" />
                        <button
                          type="button"
                          onClick={() => {
                            const prev = prevViewBeforeAlbum;
                            if (prev.kind === 'album' || prev.kind === 'accounts' || prev.kind === 'import' || prev.kind === 'settings') {
                              returnToSheetRoot(sheetTab);
                            } else {
                              setView(prev);
                            }
                          }}
                          className="absolute left-3.5 top-3.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition active:scale-90"
                          aria-label={tr('Назад', 'Back')}
                        >
                          <ArrowLeft className="h-5 w-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setResultsOpen(false)}
                          aria-label={tr('Закрыть медиатеку', 'Close library')}
                          className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/35 text-white/90 backdrop-blur-md transition active:scale-90 md:hidden"
                        >
                          <X strokeWidth={1.6} className="h-4 w-4" />
                        </button>
                        <div className="absolute inset-x-0 bottom-0 px-4 pb-3">
                          <div className="text-[0.65rem] font-bold uppercase tracking-[0.18em] text-white/65">
                            {tr('Альбом', 'Album')}
                            {activeAlbum?.year ? ` · ${activeAlbum.year}` : ''}
                          </div>
                          <h2 className="mt-1 line-clamp-2 text-[1.9rem] font-black leading-[1.08] tracking-tight text-white drop-shadow">
                            {activeAlbum?.title || view.title || tr('Альбом', 'Album')}
                          </h2>
                          {activeAlbum && (
                            <p className="mt-1.5 truncate text-sm font-medium text-white/80">
                              {activeAlbum.artists.join(', ')}
                              {` · ${activeAlbum.tracks.length} ${pluralTracks(activeAlbum.tracks.length)}`}
                            </p>
                          )}
                        </div>
                      </div>

                      {activeAlbum && activeAlbum.tracks.length > 0 && (
                        <div className="mt-3 flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              void playTrack(activeAlbum.tracks[0], activeAlbum.tracks, {
                                kind: 'album',
                                title: activeAlbum.title,
                                artist: activeAlbum.artists.join(', ') || undefined,
                                id: activeAlbum.album_id,
                                provider: activeAlbum.provider,
                              })
                            }
                            className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-ink px-6 text-[0.95rem] font-bold text-canvas transition active:scale-95"
                          >
                            <Play className="h-5 w-5 fill-current" />
                            {tr('Слушать', 'Play')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const idx = Math.floor(Math.random() * activeAlbum.tracks.length);
                              void playTrack(activeAlbum.tracks[idx], activeAlbum.tracks, {
                                kind: 'album',
                                title: activeAlbum.title,
                                artist: activeAlbum.artists.join(', ') || undefined,
                                id: activeAlbum.album_id,
                                provider: activeAlbum.provider,
                              });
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
                    <div className="hidden flex-wrap items-center justify-between gap-4 pb-4 md:flex">
                      <div className="flex items-center gap-4">
                        <button
                          type="button"
                          onClick={() => {
                            const prev = prevViewBeforeAlbum;
                            if (prev.kind === 'album' || prev.kind === 'accounts' || prev.kind === 'import' || prev.kind === 'settings') {
                              returnToSheetRoot(sheetTab);
                            } else {
                              setView(prev);
                            }
                          }}
                          className="rounded-full p-2 text-ink/60 transition hover:bg-ink/[0.08] hover:text-ink"
                          aria-label={tr('Назад', 'Back')}
                        >
                          <ArrowLeft className="h-4 w-4" />
                        </button>
                        <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-ink/10 bg-ink/[0.06]">
                          {activeAlbum?.cover_url ? (
                            <img
                              src={activeAlbum.cover_url}
                              alt=""
                              className="h-full w-full object-cover grayscale-[20%]"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-ink/30">
                              <Disc3 className="h-7 w-7" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <ProviderBadge provider={view.provider} compact />
                            {activeAlbum?.year && (
                              <span className="text-xs text-ink/50">{activeAlbum.year}</span>
                            )}
                            {activeAlbum && (
                              <span className="text-xs text-ink/40">
                                • {activeAlbum.tracks.length} {pluralTracks(activeAlbum.tracks.length)}
                              </span>
                            )}
                          </div>
                          <h2 className="mt-1 truncate text-xl font-bold tracking-tight">
                            {activeAlbum?.title || view.title || tr('Альбом', 'Album')}
                          </h2>
                          {activeAlbum && activeAlbum.artists.length > 0 && (
                            <p className="mt-0.5 truncate text-xs text-ink/55">
                              {activeAlbum.artists.map((a, i) => (
                                <span key={`${a}-${i}`}>
                                  {i > 0 && ', '}
                                  <button
                                    type="button"
                                    onClick={() => void openArtistByName(a)}
                                    className="hover:underline"
                                  >
                                    {a}
                                  </button>
                                </span>
                              ))}
                            </p>
                          )}
                        </div>
                      </div>
                      {activeAlbum && activeAlbum.tracks.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            void playTrack(activeAlbum.tracks[0], activeAlbum.tracks, {
                              kind: 'album',
                              title: activeAlbum.title,
                              artist: activeAlbum.artists.join(', ') || undefined,
                              id: activeAlbum.album_id,
                              provider: activeAlbum.provider,
                            })
                          }
                          className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas hover:opacity-90"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          {tr('Слушать', 'Play')}
                        </button>
                      )}
                    </div>

                    <div className="pt-2">
                      {loadingAlbum ? (
                        <div className="flex items-center justify-center py-20 text-sm text-ink/55">
                          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {tr('Загружаем альбом…', 'Loading album…')}
                        </div>
                      ) : (
                        <TrackList
                          tracks={activeAlbum?.tracks || []}
                          currentTrack={currentTrack}
                          isPlaying={isPlaying}
                          likedSet={likedSet}
                          playlists={playlists}
                          onPlay={(t, list) =>
                            void playTrack(
                              t,
                              list,
                              activeAlbum
                                ? {
                                    kind: 'album',
                                    title: activeAlbum.title,
                                    artist: activeAlbum.artists.join(', ') || undefined,
                                    id: activeAlbum.album_id,
                                    provider: activeAlbum.provider,
                                  }
                                : undefined,
                            )
                          }
                          onToggleLike={handleToggleLike}
                          onAddToPlaylist={handleAddToPlaylist}
                          onFindUncensored={handleFindUncensoredSingle}
                          onOpenArtistName={(n) => void openArtistByName(n)}
                          emptyMessage={tr('В этом альбоме нет доступных треков.', 'No playable tracks in this album.')}
                        />
                      )}
                    </div>
                  </div>
                ) : view.kind === 'liked' ? (
                  <div className="divide-y divide-ink/[0.08] px-6 py-4">
                    <div className="flex items-center gap-3 pb-4">
                      <button
                        type="button"
                        onClick={() => returnToSheetRoot('library')}
                        className="rounded-full p-2 text-ink/60 transition hover:bg-ink/[0.08] hover:text-ink"
                        aria-label={tr('Назад в медиатеку', 'Back to library')}
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <div>
                        <h2 className="text-xl font-bold tracking-tight">{tr('Избранное', 'Favorites')}</h2>
                        <p className="text-xs text-ink/50">{likedTracks.length} {pluralTracks(likedTracks.length)} {tr('со всех платформ', 'across all platforms')}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setResultsOpen(false)}
                        aria-label={tr('Закрыть медиатеку', 'Close library')}
                        className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/70 transition active:scale-90 active:bg-ink/[0.14] md:hidden"
                      >
                        <X strokeWidth={1.6} className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="pt-2">
                      <TrackList
                        tracks={likedTracks}
                        currentTrack={currentTrack}
                        isPlaying={isPlaying}
                        likedSet={likedSet}
                        playlists={playlists}
                        onPlay={(t, list) =>
                          void playTrack(t, list, { kind: 'liked', title: tr('Избранное', 'Favorites') })
                        }
                        onToggleLike={handleToggleLike}
                        onAddToPlaylist={handleAddToPlaylist}
                        onFindUncensored={handleFindUncensoredSingle}
                        onOpenArtistName={(n) => void openArtistByName(n)}
                        emptyMessage={tr('Нажимайте ♥ на треках из любого сервиса — они соберутся здесь.', 'Tap ♥ on tracks from any platform to collect them here.')}
                      />
                    </div>
                  </div>
                ) : view.kind === 'history' ? (
                  <div className="divide-y divide-ink/[0.08] px-6 py-4">
                    <div className="flex items-center gap-3 pb-4">
                      <button
                        type="button"
                        onClick={() => returnToSheetRoot('library')}
                        className="rounded-full p-2 text-ink/60 transition hover:bg-ink/[0.08] hover:text-ink"
                        aria-label={tr('Назад в медиатеку', 'Back to library')}
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <div>
                        <h2 className="text-xl font-bold tracking-tight">{tr('История', 'History')}</h2>
                        <p className="text-xs text-ink/50">{historyTracks.length} {tr('прослушанных треков', 'played tracks')}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setResultsOpen(false)}
                        aria-label={tr('Закрыть медиатеку', 'Close library')}
                        className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/70 transition active:scale-90 active:bg-ink/[0.14] md:hidden"
                      >
                        <X strokeWidth={1.6} className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="pt-2">
                      <TrackList
                        tracks={historyTracks}
                        currentTrack={currentTrack}
                        isPlaying={isPlaying}
                        likedSet={likedSet}
                        playlists={playlists}
                        onPlay={(t, list) =>
                          void playTrack(t, list, { kind: 'history', title: tr('История', 'History') })
                        }
                        onToggleLike={handleToggleLike}
                        onAddToPlaylist={handleAddToPlaylist}
                        onFindUncensored={handleFindUncensoredSingle}
                        onOpenArtistName={(n) => void openArtistByName(n)}
                        emptyMessage={tr('История пока пуста.', 'History is empty.')}
                      />
                    </div>
                  </div>
                ) : view.kind === 'queue' ? (
                  <div className="divide-y divide-ink/[0.08] px-6 py-4">
                    <div className="flex items-center gap-3 pb-4">
                      <button
                        type="button"
                        onClick={() => returnToSheetRoot('library')}
                        className="rounded-full p-2 text-ink/60 transition hover:bg-ink/[0.08] hover:text-ink"
                        aria-label={tr('Назад в медиатеку', 'Back to library')}
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <div className="min-w-0">
                        <h2 className="truncate text-xl font-bold tracking-tight">
                          {formatQueueHeaderTitle(queueSource)}
                        </h2>
                        <p className="truncate text-xs tabular-nums text-ink/50">
                          {currentIndex >= 0 ? `${currentIndex + 1}/${queue.length}` : `${queue.length}`} {pluralTracks(queue.length)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setResultsOpen(false)}
                        aria-label={tr('Закрыть медиатеку', 'Close library')}
                        className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/70 transition active:scale-90 active:bg-ink/[0.14] md:hidden"
                      >
                        <X strokeWidth={1.6} className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="pt-2">
                      <TrackList
                        tracks={queue}
                        currentTrack={currentTrack}
                        isPlaying={isPlaying}
                        likedSet={likedSet}
                        playlists={playlists}
                        onPlay={(t, list) => void playTrack(t, list)}
                        onToggleLike={handleToggleLike}
                        onAddToPlaylist={handleAddToPlaylist}
                        onFindUncensored={handleFindUncensoredSingle}
                        onOpenArtistName={(n) => void openArtistByName(n)}
                        emptyMessage={tr('Очередь пуста — выберите трек или запустите волну.', 'Queue is empty — pick a track or launch a wave.')}
                      />
                    </div>
                  </div>
                ) : view.kind === 'playlist' || view.kind === 'account_playlist' ? (
                  <div className="px-3.5 py-3 md:divide-y md:divide-ink/[0.08] md:px-6 md:py-4">
                    {/* Mobile 1:1 Yandex Music full-bleed playlist hero */}
                    <div className="mb-3 md:hidden">
                      <div className="relative -mx-3.5 -mt-3 aspect-[1/0.98] max-h-[24rem] overflow-hidden bg-ink/[0.08]">
                        {(activePlaylist?.cover_url || activePlaylist?.tracks?.[0]?.artwork_url) ? (
                          <img
                            src={activePlaylist?.cover_url || activePlaylist?.tracks?.[0]?.artwork_url || ''}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-ink/25">
                            <ListMusic className="h-24 w-24" />
                          </div>
                        )}
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas via-black/40 to-black/35" />
                        <button
                          type="button"
                          onClick={() =>
                            view.kind === 'account_playlist' && accPlaylistOriginRef.current === 'accounts'
                              ? navigate({ kind: 'accounts' })
                              : returnToSheetRoot('library')
                          }
                          className="absolute left-3.5 top-3.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition active:scale-90"
                          aria-label={
                            view.kind === 'account_playlist' && accPlaylistOriginRef.current === 'accounts'
                              ? tr('Назад к аккаунтам', 'Back to accounts')
                              : tr('Назад в медиатеку', 'Back to library')
                          }
                        >
                          <ArrowLeft className="h-5 w-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setResultsOpen(false)}
                          aria-label={tr('Закрыть медиатеку', 'Close library')}
                          className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/35 text-white/90 backdrop-blur-md transition active:scale-90 md:hidden"
                        >
                          <X strokeWidth={1.6} className="h-4 w-4" />
                        </button>
                        <div className="absolute inset-x-0 bottom-0 px-4 pb-3">
                          <div className="text-[0.65rem] font-bold uppercase tracking-[0.18em] text-white/65">
                            {tr('Плейлист', 'Playlist')} · {view.kind === 'account_playlist' ? getProviderLabel(view.provider) : 'Unison'}
                          </div>
                          <h2 className="mt-1 line-clamp-2 text-[1.9rem] font-black leading-[1.08] tracking-tight text-white drop-shadow">
                            {activePlaylist?.name || (view.kind === 'account_playlist' ? view.name : tr('Загрузка…', 'Loading…'))}
                          </h2>
                          {activePlaylist && (
                            <p className="mt-1.5 truncate text-sm font-medium text-white/80">
                              {activePlaylist.track_count} {pluralTracks(activePlaylist.track_count)}
                              {activePlaylist.description ? ` · ${activePlaylist.description}` : ''}
                            </p>
                          )}
                        </div>
                      </div>

                      {activePlaylist && activePlaylist.tracks && activePlaylist.tracks.length > 0 && (
                        <div className="mt-3 flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              void playTrack(activePlaylist.tracks[0], activePlaylist.tracks, {
                                kind: 'playlist',
                                title: activePlaylist.name,
                                artist:
                                  view.kind === 'account_playlist'
                                    ? getProviderLabel(view.provider)
                                    : undefined,
                                id: view.kind === 'account_playlist' ? view.id : activePlaylist.id,
                                provider: view.kind === 'account_playlist' ? view.provider : undefined,
                              })
                            }
                            className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-ink px-6 text-[0.95rem] font-bold text-canvas transition active:scale-95"
                          >
                            <Play className="h-5 w-5 fill-current" />
                            {tr('Слушать', 'Play')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const idx = Math.floor(Math.random() * activePlaylist.tracks.length);
                              void playTrack(activePlaylist.tracks[idx], activePlaylist.tracks, {
                                kind: 'playlist',
                                title: activePlaylist.name,
                                artist:
                                  view.kind === 'account_playlist'
                                    ? getProviderLabel(view.provider)
                                    : undefined,
                                id: view.kind === 'account_playlist' ? view.id : activePlaylist.id,
                                provider: view.kind === 'account_playlist' ? view.provider : undefined,
                              });
                            }}
                            aria-label={tr('Перемешать', 'Shuffle')}
                            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink transition active:scale-90"
                          >
                            <Shuffle className="h-5 w-5" />
                          </button>
                          {view.kind === 'account_playlist' && (
                            <button
                              type="button"
                              onClick={() => void handleSyncAccountPlaylist(view.provider, activePlaylist)}
                              aria-label={tr('Сохранить в библиотеку', 'Save to library')}
                              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink transition active:scale-90"
                            >
                              <BookmarkPlus className="h-5 w-5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Desktop header + mobile secondary action pills */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 md:gap-3 md:pb-4">
                      <div className="hidden items-center gap-3 md:flex">
                        <button
                          type="button"
                          onClick={() =>
                            view.kind === 'account_playlist' && accPlaylistOriginRef.current === 'accounts'
                              ? navigate({ kind: 'accounts' })
                              : returnToSheetRoot('library')
                          }
                          className="rounded-full p-2 text-ink/60 transition hover:bg-ink/[0.08] hover:text-ink"
                          aria-label={
                            view.kind === 'account_playlist' && accPlaylistOriginRef.current === 'accounts'
                              ? tr('Назад к аккаунтам', 'Back to accounts')
                              : tr('Назад в медиатеку', 'Back to library')
                          }
                        >
                          <ArrowLeft className="h-4 w-4" />
                        </button>
                        <div>
                          <div className="flex items-center gap-2">
                            <h2 className="text-xl font-bold tracking-tight">
                              {activePlaylist?.name || (view.kind === 'account_playlist' ? view.name : tr('Загрузка…', 'Loading…'))}
                            </h2>
                            {view.kind === 'account_playlist' && <ProviderBadge provider={view.provider} compact />}
                          </div>
                          {activePlaylist && (
                            <p className="mt-0.5 text-xs text-ink/55">
                              {activePlaylist.track_count} {pluralTracks(activePlaylist.track_count)}
                              {activePlaylist.description ? ` • ${activePlaylist.description}` : ''}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {view.kind === 'account_playlist' && activePlaylist && (
                          <>
                            {view.provider === 'yandex' && !activePlaylist.is_virtual && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openRenameRemotePlaylist(view.provider, activePlaylist)}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 px-3 py-1.5 text-xs text-ink/75 hover:bg-ink hover:text-canvas"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  {tr('Переименовать', 'Rename')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteRemotePlaylist(view.provider, activePlaylist)}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 px-3 py-1.5 text-xs text-ink/70 hover:bg-ink hover:text-canvas"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  {tr('Удалить', 'Delete')}
                                </button>
                              </>
                            )}
                            <button
                              onClick={() => void handleSyncAccountPlaylist(view.provider, activePlaylist)}
                              className="hidden rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-canvas hover:opacity-90 md:inline-flex"
                            >
                              {tr('Сохранить в библиотеку', 'Save to library')}
                            </button>
                          </>
                        )}
                        {view.kind === 'playlist' && activePlaylist && (
                          <>
                            <label className="hidden cursor-pointer items-center gap-1.5 text-[0.6875rem] text-ink/60 lg:flex">
                              <input
                                type="checkbox"
                                checked={checkNonExplicit}
                                onChange={(e) => setCheckNonExplicit(e.target.checked)}
                                className="h-3.5 w-3.5 accent-ink"
                              />
                              {tr('Explicit для всех', 'Explicit for all')}
                            </label>
                            <button
                              onClick={() => void handleReplaceCensored(activePlaylist.id)}
                              disabled={replacingCensored}
                              className="inline-flex items-center gap-1.5 rounded-full border border-ink/20 px-3.5 py-1.5 text-xs font-medium hover:bg-ink hover:text-canvas disabled:opacity-40"
                            >
                              {replacingCensored ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <ShieldCheck className="h-3.5 w-3.5" />
                              )}
                              {tr('Без цензуры', 'Uncensored')}
                            </button>
                            <button
                              onClick={() => void handleDeletePlaylist(activePlaylist.id)}
                              className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 px-3 py-1.5 text-xs text-ink/70 hover:bg-ink hover:text-canvas"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              {tr('Удалить', 'Delete')}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="pt-2">
                      {loadingPlaylist ? (
                        <div className="flex items-center justify-center py-20 text-sm text-ink/55">
                          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {tr('Загружаем треки…', 'Loading tracks…')}
                        </div>
                      ) : (
                        <TrackList
                          tracks={activePlaylist?.tracks || []}
                          currentTrack={currentTrack}
                          isPlaying={isPlaying}
                          likedSet={likedSet}
                          playlists={playlists}
                          onPlay={(t, list) =>
                            void playTrack(
                              t,
                              list,
                              activePlaylist
                                ? {
                                    kind: 'playlist',
                                    title: activePlaylist.name,
                                    artist:
                                      view.kind === 'account_playlist'
                                        ? getProviderLabel(view.provider)
                                        : undefined,
                                    id: view.kind === 'account_playlist' ? view.id : activePlaylist.id,
                                    provider: view.kind === 'account_playlist' ? view.provider : undefined,
                                  }
                                : undefined,
                            )
                          }
                          onToggleLike={handleToggleLike}
                          onAddToPlaylist={handleAddToPlaylist}
                          onRemoveFromPlaylist={
                            view.kind === 'playlist'
                              ? handleRemoveFromPlaylist
                              : view.kind === 'account_playlist' && view.provider === 'yandex'
                              ? handleRemoveFromAccountPlaylist
                              : undefined
                          }
                          onFindUncensored={handleFindUncensoredSingle}
                          onRevertTrack={view.kind === 'playlist' ? handleRevertTrack : undefined}
                          onOpenArtistName={(n) => void openArtistByName(n)}
                          emptyMessage={tr('В этом плейлисте пока нет треков.', 'This playlist is empty.')}
                        />
                      )}
                    </div>
                  </div>
                ) : sheetTab === 'wave' ? (
                  <WaveStudioView
                    selectedSource={waveSelectedSource}
                    activeWaveSource={activeWaveSource}
                    connectedProviders={connectedProviders}
                    currentTrack={currentTrack}
                    isPlaying={isPlaying}
                    loading={loadingWave}
                    onSelectSource={setWaveSelectedSource}
                    onLaunchWave={(src) => void launchWave(src)}
                    onPlayPause={handlePlayPause}
                    onNext={handleNext}
                    onOpenAccounts={() => {
                      setView({ kind: 'accounts' });
                      setResultsOpen(false);
                    }}
                    onClose={() => setResultsOpen(false)}
                  />
                ) : sheetTab === 'library' ? (
                  <LibraryView
                    subTab={librarySubTab}
                    onSubTabChange={setLibrarySubTab}
                    enabledSources={librarySources}
                    connectedProviders={connectedProviders}
                    onToggleSource={toggleLibrarySource}
                    localPlaylists={playlists}
                    accountPlaylists={accountPlaylists}
                    loadingAccountPlaylists={loadingAccountPlaylists}
                    accountTracks={accountTracks}
                    loadingAccountTracks={loadingAccountTracks}
                    likedTracks={likedTracks}
                    historyCount={historyTracks.length}
                    currentTrack={currentTrack}
                    isPlaying={isPlaying}
                    likedSet={likedSet}
                    onOpenLiked={() => navigate({ kind: 'liked' })}
                    onOpenHistory={() => navigate({ kind: 'history' })}
                    onOpenLocalPlaylist={(id) => navigate({ kind: 'playlist', id })}
                    onOpenAccountPlaylist={(provider, pl) => {
                      accPlaylistOriginRef.current = 'library';
                      navigate({ kind: 'account_playlist', provider, id: pl.id, name: pl.name });
                    }}
                    onSyncAccountPlaylist={(provider, pl) => void handleSyncAccountPlaylist(provider, pl)}
                    onCreatePlaylist={() => setNewPlModal(true)}
                    onRefreshAccounts={() => void refreshAccountPlaylists(true)}
                    onEnsureAccountTracks={(force) => void ensureAccountTracks(force)}
                    onOpenAccounts={() => {
                      setView({ kind: 'accounts' });
                      setResultsOpen(false);
                    }}
                    onPlay={(t, list) =>
                      void playTrack(t, list, { kind: 'queue', title: tr('Очередь', 'Queue') })
                    }
                    onToggleLike={handleToggleLike}
                    onAddToPlaylist={handleAddToPlaylist}
                    onFindUncensored={handleFindUncensoredSingle}
                    onOpenArtistName={(n) => void openArtistByName(n)}
                    onClose={() => setResultsOpen(false)}
                  />
                ) : (
                  <div className="divide-y divide-ink/[0.08] px-3.5 py-3 md:px-6 md:py-4">
                    {/* Mobile search provider filter chips */}
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-3 md:hidden">
                      {SEARCH_PROVIDERS.map((pid) => {
                        const on = enabledProviders.includes(pid);
                        const isPending = pendingProviders.includes(pid);
                        return (
                          <button
                            key={pid}
                            type="button"
                            onClick={() => toggleSearchProvider(pid)}
                            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                              on
                                ? 'bg-ink text-canvas'
                                : 'border border-ink/[0.12] bg-ink/[0.03] text-ink/60'
                            }`}
                          >
                            {isPending ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ProviderIcon provider={pid} className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>{getProviderLabel(pid)}</span>
                          </button>
                        );
                      })}
                    </div>
                    {filteredSearchArtists.length > 0 && (
                      <div className="flex gap-2.5 overflow-x-auto py-3 md:gap-3 md:pb-4 md:pt-0">
                        {filteredSearchArtists.map((a) => (
                          <button
                            key={`${a.provider}:${a.artist_id}`}
                            onClick={() => void openArtist(a)}
                            className="flex w-[5.5rem] shrink-0 flex-col items-center rounded-2xl bg-ink/[0.04] p-2.5 text-center transition active:scale-95 hover:bg-ink/[0.07] md:w-24 md:bg-transparent md:p-2"
                          >
                            <div className="h-14 w-14 overflow-hidden rounded-full bg-ink/[0.06] md:grayscale-[25%]">
                              {a.avatar_url ? (
                                <img src={a.avatar_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-ink/30">
                                  <UserRound className="h-5 w-5" />
                                </div>
                              )}
                            </div>
                            <span className="mt-2 w-full truncate text-xs font-semibold">{a.name}</span>
                            <span className="w-full truncate text-[0.625rem] capitalize text-ink/45">
                              {a.genres[0] || getProviderLabel(a.provider)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className={filteredSearchArtists.length > 0 ? 'pt-3' : ''}>
                      {(searching || pendingProviders.length > 0) && filteredSearchTracks.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 text-xs text-ink/55">
                          <Loader2 className="mb-2 h-5 w-5 animate-spin text-ink" />
                          {tr('Ищем на выбранных платформах…', 'Searching selected platforms…')}
                        </div>
                      ) : !hasSearchResults && filteredSearchTracks.length === 0 ? (
                        <div className="flex flex-col items-center justify-center px-4 py-20 text-center">
                          <div className="mobile-glass-surface flex h-14 w-14 items-center justify-center rounded-full text-ink/55">
                            <Search className="h-6 w-6" />
                          </div>
                          <div className="mt-4 text-base font-bold tracking-tight text-ink">
                            {tr('Поиск музыки', 'Search music')}
                          </div>
                          <p className="mt-1 max-w-[16rem] text-xs text-ink/50">
                            {tr('Найдите трек, исполнителя или альбом сразу на всех платформах.', 'Find tracks, artists, or albums across all platforms.')}
                          </p>
                          <button
                            type="button"
                            onClick={() => searchInputRef.current?.focus()}
                            className="mt-4 rounded-full bg-ink px-5 py-2.5 text-xs font-bold text-canvas transition active:scale-95"
                          >
                            {tr('Открыть поиск', 'Open search')}
                          </button>
                        </div>
                      ) : (
                        <>
                          <TrackList
                            tracks={visibleSearchTracks}
                            currentTrack={currentTrack}
                            isPlaying={isPlaying}
                            likedSet={likedSet}
                            playlists={playlists}
                            onPlay={(t, list) =>
                              void playTrack(
                                t,
                                list,
                                lastSearchedQuery
                                  ? { kind: 'search', title: lastSearchedQuery }
                                  : undefined,
                              )
                            }
                            onToggleLike={handleToggleLike}
                            onAddToPlaylist={handleAddToPlaylist}
                            onFindUncensored={handleFindUncensoredSingle}
                            onOpenArtistName={(n) => void openArtistByName(n)}
                          />
                          <div ref={searchSentinelRef} className="flex min-h-8 items-center justify-center py-3">
                            {loadingMoreSearch && (
                              <span className="inline-flex items-center gap-2 text-xs text-ink/45">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                {tr('Загружаем ещё…', 'Loading more…')}
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}
                </div>
              </div>
            </div>

            {/* Mobile Floating Capsule Bottom Navigation Bar (Frosted Matte Glass) */}
            {isTrayView && trayStage > 0 && (() => {
              const waveActive = !isSubViewInTray && sheetTab === 'wave';
              const searchTabActive = !isSubViewInTray && sheetTab === 'search';
              const queueTabActive = view.kind === 'queue';
              const libraryTabActive = !waveActive && !searchTabActive && !queueTabActive;
              const queueLabel =
                queueSource?.kind === 'playlist'
                  ? tr('Плейлист', 'Playlist')
                  : queueSource?.kind === 'album'
                  ? tr('Альбом', 'Album')
                  : tr('Очередь', 'Queue');
              const queueIcon =
                queueSource?.kind === 'album' ? (
                  <Disc3 className="h-4 w-4 shrink-0" />
                ) : queueSource?.kind === 'playlist' ? (
                  <ListMusic className="h-4 w-4 shrink-0" />
                ) : (
                  <ListOrdered className="h-4 w-4 shrink-0" />
                );

              return (
                <div
                  className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-4 pt-6 md:hidden"
                  style={{
                    background: 'linear-gradient(to top, rgb(var(--color-canvas) / 0.72) 45%, transparent)',
                    paddingBottom: 'max(0.75rem, var(--safe-bottom, 16px))',
                  }}
                >
                  <div className="mobile-glass-capsule pointer-events-auto flex w-fit items-center gap-1 rounded-full p-1">
                    <button
                      type="button"
                      onClick={() => returnToSheetRoot('wave')}
                      aria-label={tr('Моя волна', 'My Wave')}
                      className={`flex h-10 items-center gap-1.5 rounded-full transition-all duration-200 active:scale-95 ${
                        waveActive
                          ? 'bg-ink px-4 text-xs font-bold text-canvas shadow-sm'
                          : 'w-10 justify-center text-ink/60 hover:text-ink'
                      }`}
                    >
                      <svg className="h-[1.15rem] w-[1.15rem] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                        <circle cx="12" cy="12" r="7" />
                        <ellipse cx="12" cy="12" rx="10.5" ry="3.2" transform="rotate(-12 12 12)" />
                      </svg>
                      {waveActive && <span>{tr('Волна', 'Wave')}</span>}
                    </button>

                    <button
                      type="button"
                      onClick={() => returnToSheetRoot('search')}
                      aria-label={tr('Поиск', 'Search')}
                      className={`flex h-10 items-center gap-1.5 rounded-full transition-all duration-200 active:scale-95 ${
                        searchTabActive
                          ? 'bg-ink px-4 text-xs font-bold text-canvas shadow-sm'
                          : 'w-10 justify-center text-ink/60 hover:text-ink'
                      }`}
                    >
                      <Search className="h-4 w-4 shrink-0" />
                      {searchTabActive && <span>{tr('Поиск', 'Search')}</span>}
                    </button>

                    <button
                      type="button"
                      onClick={() => returnToSheetRoot('library')}
                      aria-label={tr('Медиатека', 'Library')}
                      className={`flex h-10 items-center gap-1.5 rounded-full transition-all duration-200 active:scale-95 ${
                        libraryTabActive
                          ? 'bg-ink px-4 text-xs font-bold text-canvas shadow-sm'
                          : 'w-10 justify-center text-ink/60 hover:text-ink'
                      }`}
                    >
                      <Library className="h-4 w-4 shrink-0" />
                      {libraryTabActive && <span>{tr('Медиатека', 'Library')}</span>}
                    </button>

                    {queue.length > 0 && (
                      <button
                        type="button"
                        onClick={() => navigate({ kind: 'queue' })}
                        aria-label={queueLabel}
                        className={`flex h-10 items-center gap-1.5 rounded-full transition-all duration-200 active:scale-95 ${
                          queueTabActive
                            ? 'bg-ink px-4 text-xs font-bold text-canvas shadow-sm'
                            : 'w-10 justify-center text-ink/60 hover:text-ink'
                        }`}
                      >
                        {queueIcon}
                        {queueTabActive && <span>{queueLabel}</span>}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Organic Floating Back-to-Top Arrow after scrolling inside the sheet */}
            <button
              type="button"
              onClick={() => resultsSheetRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
              aria-label={tr('Вернуться наверх', 'Scroll to top')}
              style={{ bottom: 'calc(max(1.5rem, var(--safe-bottom, env(safe-area-inset-bottom, 0px))) + 4.25rem)' }}
              className={`fixed right-[max(1.75rem,calc((100vw-65rem)/2+1.25rem))] z-30 flex h-9 w-9 items-center justify-center rounded-full border border-ink/[0.12] bg-canvas/85 text-ink/70 shadow-[0_10px_28px_rgba(0,0,0,0.08)] backdrop-blur-xl transition-all duration-300 ease-out hover:border-ink hover:bg-ink hover:text-canvas ${
                isTrayView && trayStage === 2 && sheetScrolledDown
                  ? 'pointer-events-auto translate-y-0 scale-100 opacity-100'
                  : 'pointer-events-none translate-y-3 scale-90 opacity-0'
              }`}
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* New playlist modal */}
      {newPlModal && (
        <div
          data-tv-scope="modal"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setNewPlModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm"
        >
          <div className="surface-popover view-enter w-full max-w-sm rounded-2xl p-5 text-ink">
            <h3 className="text-base font-bold">
              {newPlTarget === 'yandex' ? tr('Новый плейлист в Яндекс Музыке', 'New Yandex Music playlist') : tr('Новый общий плейлист', 'New local playlist')}
            </h3>
            <p className="mt-1 text-xs text-ink/55">
              {newPlTarget === 'yandex'
                ? tr('Будет создан приватный плейлист прямо в вашем аккаунте Яндекса.', 'Creates a private playlist directly in your Yandex account.')
                : tr('Смешивайте треки из Яндекс Музыки, Spotify, VK, YouTube и SoundCloud.', 'Mix tracks from Yandex Music, Spotify, VK, YouTube, and SoundCloud.')}
            </p>
            {yandexConnected && (
              <div className="mt-3 flex items-center gap-1 rounded-full bg-ink/[0.05] p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setNewPlTarget('local')}
                  className={`flex-1 rounded-full py-1 transition ${
                    newPlTarget === 'local' ? 'bg-ink text-canvas' : 'text-ink/55 hover:text-ink'
                  }`}
                >
                  Unison
                </button>
                <button
                  type="button"
                  onClick={() => setNewPlTarget('yandex')}
                  className={`flex-1 rounded-full py-1 transition ${
                    newPlTarget === 'yandex' ? 'bg-ink text-canvas' : 'text-ink/55 hover:text-ink'
                  }`}
                >
                  {tr('Яндекс Музыка', 'Yandex Music')}
                </button>
              </div>
            )}
            <input
              autoFocus
              value={newPlName}
              onChange={(e) => setNewPlName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleCreatePlaylist()}
              placeholder={tr('Например: Ночной драйв', 'e.g. Night Drive')}
              className="mt-4 w-full rounded-full border border-ink/15 bg-ink/[0.04] px-4 py-2 text-sm text-ink placeholder:text-ink/35 focus:border-ink focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setNewPlModal(false)}
                className="rounded-full px-3.5 py-1.5 text-xs text-ink/60 hover:bg-ink/10"
              >
                {tr('Отмена', 'Cancel')}
              </button>
              <button
                onClick={() => void handleCreatePlaylist()}
                disabled={!newPlName.trim()}
                className="rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-canvas hover:opacity-90 disabled:opacity-40"
              >
                {tr('Создать', 'Create')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename remote playlist modal */}
      {renameTarget && (
        <div
          data-tv-scope="modal"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRenameTarget(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm"
        >
          <div className="surface-popover view-enter w-full max-w-sm rounded-2xl p-5 text-ink">
            <h3 className="text-base font-bold">{tr('Переименовать плейлист', 'Rename playlist')}</h3>
            <p className="mt-1 text-xs text-ink/55">
              {tr('Новое название сразу сохранится в вашем аккаунте Яндекс Музыки.', 'The new title updates directly in your Yandex Music account.')}
            </p>
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleConfirmRenameRemote();
                else if (e.key === 'Escape') setRenameTarget(null);
              }}
              placeholder={tr('Название плейлиста', 'Playlist name')}
              className="mt-4 w-full rounded-full border border-ink/15 bg-ink/[0.04] px-4 py-2 text-sm text-ink placeholder:text-ink/35 focus:border-ink focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded-full px-3.5 py-1.5 text-xs text-ink/60 hover:bg-ink/10"
              >
                {tr('Отмена', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRenameRemote()}
                disabled={!renameValue.trim()}
                className="rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-canvas hover:opacity-90 disabled:opacity-40"
              >
                {tr('Сохранить', 'Save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* What's New modal shown automatically ONCE after upgrading */}
      {whatsNewOpen && (
        <WhatsNewModal
          version={updateInfo?.current_version || CURRENT_APP_VERSION}
          releaseNotes={updateInfo?.release_notes}
          onClose={() => {
            setWhatsNewOpen(false);
            const ver = updateInfo?.current_version || CURRENT_APP_VERSION;
            updateSettings({ last_seen_version: ver });
            try {
              localStorage.setItem('unison-last-seen-version', ver);
            } catch {
              // ignore
            }
          }}
        />
      )}

      {/* Full changelog modal (opened from Settings -> Updates -> Latest changes) */}
      {changelogOpen && (
        <ChangelogModal onClose={() => setChangelogOpen(false)} />
      )}

      {/* Quote Card generator modal */}
      {quoteModalOpen && currentTrack && lyrics?.found && (
        <QuoteCardModal
          track={currentTrack}
          lyrics={lyrics}
          initialTheme={theme}
          onClose={() => setQuoteModalOpen(false)}
          notify={notify}
        />
      )}

      {/* BLACK LIST manual pin / whitelist modal */}
      {blacklistRuleTarget && (
        <BlacklistPickerModal
          originalTrack={blacklistRuleTarget.original}
          currentReplacement={blacklistRuleTarget.currentReplacement}
          priorityOrder={settings.uncensored_sources}
          onPinned={(orig, repl) => {
            const uid = trackUid(orig);
            blacklistCacheRef.current.set(uid, {
              ...repl,
              extra: { ...(repl.extra || {}), original_censored: orig },
            });
            if (currentTrack && (trackUid(currentTrack) === uid || (currentTrack.extra?.original_censored && trackUid(currentTrack.extra.original_censored as Track) === uid))) {
              void playTrack(
                { ...repl, extra: { ...(repl.extra || {}), original_censored: orig } },
                queue,
              );
            }
          }}
          onWhitelisted={(orig) => {
            const uid = trackUid(orig);
            blacklistCacheRef.current.delete(uid);
            if (currentTrack && currentTrack.extra?.original_censored && trackUid(currentTrack.extra.original_censored as Track) === uid) {
              void playTrack(orig, queue);
            }
          }}
          onClose={() => setBlacklistRuleTarget(null)}
          notify={notify}
        />
      )}

      {/* Quick Command Palette (Ctrl+K) */}
      {paletteOpen && (
        <CommandPalette
          commands={[
            {
              id: 'cmd-play',
              group: tr('Плеер', 'Player'),
              label: isPlaying ? tr('Пауза', 'Pause') : tr('Воспроизвести', 'Play'),
              shortcut: settings.hotkeys?.play_pause || 'Space',
              run: handlePlayPause,
            },
            {
              id: 'cmd-next',
              group: tr('Плеер', 'Player'),
              label: tr('Следующий трек', 'Next track'),
              shortcut: settings.hotkeys?.next || 'Ctrl+→',
              run: handleNext,
            },
            {
              id: 'cmd-prev',
              group: tr('Плеер', 'Player'),
              label: tr('Предыдущий трек', 'Previous track'),
              shortcut: settings.hotkeys?.prev || 'Ctrl+←',
              run: handlePrev,
            },
            ...(currentTrack
              ? [
                  {
                    id: 'cmd-like',
                    group: tr('Трек', 'Track'),
                    label: likedSet.has(trackUid(currentTrack))
                      ? tr('Убрать из избранного', 'Remove from favorites')
                      : tr('Добавить в избранное', 'Add to favorites'),
                    hint: currentTrack.title,
                    shortcut: settings.hotkeys?.like || 'Ctrl+Shift+L',
                    run: () => void handleToggleLike(currentTrack),
                  },
                  {
                    id: 'cmd-bl-rule',
                    group: tr('Трек', 'Track'),
                    label: tr('BLACK LIST · Правило / версия вручную…', 'BLACK LIST · Rule / manual version…'),
                    hint: currentTrack.title,
                    run: () => {
                      const orig = (currentTrack.extra?.original_censored as Track | undefined) || currentTrack;
                      const repl = currentTrack.extra?.original_censored ? currentTrack : null;
                      setBlacklistRuleTarget({ original: orig, currentReplacement: repl });
                    },
                  },
                ]
              : []),
            ...(currentTrack && lyrics?.found
              ? [
                  {
                    id: 'cmd-quote',
                    group: tr('Текст', 'Lyrics'),
                    label: tr('Создать карточку-цитату (PNG)', 'Create quote card (PNG)'),
                    hint: currentTrack.title,
                    run: () => setQuoteModalOpen(true),
                  },
                ]
              : []),
            {
              id: 'cmd-focus',
              group: tr('Вид', 'View'),
              label: lyricsFocusMode ? tr('Вернуться к обычному виду', 'Back to default view') : tr('Открыть режим текста / обложки', 'Open lyrics / cover focus'),
              run: () => setLyricsFocusMode((v) => !v),
            },
            {
              id: 'cmd-eq',
              group: tr('Вид', 'View'),
              label: tr('Открыть / скрыть эквалайзер', 'Toggle equalizer'),
              run: () => setRightTab((cur) => (cur === 'eq' ? null : 'eq')),
            },
            {
              id: 'cmd-theme',
              group: tr('Вид', 'View'),
              label: theme === 'dark' ? tr('Включить светлую тему', 'Switch to light theme') : tr('Включить тёмную тему', 'Switch to dark theme'),
              shortcut: settings.hotkeys?.theme || 'Ctrl+Shift+T',
              run: () => {
                const next: 'light' | 'dark' = theme === 'dark' ? 'light' : 'dark';
                applyThemeDom(next);
                setTheme(next);
              },
            },
            {
              id: 'cmd-bl',
              group: tr('Режим', 'Mode'),
              label: settings.auto_replace_censored ? tr('Выключить BLACK LIST', 'Disable BLACK LIST') : tr('Включить BLACK LIST', 'Enable BLACK LIST'),
              shortcut: settings.hotkeys?.blacklist || 'Ctrl+Shift+B',
              run: handleToggleBlacklist,
            },
            {
              id: 'cmd-stats',
              group: tr('Навигация', 'Navigation'),
              label: tr('Статистика прослушиваний', 'Listening stats'),
              run: () => navigate({ kind: 'stats' }),
            },
            {
              id: 'cmd-hotkeys',
              group: tr('Настройки', 'Settings'),
              label: tr('Хоткеи и палитра команд', 'Hotkeys & command palette'),
              run: () => {
                setSettingsSection('hotkeys');
                navigate({ kind: 'settings' });
              },
            },
            {
              id: 'cmd-bl-settings',
              group: tr('Настройки', 'Settings'),
              label: tr('BLACK LIST · Управление правилами', 'BLACK LIST · Manage rules'),
              run: () => {
                setSettingsSection('blacklist');
                navigate({ kind: 'settings' });
              },
            },
            {
              id: 'cmd-settings',
              group: tr('Настройки', 'Settings'),
              label: tr('Открыть настройки', 'Open settings'),
              run: () => {
                setSettingsSection('appearance');
                navigate({ kind: 'settings' });
              },
            },
            {
              id: 'cmd-sleep-15',
              group: tr('Таймер сна', 'Sleep timer'),
              label: tr('Пауза через 15 минут', 'Pause in 15 minutes'),
              run: () => setSleepTimer(15),
            },
            {
              id: 'cmd-sleep-30',
              group: tr('Таймер сна', 'Sleep timer'),
              label: tr('Пауза через 30 минут', 'Pause in 30 minutes'),
              run: () => setSleepTimer(30),
            },
            {
              id: 'cmd-sleep-60',
              group: tr('Таймер сна', 'Sleep timer'),
              label: tr('Пауза через 60 минут', 'Pause in 60 minutes'),
              run: () => setSleepTimer(60),
            },
            {
              id: 'cmd-sleep-track',
              group: tr('Таймер сна', 'Sleep timer'),
              label: tr('Пауза после текущего трека', 'Pause after current track'),
              run: () => setSleepTimer('track'),
            },
            ...(sleepTimerMode !== null
              ? [
                  {
                    id: 'cmd-sleep-off',
                    group: tr('Таймер сна', 'Sleep timer'),
                    label: tr('Отменить таймер сна', 'Cancel sleep timer'),
                    run: () => setSleepTimer(null),
                  },
                ]
              : []),
            ...playlists.slice(0, 12).map((pl): PaletteCommand => ({
              id: `pl-${pl.id}`,
              group: tr('Плейлист', 'Playlist'),
              label: pl.name,
              hint: `${pl.track_count} ${tr('тр.', 'tr.')}`,
              run: () => navigate({ kind: 'playlist', id: pl.id }),
            })),
            ...queue.slice(0, 12).map((qt, i): PaletteCommand => ({
              id: `q-${qt.provider}:${qt.track_id}-${i}`,
              group: tr('Очередь', 'Queue'),
              label: qt.title,
              hint: qt.artists.join(', '),
              run: () => {
                setView({ kind: 'search' });
                void playTrack(qt, queue);
              },
            })),
          ]}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      {/* Paste Genius / custom editorial lyrics modal */}
      {geniusModal && currentTrack && (
        <div
          data-tv-scope="modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setGeniusModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="surface-popover view-enter w-full max-w-xl overflow-hidden rounded-2xl border border-ink/[0.10] text-ink"
          >
            <div className="flex items-center justify-between border-b border-ink/[0.08] px-5 py-3.5">
              <div className="min-w-0">
                <h3 className="text-sm font-bold">{tr('Текст с Genius', 'Genius lyrics')}</h3>
                <p className="truncate text-[0.6875rem] text-ink/50">
                  {currentTrack.artists.join(', ')} — {currentTrack.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGeniusModal(false)}
                className="rounded-full p-1 text-ink/45 transition hover:bg-ink/[0.08] hover:text-ink"
                aria-label={tr('Закрыть', 'Close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5">
              <textarea
                autoFocus
                value={geniusDraft}
                onChange={(e) => setGeniusDraft(e.target.value)}
                rows={12}
                placeholder={tr('[Verse 1]\nВставьте сюда текст со страницы Genius...\n\n[Chorus]\nТеги секций и пустые строки автоматически оформятся в журнальный буклет.', '[Verse 1]\nPaste lyrics from the Genius page here...\n\n[Chorus]\nSection tags and blank lines format automatically into editorial layout.')}
                className="w-full resize-none rounded-xl border border-ink/[0.12] bg-ink/[0.035] p-3.5 text-xs leading-relaxed text-ink placeholder:text-ink/35 focus:border-ink/50 focus:outline-none"
              />
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      ?.readText?.()
                      .then((txt) => {
                        if (txt) setGeniusDraft(txt);
                      })
                      .catch(() => notify(tr('Буфер обмена недоступен', 'Clipboard unavailable'), 'error'));
                  }}
                  className="rounded-full border border-ink/[0.14] px-3.5 py-1.5 text-xs text-ink/75 transition hover:bg-ink hover:text-canvas"
                >
                  {tr('Вставить из буфера', 'Paste from clipboard')}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setGeniusModal(false)}
                    className="rounded-full px-3.5 py-1.5 text-xs text-ink/55 transition hover:bg-ink/[0.08] hover:text-ink"
                  >
                    {tr('Отмена', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={savingGenius || !geniusDraft.trim()}
                    onClick={() => {
                      setSavingGenius(true);
                      void api
                        .saveCustomLyrics(currentTrack.provider, currentTrack.track_id, geniusDraft.trim())
                        .then(async () => {
                          notify(tr('Текст Genius сохранён', 'Genius lyrics saved'));
                          setGeniusModal(false);
                          await handleSelectLyricsSource('genius');
                        })
                        .catch(() => notify(tr('Не удалось сохранить текст', 'Could not save lyrics'), 'error'))
                        .finally(() => setSavingGenius(false));
                    }}
                    className="rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-90 disabled:opacity-35"
                  >
                    {tr('Сохранить', 'Save')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <MobilePlayerSheet
        open={mobilePlayerOpen}
        track={currentTrack}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        currentTimeMs={currentTimeMs}
        durationMs={durationMs}
        shuffle={shuffle}
        repeat={repeat}
        liked={currentTrack ? likedSet.has(trackUid(currentTrack)) : false}
        lyrics={lyrics}
        loadingLyrics={loadingLyrics}
        switchingLyricsSource={switchingLyricsSource}
        blacklistActive={Boolean(settings.auto_replace_censored)}
        blacklistBusy={blacklistBusy}
        isUncensored={Boolean(currentTrack?.extra?.original_censored)}
        shieldBusy={shieldBusy}
        settings={settings}
        eqPresets={eqPresets}
        playlists={playlists}
        queue={queue}
        queueSource={queueSource}
        currentIndex={currentIndex}
        sleepTimerMode={sleepTimerMode}
        sleepRemainingSec={sleepRemainingSec}
        engineRef={engineRef}
        onClose={() => setMobilePlayerOpen(false)}
        onPlayPause={handlePlayPause}
        onPrev={handlePrev}
        onNext={handleNext}
        onPlayTrack={(t, list) => void playTrack(t, list)}
        onSeekMs={handleSeekMs}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onToggleRepeat={() => setRepeat((r) => !r)}
        onToggleLike={() => currentTrack && void handleToggleLike(currentTrack)}
        onToggleBlacklist={handleToggleBlacklist}
        onToggleShield={() => void handleToggleCurrentShield()}
        onSelectLyricsSource={(src) => void handleSelectLyricsSource(src)}
        onUpdateSettings={updateSettings}
        onOpenArtistName={(n) => void openArtistByName(n)}
        onOpenAlbum={(t) => void openAlbumForTrack(t)}
        onAddToPlaylist={(pid, t) => void handleAddToPlaylist(pid, t)}
        onOpenQueue={() => navigate({ kind: 'queue' })}
        onOpenBlacklistRule={() => {
          if (!currentTrack) return;
          const orig = (currentTrack.extra?.original_censored as Track | undefined) || currentTrack;
          const repl = currentTrack.extra?.original_censored ? currentTrack : null;
          setBlacklistRuleTarget({ original: orig, currentReplacement: repl });
        }}
        onOpenQuoteCard={() => setQuoteModalOpen(true)}
        onSetSleepTimer={setSleepTimer}
      />

      {/* Toasts */}
      <div
        className={`pointer-events-none fixed left-4 right-4 z-[60] flex flex-col items-center gap-2 md:bottom-24 md:left-auto md:right-5 md:top-auto md:items-end ${
          mobilePlayerOpen
            ? 'top-[calc(var(--safe-top,24px)+4rem)]'
            : isOverlayView
            ? 'bottom-6'
            : 'bottom-28'
        }`}
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-full px-4 py-2 text-xs font-medium shadow-lg ${
              t.tone === 'error'
                ? 'bg-ink text-canvas'
                : 'surface-popover text-ink'
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
      {updateBannerVisible && updateInfo?.has_update && !miniMode && (
        <UpdateBanner
          info={updateInfo}
          progress={updateProgress}
          installing={installingUpdate}
          onInstall={startAppUpdate}
          onOpenRelease={() => {
            if (window.pywebview?.api?.open_external) {
              void window.pywebview.api.open_external(updateInfo.release_url);
            } else {
              window.open(updateInfo.release_url, '_blank', 'noopener,noreferrer');
            }
          }}
          onDismiss={() => {
            setUpdateBannerVisible(false);
            try {
              localStorage.setItem('unison-dismissed-update', updateInfo.latest_version);
            } catch {
              // ignore
            }
          }}
        />
      )}
      {splashKey !== null && !miniMode && (
        <StartupSplash
          key={splashKey}
          theme={theme}
          volume={settings.volume}
          waitForWindowShown={splashKey === 1}
          onComplete={() => setSplashKey(null)}
        />
      )}
        </div>
        </I18nProvider>
        </PlaybackProgressProvider>
      </PlayerActionsProvider>
    </ContextMenuProvider>
  );
}

function NavIconButton({
  active,
  inverted = false,
  icon,
  title,
  badge,
  dot,
  toggleKey,
  onClick,
}: {
  active: boolean;
  inverted?: boolean;
  icon: React.ReactNode;
  title: string;
  badge?: string;
  dot?: boolean;
  toggleKey?: string;
  onClick: () => void;
}) {
  return (
    <button
      data-nav-toggle={toggleKey}
      onClick={onClick}
      aria-label={title}
      className={`relative flex h-8 w-8 items-center justify-center rounded-full transition ${
        active
          ? inverted
            ? 'bg-[#f7f6f3] text-[#0a0a0c]'
            : 'bg-ink text-canvas'
          : inverted
          ? 'text-[#f7f6f3]/75 hover:bg-white/15 hover:text-[#f7f6f3]'
          : 'text-ink/65 hover:bg-ink/[0.06] hover:text-ink'
      }`}
    >
      {icon}
      {badge && !active && (
        <span
          className={`absolute -right-0.5 -top-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 text-[0.5625rem] font-bold leading-none ${
            inverted ? 'bg-[#f7f6f3] text-[#0a0a0c]' : 'bg-ink text-canvas'
          }`}
        >
          {badge}
        </span>
      )}
      {dot && !badge && !active && (
        <span
          className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${
            inverted ? 'bg-[#f7f6f3]' : 'bg-ink'
          }`}
        />
      )}
    </button>
  );
}
