import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Clock,
  Disc3,
  Heart,
  Loader2,
  Mic2,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCircle2,
  UserRound,
  X,
} from 'lucide-react';
import type {
  ArtistDetail,
  ArtistSummary,
  ImportPlaylistResponse,
  LyricsResult,
  PlaylistDetail,
  PlaylistSummary,
  ProviderId,
  ProviderInfo,
  SearchProviderResult,
  SearchSuggestionsResponse,
  SettingsPayload,
  Track,
} from './types';
import { api, buildStreamUrl, trackUid } from './lib/api';
import { AudioEngine } from './lib/audioEngine';
import { AccountsView } from './components/AccountsView';
import { ArtistView } from './components/ArtistView';
import { EqPanel } from './components/EqPanel';
import { ImportView } from './components/ImportView';
import { LyricsPanel } from './components/LyricsPanel';
import { MiniPlayer } from './components/MiniPlayer';
import { PlayerBar } from './components/PlayerBar';
import { ProviderBadge } from './components/ProviderBadge';
import { SettingsView } from './components/SettingsView';
import { TrackList } from './components/TrackList';

type View =
  | { kind: 'search' }
  | { kind: 'accounts' }
  | { kind: 'import' }
  | { kind: 'settings' }
  | { kind: 'liked' }
  | { kind: 'history' }
  | { kind: 'artist' }
  | { kind: 'playlist'; id: string }
  | { kind: 'account_playlist'; provider: ProviderId; id: string; name: string };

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
};

const SEARCH_PROVIDERS: ProviderId[] = ['yandex', 'spotify', 'vk', 'youtube', 'soundcloud'];

export default function App() {
  const [view, setView] = useState<View>({ kind: 'search' });
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [likedTracks, setLikedTracks] = useState<Track[]>([]);
  const [historyTracks, setHistoryTracks] = useState<Track[]>([]);
  const [activePlaylist, setActivePlaylist] = useState<PlaylistDetail | null>(null);
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);

  // Search state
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
  const [activeFilter, setActiveFilter] = useState<ProviderId | 'all'>('all');
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');

  // Autocomplete suggestions
  const [suggestions, setSuggestions] = useState<SearchSuggestionsResponse | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [suggestIdx, setSuggestIdx] = useState(-1);
  const searchAbortRef = useRef<AbortController | null>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Artist card state
  const [activeArtist, setActiveArtist] = useState<ArtistDetail | null>(null);
  const [loadingArtist, setLoadingArtist] = useState(false);
  const [prevViewBeforeArtist, setPrevViewBeforeArtist] = useState<View>({ kind: 'search' });

  // Player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);

  // Settings / EQ / Lyrics / Mini
  const [settings, setSettings] = useState<SettingsPayload>(DEFAULT_SETTINGS);
  const [eqPresets, setEqPresets] = useState<Record<string, number[]>>({
    Flat: new Array(10).fill(0),
  });
  const [rightTab, setRightTab] = useState<'lyrics' | 'eq' | null>(null);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [miniMode, setMiniMode] = useState(false);

  // Create playlist modal
  const [newPlModal, setNewPlModal] = useState(false);
  const [newPlName, setNewPlName] = useState('');
  const [replacingCensored, setReplacingCensored] = useState(false);
  const [checkNonExplicit, setCheckNonExplicit] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastTimerRef = useRef<number>(1);
  const notify = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => {
    const id = toastTimerRef.current++;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const currentTrack = currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;
  const likedSet = useMemo(() => new Set(likedTracks.map(trackUid)), [likedTracks]);

  const refreshProviders = useCallback(async () => {
    try {
      const list = await api.getProviders();
      setProviders(list);
    } catch {
      // backend might be warming up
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

  // Init audio engine & load initial state
  useEffect(() => {
    if (audioRef.current && !engineRef.current) {
      engineRef.current = new AudioEngine(audioRef.current);
    }
    void refreshProviders();
    void refreshLibrary();
    void api.getEqPresets().then((d) => setEqPresets(d.presets)).catch(() => undefined);
    void api
      .getSettings()
      .then((s) => {
        setSettings(s);
        if (audioRef.current) audioRef.current.volume = s.volume;
      })
      .catch(() => undefined);
  }, [refreshProviders, refreshLibrary]);

  // Apply EQ settings whenever changed
  useEffect(() => {
    engineRef.current?.setEq(
      settings.eq_enabled,
      settings.eq_gains,
      settings.preamp_db,
      settings.balance,
    );
    if (audioRef.current) {
      audioRef.current.volume = settings.volume;
    }
  }, [settings]);

  const saveSettingsTimer = useRef<number | null>(null);
  const updateSettings = useCallback((patch: Partial<SettingsPayload>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (saveSettingsTimer.current) window.clearTimeout(saveSettingsTimer.current);
      saveSettingsTimer.current = window.setTimeout(() => {
        void api.saveSettings(next).catch(() => undefined);
      }, 250);
      return next;
    });
  }, []);

  // Load lyrics whenever track changes
  useEffect(() => {
    if (!currentTrack) {
      setLyrics(null);
      return;
    }
    let cancelled = false;
    setLoadingLyrics(true);
    api
      .getLyrics(currentTrack)
      .then((res) => {
        if (!cancelled) setLyrics(res);
      })
      .catch(() => {
        if (!cancelled) setLyrics({ found: false, synced: false, lines: [] });
      })
      .finally(() => {
        if (!cancelled) setLoadingLyrics(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.provider, currentTrack?.track_id]);

  // Play track
  const playTrack = useCallback(
    async (track: Track, list?: Track[]) => {
      const audio = audioRef.current;
      if (!audio) return;
      engineRef.current?.ensureGraph();

      const nextQueue = list && list.length ? list : queue.length ? queue : [track];
      const uid = trackUid(track);
      const foundIdx = nextQueue.findIndex((t) => trackUid(t) === uid);

      // Same track toggle play/pause
      if (currentTrack && trackUid(currentTrack) === uid && !list) {
        if (audio.paused) {
          await audio.play().catch(() => undefined);
        } else {
          audio.pause();
        }
        return;
      }

      if (list) {
        setQueue(nextQueue);
        setCurrentIndex(foundIdx >= 0 ? foundIdx : 0);
      } else if (foundIdx >= 0) {
        setCurrentIndex(foundIdx);
      } else {
        setQueue([...nextQueue, track]);
        setCurrentIndex(nextQueue.length);
      }

      setCurrentTimeMs(0);
      setDurationMs(track.duration_ms || 0);
      setIsBuffering(true);
      audio.src = buildStreamUrl(track, settings.audio_quality);
      audio.load();
      try {
        await audio.play();
        void api.recordHistory(track).then(() => {
          setHistoryTracks((prev) => [track, ...prev.filter((t) => trackUid(t) !== uid)].slice(0, 50));
        });
      } catch (e) {
        setIsBuffering(false);
        notify('Не удалось начать воспроизведение трека', 'error');
        console.error(e);
      }
    },
    [currentTrack, queue, settings.audio_quality, notify],
  );

  const handlePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    engineRef.current?.ensureGraph();
    if (audio.paused) {
      void audio.play().catch(() => undefined);
    } else {
      audio.pause();
    }
  }, [currentTrack]);

  const handleNext = useCallback(() => {
    if (!queue.length) return;
    let nextIdx = currentIndex + 1;
    if (shuffle && queue.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * queue.length);
      } while (nextIdx === currentIndex);
    } else if (nextIdx >= queue.length) {
      nextIdx = repeat ? 0 : -1;
    }
    if (nextIdx >= 0) {
      void playTrack(queue[nextIdx], queue);
    } else {
      setIsPlaying(false);
    }
  }, [queue, currentIndex, shuffle, repeat, playTrack]);

  const handlePrev = useCallback(() => {
    const audio = audioRef.current;
    if (!queue.length) return;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTimeMs(0);
      return;
    }
    const prevIdx = currentIndex > 0 ? currentIndex - 1 : queue.length - 1;
    void playTrack(queue[prevIdx], queue);
  }, [queue, currentIndex, playTrack]);

  const handleSeekMs = useCallback((ms: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, ms / 1000);
    setCurrentTimeMs(ms);
  }, []);

  const toggleMini = useCallback(async () => {
    const next = !miniMode;
    setMiniMode(next);
    try {
      if (window.pywebview?.api?.toggle_mini) {
        await window.pywebview.api.toggle_mini(next);
      }
    } catch {
      // Keep UI responsive even if native window bridge throws
    }
  }, [miniMode]);

  // Windows Media Keys (MediaSession API / SMTC)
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
      // ignore unsupported handlers
    }
  }, [currentTrack, handlePlayPause, handlePrev, handleNext]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        void toggleMini();
        return;
      }
      if (inInput) return;
      if (e.code === 'Space') {
        e.preventDefault();
        handlePlayPause();
      } else if (e.code === 'ArrowRight' && e.ctrlKey) {
        e.preventDefault();
        handleNext();
      } else if (e.code === 'ArrowLeft' && e.ctrlKey) {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePlayPause, handleNext, handlePrev, toggleMini]);

  // Open playlist details when switching view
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

  // Debounced autocomplete suggestions as user types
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

  // Close suggestions when clicking outside
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const openArtist = useCallback(
    async (artist: ArtistSummary) => {
      setShowSuggestions(false);
      setPrevViewBeforeArtist((cur) => (cur.kind === 'artist' ? cur : view));
      setView({ kind: 'artist' });
      setLoadingArtist(true);
      setActiveArtist(null);
      try {
        const detail = await api.getArtistDetail(artist.provider, artist.artist_id);
        setActiveArtist(detail);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Не удалось загрузить артиста', 'error');
      } finally {
        setLoadingArtist(false);
      }
    },
    [view, notify],
  );

  const openArtistByName = useCallback(
    async (name: string) => {
      setShowSuggestions(false);
      setPrevViewBeforeArtist((cur) => (cur.kind === 'artist' ? cur : view));
      setView({ kind: 'artist' });
      setLoadingArtist(true);
      setActiveArtist(null);
      try {
        const detail = await api.getArtistByName(name);
        setActiveArtist(detail);
      } catch (e) {
        notify(e instanceof Error ? e.message : `Артист «${name}» не найден`, 'error');
      } finally {
        setLoadingArtist(false);
      }
    },
    [view, notify],
  );

  const handleSearch = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    if (overrideQuery !== undefined) setQuery(overrideQuery);
    setShowSuggestions(false);
    setLastSearchedQuery(q);
    setActiveFilter('all');
    setView({ kind: 'search' });

    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;

    setSearching(true);
    setSearchTracks([]);
    setSearchArtists([]);
    setSearchMeta([]);
    setPendingProviders([...enabledProviders]);

    const perProvider = new Map<ProviderId, SearchProviderResult>();
    const artistMap = new Map<string, ArtistSummary>();

    const rebuildMerged = () => {
      const lists = enabledProviders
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
      setSearchArtists(Array.from(artistMap.values()));
      setSearchMeta(Array.from(perProvider.values()));
    };

    try {
      await api.streamSearch(
        q,
        enabledProviders,
        10,
        (res) => {
          perProvider.set(res.provider, res);
          for (const a of res.artists ?? []) {
            artistMap.set(`${a.provider}:${a.artist_id}`, a);
          }
          setPendingProviders((prev) => prev.filter((p) => p !== res.provider));
          rebuildMerged();
        },
        ctrl.signal,
      );
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      notify(e instanceof Error ? e.message : 'Ошибка поиска', 'error');
    } finally {
      if (searchAbortRef.current === ctrl) {
        setSearching(false);
        setPendingProviders([]);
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
      notify(res.liked ? 'Добавлено в «Избранное»' : 'Удалено из «Избранного»');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка', 'error');
    }
  };

  const handleCreatePlaylist = async () => {
    const name = newPlName.trim();
    if (!name) return;
    try {
      const pl = await api.createPlaylist(name);
      setNewPlName('');
      setNewPlModal(false);
      await refreshLibrary();
      setView({ kind: 'playlist', id: pl.id });
      notify(`Создан плейлист «${pl.name}»`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка создания', 'error');
    }
  };

  const handleAddToPlaylist = async (playlistId: string, track: Track) => {
    try {
      const updated = await api.addTrackToPlaylist(playlistId, track);
      await refreshLibrary();
      if (view.kind === 'playlist' && view.id === playlistId) {
        setActivePlaylist(updated);
      }
      notify(`Добавлено в «${updated.name}»`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка добавления', 'error');
    }
  };

  const handleRemoveFromPlaylist = async (track: Track) => {
    if (view.kind !== 'playlist') return;
    try {
      const updated = await api.removeTrackFromPlaylist(view.id, track.provider, track.track_id);
      setActivePlaylist(updated);
      await refreshLibrary();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка удаления', 'error');
    }
  };

  const handleDeletePlaylist = async (id: string) => {
    try {
      await api.deletePlaylist(id);
      await refreshLibrary();
      setView({ kind: 'search' });
      notify('Плейлист удалён');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка удаления', 'error');
    }
  };

  const handleSyncAccountPlaylist = async (provider: ProviderId, pl: PlaylistSummary) => {
    try {
      const saved = await api.syncAccountPlaylist(provider, pl.id);
      await refreshLibrary();
      notify(`Плейлист «${saved.name}» синхронизирован (${saved.track_count} треков)`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка синхронизации', 'error');
    }
  };

  const handleImported = (resp: ImportPlaylistResponse) => {
    void refreshLibrary();
    setView({ kind: 'playlist', id: resp.playlist.id });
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
          ? `Заменено треков без цензуры: ${res.replaced_count} (не найдено: ${res.not_found_count})`
          : `Цензурированных треков для замены не найдено (проверено: ${res.scanned})`,
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка поиска версий без цензуры', 'error');
    } finally {
      setReplacingCensored(false);
    }
  };

  const handleFindUncensoredSingle = async (track: Track) => {
    notify(`Ищем версию без цензуры: ${track.title}…`);
    try {
      const res = await api.findUncensoredTrack(track, settings.prefer_explicit);
      if (!res.found || !res.track) {
        notify(res.reason || 'Версия без цензуры не найдена', 'error');
        return;
      }
      notify(`${res.reason} (${Math.round(res.score)}%)`);
      await playTrack(res.track, [res.track]);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка поиска', 'error');
    }
  };

  const handleRevertTrack = async (track: Track) => {
    if (view.kind !== 'playlist') return;
    try {
      const updated = await api.revertReplacedTrack(view.id, track.provider, track.track_id);
      setActivePlaylist(updated);
      await refreshLibrary();
      notify('Возвращён исходный трек');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Не удалось вернуть оригинал', 'error');
    }
  };

  const filteredSearchTracks = useMemo(() => {
    if (activeFilter === 'all') return searchTracks;
    return searchTracks.filter((t) => t.provider === activeFilter);
  }, [searchTracks, activeFilter]);

  const connectedAccountsCount = providers.filter((p) => p.account?.connected).length;

  // Audio element always mounted so playback survives mini-mode switch
  const audioNode = (
    <audio
      ref={audioRef}
      crossOrigin="anonymous"
      onPlay={() => setIsPlaying(true)}
      onPause={() => setIsPlaying(false)}
      onWaiting={() => setIsBuffering(true)}
      onCanPlay={() => setIsBuffering(false)}
      onPlaying={() => setIsBuffering(false)}
      onTimeUpdate={(e) => setCurrentTimeMs(e.currentTarget.currentTime * 1000)}
      onLoadedMetadata={(e) => {
        if (isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
          setDurationMs(e.currentTarget.duration * 1000);
        }
      }}
      onEnded={() => {
        if (repeat && queue.length === 1 && audioRef.current) {
          audioRef.current.currentTime = 0;
          void audioRef.current.play();
        } else {
          handleNext();
        }
      }}
      onError={() => {
        setIsBuffering(false);
        setIsPlaying(false);
        if (currentTrack) {
          notify(`Ошибка потока: ${currentTrack.title} (${currentTrack.provider})`, 'error');
        }
      }}
    />
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-canvas text-zinc-100">
      {audioNode}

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
        <>
      {/* Main layout */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Sidebar */}
        <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-surface">
          <div className="flex items-center gap-2.5 px-4 py-4">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-black">
              <Disc3 className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-zinc-100">Unison</div>
              <div className="text-[10px] text-zinc-500">Multi-platform Audio</div>
            </div>
          </div>

          <nav className="space-y-0.5 px-2.5">
            <SidebarItem
              active={view.kind === 'search'}
              icon={<Search className="h-4 w-4" />}
              label="Поиск"
              onClick={() => setView({ kind: 'search' })}
            />
            <SidebarItem
              active={view.kind === 'accounts'}
              icon={<UserCircle2 className="h-4 w-4" />}
              label="Аккаунты"
              badge={connectedAccountsCount > 0 ? `${connectedAccountsCount}` : undefined}
              onClick={() => setView({ kind: 'accounts' })}
            />
            <SidebarItem
              active={view.kind === 'import'}
              icon={<ArrowRightLeft className="h-4 w-4" />}
              label="Импорт / Перенос"
              onClick={() => setView({ kind: 'import' })}
            />
            <SidebarItem
              active={view.kind === 'liked'}
              icon={<Heart className="h-4 w-4" />}
              label="Избранное"
              count={likedTracks.length || undefined}
              onClick={() => setView({ kind: 'liked' })}
            />
            <SidebarItem
              active={view.kind === 'history'}
              icon={<Clock className="h-4 w-4" />}
              label="История"
              onClick={() => setView({ kind: 'history' })}
            />
            <SidebarItem
              active={view.kind === 'settings'}
              icon={<Settings className="h-4 w-4" />}
              label="Настройки"
              badge={settings.proxy_enabled ? 'PX' : undefined}
              onClick={() => setView({ kind: 'settings' })}
            />
          </nav>

          <div className="mt-5 flex items-center justify-between px-4 pb-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Общие плейлисты
            </span>
            <button
              onClick={() => setNewPlModal(true)}
              className="rounded p-1 text-zinc-400 transition hover:bg-hover hover:text-zinc-100"
              title="Создать плейлист"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-4">
            {playlists.length === 0 ? (
              <div className="px-2 py-3 text-xs text-zinc-500">
                Создайте плейлист или синхронизируйте из Яндекс Музыки.
              </div>
            ) : (
              playlists.map((pl) => (
                <button
                  key={pl.id}
                  onClick={() => setView({ kind: 'playlist', id: pl.id })}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ${
                    view.kind === 'playlist' && view.id === pl.id
                      ? 'bg-accent-soft font-medium text-accent'
                      : 'text-zinc-300 hover:bg-hover'
                  }`}
                >
                  <span className="truncate">{pl.name}</span>
                  <span className="ml-2 shrink-0 text-[10px] text-zinc-500">{pl.track_count}</span>
                </button>
              ))
            )}
          </div>
        </aside>

        {/* Center Content */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Top search bar with live autocomplete */}
          <header className="relative z-20 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-canvas/90 px-6 backdrop-blur">
            <div ref={searchBoxRef} className="relative flex max-w-xl flex-1 items-center">
              <Search className="pointer-events-none absolute left-3 h-4 w-4 text-zinc-500" />
              <input
                value={query}
                onFocus={() => setShowSuggestions(true)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShowSuggestions(true);
                }}
                onKeyDown={(e) => {
                  const list = suggestions?.suggestions ?? [];
                  if (e.key === 'ArrowDown' && list.length) {
                    e.preventDefault();
                    setSuggestIdx((i) => (i + 1) % list.length);
                  } else if (e.key === 'ArrowUp' && list.length) {
                    e.preventDefault();
                    setSuggestIdx((i) => (i <= 0 ? list.length - 1 : i - 1));
                  } else if (e.key === 'Escape') {
                    setShowSuggestions(false);
                  } else if (e.key === 'Enter') {
                    const pick = suggestIdx >= 0 && list[suggestIdx] ? list[suggestIdx] : undefined;
                    void handleSearch(pick);
                  }
                }}
                placeholder="Найти трек или артиста сразу на всех платформах…"
                className="w-full rounded-lg border border-border bg-surface py-2 pl-9 pr-20 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
              />
              <button
                onClick={() => void handleSearch()}
                disabled={!query.trim()}
                className="absolute right-1.5 rounded-md bg-elevated px-3 py-1 text-xs font-medium text-zinc-200 transition hover:bg-accent hover:text-black disabled:opacity-40"
              >
                {searching ? '…' : 'Найти'}
              </button>

              {showSuggestions &&
                suggestions &&
                query.trim().length >= 2 &&
                (suggestions.suggestions.length > 0 ||
                  suggestions.artists.length > 0 ||
                  suggestions.best_track) && (
                  <div className="absolute left-0 right-0 top-11 z-40 overflow-hidden rounded-xl border border-border bg-elevated shadow-2xl">
                    {suggestions.artists.map((a) => (
                      <button
                        key={`${a.provider}:${a.artist_id}`}
                        onClick={() => void openArtist(a)}
                        className="flex w-full items-center gap-3 border-b border-border/60 px-3.5 py-2.5 text-left transition hover:bg-hover"
                      >
                        <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-canvas">
                          {a.avatar_url ? (
                            <img src={a.avatar_url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-zinc-500">
                              <UserRound className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold text-zinc-100">{a.name}</div>
                          <div className="text-[11px] text-accent">Исполнитель • открыть карточку</div>
                        </div>
                        <ProviderBadge provider={a.provider} compact />
                      </button>
                    ))}

                    {suggestions.best_track && (
                      <button
                        onClick={() => {
                          setShowSuggestions(false);
                          void playTrack(suggestions.best_track!, [suggestions.best_track!]);
                        }}
                        className="flex w-full items-center gap-3 border-b border-border/60 px-3.5 py-2 text-left transition hover:bg-hover"
                      >
                        <div className="h-8 w-8 shrink-0 overflow-hidden rounded bg-canvas">
                          {suggestions.best_track.artwork_url && (
                            <img src={suggestions.best_track.artwork_url} alt="" className="h-full w-full object-cover" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-zinc-100">
                            {suggestions.best_track.title}
                          </div>
                          <div className="truncate text-[11px] text-zinc-400">
                            {suggestions.best_track.artists.join(', ')}
                          </div>
                        </div>
                        <span className="text-[10px] text-zinc-500">Включить</span>
                      </button>
                    )}

                    <div className="py-1">
                      {suggestions.suggestions.map((s, i) => (
                        <button
                          key={s}
                          onClick={() => void handleSearch(s)}
                          className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs transition ${
                            i === suggestIdx ? 'bg-accent-soft text-accent' : 'text-zinc-200 hover:bg-hover'
                          }`}
                        >
                          <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                          <span className="truncate">{s}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
            </div>

            <div className="hidden items-center gap-1.5 xl:flex">
              {SEARCH_PROVIDERS.map((pid) => {
                const on = enabledProviders.includes(pid);
                return (
                  <button
                    key={pid}
                    onClick={() => {
                      setEnabledProviders((prev) =>
                        prev.includes(pid)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== pid)
                            : prev
                          : [...prev, pid],
                      );
                    }}
                    className={`rounded-full transition ${on ? 'opacity-100' : 'opacity-35 hover:opacity-70'}`}
                    title={on ? 'Включено в поиск' : 'Выключено из поиска'}
                  >
                    <ProviderBadge provider={pid} compact />
                  </button>
                );
              })}
            </div>
          </header>

          {/* Scrollable view body */}
          <div className="flex-1 overflow-y-auto px-6 py-5">
            {view.kind === 'search' && (
              <div className="mx-auto max-w-5xl space-y-5">
                {connectedAccountsCount === 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ffcc00]/25 bg-[#ffcc00]/8 px-4 py-3">
                    <div className="text-xs text-zinc-200">
                      <span className="font-semibold text-[#ffd84d]">Подключите свои аккаунты</span> — Яндекс Музыку, Spotify, VK, SoundCloud или YouTube, чтобы подтянуть лайки и плейлисты.
                    </div>
                    <button
                      onClick={() => setView({ kind: 'accounts' })}
                      className="rounded-lg bg-[#ffcc00] px-3 py-1.5 text-xs font-semibold text-black transition hover:brightness-105"
                    >
                      Подключить аккаунт
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-semibold text-zinc-100">
                      {lastSearchedQuery ? `Результаты: «${lastSearchedQuery}»` : 'Единый поиск'}
                    </h2>
                    {(searchMeta.length > 0 || pendingProviders.length > 0) && (
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                        {searchMeta.map((m) => (
                          <span key={m.provider} className="inline-flex items-center gap-1.5">
                            <ProviderBadge provider={m.provider} compact />
                            {m.error ? (
                              <span className="text-red-400">{m.error}</span>
                            ) : (
                              <span className="tabular-nums text-zinc-400">
                                {m.tracks.length} ({m.elapsed_ms} мс{m.cached ? ' ⚡' : ''})
                              </span>
                            )}
                          </span>
                        ))}
                        {pendingProviders.map((pid) => (
                          <span key={`p-${pid}`} className="inline-flex items-center gap-1 text-zinc-500">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            {pid === 'yandex' ? 'Яндекс' : pid === 'youtube' ? 'YouTube' : pid === 'soundcloud' ? 'SoundCloud' : pid}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {searchTracks.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setActiveFilter('all')}
                        className={`rounded-full border px-2.5 py-1 text-xs transition ${
                          activeFilter === 'all'
                            ? 'border-accent/40 bg-accent-soft text-accent'
                            : 'border-border text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        Все ({searchTracks.length})
                      </button>
                      {SEARCH_PROVIDERS.map((pid) => {
                        const cnt = searchTracks.filter((t) => t.provider === pid).length;
                        if (!cnt) return null;
                        return (
                          <button
                            key={pid}
                            onClick={() => setActiveFilter(pid)}
                            className={`rounded-full border px-2.5 py-1 text-xs transition ${
                              activeFilter === pid
                                ? 'border-accent/40 bg-accent-soft text-accent'
                                : 'border-border text-zinc-400 hover:text-zinc-100'
                            }`}
                          >
                            {pid === 'yandex'
                              ? 'Яндекс'
                              : pid === 'spotify'
                              ? 'Spotify'
                              : pid === 'vk'
                              ? 'VK'
                              : pid === 'youtube'
                              ? 'YouTube'
                              : 'SoundCloud'}{' '}
                            ({cnt})
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Artists strip */}
                {searchArtists.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                      Исполнители
                    </div>
                    <div className="flex gap-3 overflow-x-auto pb-1">
                      {searchArtists.map((a) => (
                        <button
                          key={`${a.provider}:${a.artist_id}`}
                          onClick={() => void openArtist(a)}
                          className="flex w-32 shrink-0 flex-col items-center rounded-xl border border-border bg-surface p-3 text-center transition hover:border-accent/50 hover:bg-hover/60"
                        >
                          <div className="h-16 w-16 overflow-hidden rounded-full bg-elevated">
                            {a.avatar_url ? (
                              <img src={a.avatar_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-zinc-600">
                                <UserRound className="h-6 w-6" />
                              </div>
                            )}
                          </div>
                          <span className="mt-2 w-full truncate text-xs font-semibold text-zinc-100">
                            {a.name}
                          </span>
                          <span className="mt-0.5 w-full truncate text-[10px] capitalize text-zinc-500">
                            {a.genres[0] || (a.provider === 'yandex' ? 'Яндекс' : 'Spotify')}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {searching && searchTracks.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-sm text-zinc-400">
                    <Loader2 className="mb-3 h-6 w-6 animate-spin text-accent" />
                    Ищем сразу на всех платформах…
                  </div>
                ) : (
                  <TrackList
                    tracks={filteredSearchTracks}
                    currentTrack={currentTrack}
                    isPlaying={isPlaying}
                    likedSet={likedSet}
                    playlists={playlists}
                    onPlay={playTrack}
                    onToggleLike={handleToggleLike}
                    onAddToPlaylist={handleAddToPlaylist}
                    onFindUncensored={handleFindUncensoredSingle}
                    onOpenArtistName={(n) => void openArtistByName(n)}
                    emptyMessage="Введите название трека или артиста сверху и нажмите Enter."
                  />
                )}
              </div>
            )}

            {view.kind === 'artist' && (
              <ArtistView
                artist={activeArtist}
                loading={loadingArtist}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                likedSet={likedSet}
                playlists={playlists}
                onBack={() => setView(prevViewBeforeArtist)}
                onPlay={playTrack}
                onToggleLike={handleToggleLike}
                onAddToPlaylist={handleAddToPlaylist}
                onFindUncensored={handleFindUncensoredSingle}
                onOpenArtist={(a) => void openArtist(a)}
                onOpenArtistName={(n) => void openArtistByName(n)}
                notify={notify}
              />
            )}

            {view.kind === 'accounts' && (
              <AccountsView
                providers={providers}
                onRefreshProviders={refreshProviders}
                onOpenAccountPlaylist={(provider, pl) =>
                  setView({ kind: 'account_playlist', provider, id: pl.id, name: pl.name })
                }
                onSyncAccountPlaylist={handleSyncAccountPlaylist}
                notify={notify}
              />
            )}

            {view.kind === 'import' && <ImportView onImported={handleImported} notify={notify} />}

            {view.kind === 'settings' && (
              <SettingsView settings={settings} onChange={updateSettings} notify={notify} />
            )}

            {view.kind === 'liked' && (
              <div className="mx-auto max-w-5xl space-y-4">
                <h2 className="text-xl font-semibold text-zinc-100">Избранное (все платформы)</h2>
                <TrackList
                  tracks={likedTracks}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  likedSet={likedSet}
                  playlists={playlists}
                  onPlay={playTrack}
                  onToggleLike={handleToggleLike}
                  onAddToPlaylist={handleAddToPlaylist}
                  onFindUncensored={handleFindUncensoredSingle}
                  onOpenArtistName={(n) => void openArtistByName(n)}
                  emptyMessage="Нажимайте ♥ на треках из любого сервиса — они соберутся здесь."
                />
              </div>
            )}

            {view.kind === 'history' && (
              <div className="mx-auto max-w-5xl space-y-4">
                <h2 className="text-xl font-semibold text-zinc-100">История прослушивания</h2>
                <TrackList
                  tracks={historyTracks}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  likedSet={likedSet}
                  playlists={playlists}
                  onPlay={playTrack}
                  onToggleLike={handleToggleLike}
                  onAddToPlaylist={handleAddToPlaylist}
                  onFindUncensored={handleFindUncensoredSingle}
                  onOpenArtistName={(n) => void openArtistByName(n)}
                  emptyMessage="История пока пуста."
                />
              </div>
            )}

            {(view.kind === 'playlist' || view.kind === 'account_playlist') && (
              <div className="mx-auto max-w-5xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {view.kind === 'account_playlist' && (
                      <button
                        onClick={() => setView({ kind: 'accounts' })}
                        className="rounded-lg border border-border bg-surface p-2 text-zinc-300 hover:bg-hover"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                    )}
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-xl font-semibold text-zinc-100">
                          {activePlaylist?.name || (view.kind === 'account_playlist' ? view.name : 'Загрузка…')}
                        </h2>
                        {view.kind === 'account_playlist' && <ProviderBadge provider={view.provider} compact />}
                      </div>
                      {activePlaylist && (
                        <p className="mt-0.5 text-xs text-zinc-400">
                          {activePlaylist.track_count} треков
                          {activePlaylist.description ? ` • ${activePlaylist.description}` : ''}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {view.kind === 'account_playlist' && activePlaylist && (
                      <button
                        onClick={() => void handleSyncAccountPlaylist(view.provider, activePlaylist)}
                        className="rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-black hover:brightness-110"
                      >
                        Сохранить в библиотеку
                      </button>
                    )}
                    {view.kind === 'playlist' && activePlaylist && (
                      <>
                        <label
                          className="hidden cursor-pointer items-center gap-1.5 text-[11px] text-zinc-400 lg:flex"
                          title="Также искать Explicit-версии для треков без явной пометки Clean"
                        >
                          <input
                            type="checkbox"
                            checked={checkNonExplicit}
                            onChange={(e) => setCheckNonExplicit(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#eab308]"
                          />
                          Искать Explicit для всех
                        </label>
                        <button
                          onClick={() => void handleReplaceCensored(activePlaylist.id)}
                          disabled={replacingCensored}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                          title="Найти и заменить цензурированные/недоступные треки в этом плейлисте"
                        >
                          {replacingCensored ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5" />
                          )}
                          Без цензуры
                        </button>
                        <button
                          onClick={() => void handleDeletePlaylist(activePlaylist.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-zinc-300 hover:border-red-500/40 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Удалить
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {loadingPlaylist ? (
                  <div className="flex items-center justify-center py-20 text-sm text-zinc-400">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin text-accent" /> Загружаем треки…
                  </div>
                ) : (
                  <TrackList
                    tracks={activePlaylist?.tracks || []}
                    currentTrack={currentTrack}
                    isPlaying={isPlaying}
                    likedSet={likedSet}
                    playlists={playlists}
                    onPlay={playTrack}
                    onToggleLike={handleToggleLike}
                    onAddToPlaylist={handleAddToPlaylist}
                    onRemoveFromPlaylist={view.kind === 'playlist' ? handleRemoveFromPlaylist : undefined}
                    onFindUncensored={handleFindUncensoredSingle}
                    onRevertTrack={view.kind === 'playlist' ? handleRevertTrack : undefined}
                    onOpenArtistName={(n) => void openArtistByName(n)}
                    emptyMessage="В этом плейлисте пока нет треков."
                  />
                )}
              </div>
            )}
          </div>
        </main>

        {/* Right Drawer: Lyrics / Equalizer */}
        {rightTab && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-surface">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-3">
              <div className="flex gap-1">
                <button
                  onClick={() => setRightTab('lyrics')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                    rightTab === 'lyrics' ? 'bg-accent-soft text-accent' : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <Mic2 className="h-3.5 w-3.5" /> Текст
                </button>
                <button
                  onClick={() => setRightTab('eq')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                    rightTab === 'eq' ? 'bg-accent-soft text-accent' : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" /> EQ
                </button>
              </div>
              <button
                onClick={() => setRightTab(null)}
                className="rounded p-1 text-zinc-400 hover:bg-hover hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {rightTab === 'lyrics' ? (
                <LyricsPanel
                  lyrics={lyrics}
                  loading={loadingLyrics}
                  currentTimeMs={currentTimeMs}
                  onSeekMs={handleSeekMs}
                />
              ) : (
                <EqPanel
                  enabled={settings.eq_enabled}
                  preset={settings.eq_preset}
                  gains={settings.eq_gains}
                  preampDb={settings.preamp_db}
                  balance={settings.balance}
                  presets={eqPresets}
                  isPlaying={isPlaying}
                  engineRef={engineRef}
                  onChange={updateSettings}
                />
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom player bar */}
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
        rightTab={rightTab}
        onPlayPause={handlePlayPause}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeekMs={handleSeekMs}
        onVolume={(v) => updateSettings({ volume: v })}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onToggleRepeat={() => setRepeat((r) => !r)}
        onToggleLike={() => currentTrack && void handleToggleLike(currentTrack)}
        onToggleRightTab={(tab) => setRightTab((cur) => (cur === tab ? null : tab))}
        onToggleMini={() => void toggleMini()}
      />

      {/* New playlist modal */}
      {newPlModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-elevated p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-zinc-100">Новый общий плейлист</h3>
            <p className="mt-1 text-xs text-zinc-400">
              Сюда можно добавлять треки одновременно из Яндекс Музыки, YouTube и SoundCloud.
            </p>
            <input
              autoFocus
              value={newPlName}
              onChange={(e) => setNewPlName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleCreatePlaylist()}
              placeholder="Например: Ночной драйв"
              className="mt-4 w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setNewPlModal(false)}
                className="rounded-lg px-3 py-1.5 text-xs text-zinc-400 hover:bg-hover hover:text-zinc-100"
              >
                Отмена
              </button>
              <button
                onClick={() => void handleCreatePlaylist()}
                disabled={!newPlName.trim()}
                className="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-black hover:brightness-110 disabled:opacity-50"
              >
                Создать
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toasts */}
      <div className="pointer-events-none fixed bottom-24 right-5 z-50 flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-lg border px-3.5 py-2 text-xs font-medium shadow-xl ${
              t.tone === 'error'
                ? 'border-red-500/40 bg-red-950/90 text-red-200'
                : 'border-border bg-elevated/95 text-zinc-100'
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
        </>
      )}
    </div>
  );
}

function SidebarItem({
  active,
  icon,
  label,
  count,
  badge,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  count?: number;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition ${
        active ? 'bg-accent-soft font-medium text-accent' : 'text-zinc-300 hover:bg-hover hover:text-zinc-100'
      }`}
    >
      <span className="flex items-center gap-2.5">
        {icon}
        {label}
      </span>
      {badge && (
        <span className="rounded bg-[#ffcc00]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#ffd84d]">
          {badge}
        </span>
      )}
      {count !== undefined && <span className="text-xs text-zinc-500">{count}</span>}
    </button>
  );
}
