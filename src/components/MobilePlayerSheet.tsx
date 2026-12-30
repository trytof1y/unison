import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Disc3,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Mic2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Quote,
  Repeat,
  Shield,
  ShieldOff,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Timer,
  UserRound,
  X,
} from 'lucide-react';
import type { LyricsResult, PlaylistSummary, QueueSource, SettingsPayload, Track } from '../types';
import { formatDuration, trackUid } from '../lib/api';
import { tr } from '../lib/i18n';
import { getProviderLabel } from './ProviderBadge';
import { LyricsPanel } from './LyricsPanel';
import { EqPanel } from './EqPanel';
import type { AudioEngine } from '../lib/audioEngine';

interface MobilePlayerSheetProps {
  open: boolean;
  track: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTimeMs: number;
  durationMs: number;
  shuffle: boolean;
  repeat: boolean;
  liked: boolean;
  lyrics: LyricsResult | null;
  loadingLyrics: boolean;
  switchingLyricsSource: boolean;
  blacklistActive: boolean;
  blacklistBusy: boolean;
  isUncensored: boolean;
  shieldBusy: boolean;
  settings: SettingsPayload;
  eqPresets: Record<string, number[]>;
  playlists: PlaylistSummary[];
  queue?: Track[];
  queueSource?: QueueSource | null;
  currentIndex?: number;
  sleepTimerMode: number | 'track' | null;
  sleepRemainingSec: number | null;
  engineRef: React.MutableRefObject<AudioEngine | null>;
  onClose: () => void;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onPlayTrack?: (track: Track, list: Track[]) => void;
  onSeekMs: (ms: number) => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onToggleLike: () => void;
  onToggleBlacklist: () => void;
  onToggleShield: () => void;
  onSelectLyricsSource: (sourceId: string) => void;
  onUpdateSettings: (patch: Partial<SettingsPayload>) => void;
  onOpenArtistName: (name: string) => void;
  onOpenAlbum?: (track: Track) => void;
  onAddToPlaylist?: (playlistId: string, track: Track) => void;
  onOpenQueue: () => void;
  onOpenBlacklistRule?: () => void;
  onOpenQuoteCard?: () => void;
  onSetSleepTimer?: (mode: number | 'track' | null) => void;
}

function formatSleepLeft(sec: number | null): string {
  if (sec == null || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MobilePlayerSheet({
  open,
  track,
  isPlaying,
  isBuffering,
  currentTimeMs,
  durationMs,
  shuffle,
  repeat,
  liked,
  lyrics,
  loadingLyrics,
  switchingLyricsSource,
  blacklistActive,
  blacklistBusy,
  isUncensored,
  shieldBusy,
  settings,
  eqPresets,
  playlists,
  queue = [],
  queueSource = null,
  currentIndex = -1,
  sleepTimerMode,
  sleepRemainingSec,
  engineRef,
  onClose,
  onPlayPause,
  onPrev,
  onNext,
  onPlayTrack,
  onSeekMs,
  onToggleShuffle,
  onToggleRepeat,
  onToggleLike,
  onToggleBlacklist,
  onToggleShield,
  onSelectLyricsSource,
  onUpdateSettings,
  onOpenArtistName,
  onOpenAlbum,
  onAddToPlaylist,
  onOpenQueue,
  onOpenBlacklistRule,
  onOpenQuoteCard,
  onSetSleepTimer,
}: MobilePlayerSheetProps) {
  const [tab, setTab] = useState<'cover' | 'lyrics' | 'eq'>('cover');
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPage, setMenuPage] = useState<'main' | 'playlist' | 'sleep'>('main');
  const [queueOpen, setQueueOpen] = useState(false);
  const [queueDragX, setQueueDragX] = useState(0);
  const queueTouchStartX = useRef<number | null>(null);
  const queueTouchStartY = useRef<number | null>(null);
  const queueAxisRef = useRef<'none' | 'h' | 'v'>('none');

  const touchStartY = useRef<number | null>(null);
  const touchStartX = useRef<number | null>(null);
  const dragAxisRef = useRef<'none' | 'v' | 'h'>('none');

  // Smooth mount/unmount slide-up & slide-down transitions
  useEffect(() => {
    if (open) {
      setMounted(true);
      setDragY(0);
      setIsDragging(false);
      const id = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true));
      });
      return () => cancelAnimationFrame(id);
    } else {
      setVisible(false);
      setMenuOpen(false);
      setMenuPage('main');
      setQueueOpen(false);
      setQueueDragX(0);
      const timer = window.setTimeout(() => {
        setMounted(false);
        setTab('cover');
        setDragY(0);
        setIsDragging(false);
      }, 360);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  // Capture-phase Android back navigation: submenu -> menu -> queue -> tab -> sheet
  useEffect(() => {
    if (!open) return;
    const onNativeBack = (e: Event) => {
      if (menuOpen) {
        e.stopImmediatePropagation();
        e.preventDefault();
        if (menuPage !== 'main') setMenuPage('main');
        else setMenuOpen(false);
        return;
      }
      if (queueOpen) {
        e.stopImmediatePropagation();
        e.preventDefault();
        setQueueOpen(false);
        return;
      }
      if (tab !== 'cover') {
        e.stopImmediatePropagation();
        e.preventDefault();
        setTab('cover');
        return;
      }
    };
    window.addEventListener('unison-back', onNativeBack, true);
    return () => window.removeEventListener('unison-back', onNativeBack, true);
  }, [open, menuOpen, menuPage, queueOpen, tab]);

  if (!mounted) return null;

  const safeDur = Math.max(durationMs || track?.duration_ms || 0, 1);
  const pct = Math.min(100, Math.max(0, (currentTimeMs / safeDur) * 100));
  const hasLyrics = Boolean(lyrics?.found);
  const hasAlbum = Boolean(track?.album_id || track?.extra?.album_id);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (menuOpen || queueOpen) return;
    const t = e.target;
    if (t instanceof Element && t.closest('input[type="range"], button')) return;
    const fromHeader = t instanceof Element && Boolean(t.closest('[data-player-drag-handle]'));
    if (tab !== 'cover' && !fromHeader) return;
    touchStartY.current = e.touches[0].clientY;
    touchStartX.current = e.touches[0].clientX;
    dragAxisRef.current = 'none';
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartY.current === null || touchStartX.current === null || menuOpen || queueOpen) return;
    const dy = e.touches[0].clientY - touchStartY.current;
    const dx = Math.abs(e.touches[0].clientX - touchStartX.current);
    if (dragAxisRef.current === 'none' && (Math.abs(dy) > 8 || dx > 8)) {
      dragAxisRef.current = Math.abs(dy) > dx ? 'v' : 'h';
    }
    if (dragAxisRef.current === 'v' && dy > 0) {
      setIsDragging(true);
      setDragY(Math.min(dy, window.innerHeight * 0.65));
    }
  };

  const handleTouchEnd = () => {
    if (dragAxisRef.current === 'v' && dragY > 110) {
      setIsDragging(false);
      setDragY(0);
      onClose();
    } else {
      setIsDragging(false);
      setDragY(0);
    }
    touchStartY.current = null;
    touchStartX.current = null;
    dragAxisRef.current = 'none';
  };

  const closeMenu = () => {
    setMenuOpen(false);
    setMenuPage('main');
  };

  const translateStyle = visible
    ? dragY > 0
      ? `translate3d(0, ${dragY}px, 0)`
      : 'translate3d(0, 0, 0)'
    : 'translate3d(0, 100%, 0)';

  const queueHeading =
    queueSource?.kind === 'playlist'
      ? queueSource.title || tr('Плейлист', 'Playlist')
      : queueSource?.kind === 'album'
      ? queueSource.title || tr('Альбом', 'Album')
      : tr('Очередь', 'Queue');

  return (
    <div
      className="mobile-glass-fullscreen fixed inset-0 z-50 flex flex-col text-ink md:hidden"
      style={{
        transform: translateStyle,
        opacity: visible ? Math.max(0.35, 1 - dragY / (window.innerHeight * 1.1)) : 0.92,
        transition: isDragging
          ? 'none'
          : 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease',
        paddingTop: 'max(10px, var(--safe-top, env(safe-area-inset-top, 24px)))',
        paddingBottom: 'calc(max(20px, var(--safe-bottom, env(safe-area-inset-bottom, 16px))) + 8px)',
        willChange: 'transform',
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top Grab Handle & Header */}
      <div data-player-drag-handle className="flex shrink-0 flex-col items-center px-4 pb-1">
        <div className="mb-2.5 h-1 w-10 rounded-full bg-ink/20" />
        <div className="flex w-full items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Свернуть плеер', 'Collapse player')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink/70 active:bg-ink/10"
          >
            <ChevronDown className="h-6 w-6" />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <div className="text-[0.6rem] font-semibold uppercase tracking-[0.2em] text-ink/45">
              {tr('Сейчас играет', 'Now playing')}
            </div>
            {track && (
              <div className="mt-0.5 truncate text-xs font-medium text-ink/75">
                {getProviderLabel(track.provider)}
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={!track}
            onClick={() => {
              setMenuPage('main');
              setMenuOpen(true);
            }}
            aria-label={tr('Ещё', 'More')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink/70 active:bg-ink/10 disabled:opacity-30"
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Content Area: Cover / Lyrics / EQ */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-3">
        {tab === 'cover' && (
          <div
            onClick={() => hasLyrics && setTab('lyrics')}
            className="aspect-square max-h-full w-full max-w-[20.5rem] overflow-hidden rounded-[1.75rem] border border-ink/10 bg-ink/[0.06] shadow-[0_24px_60px_rgba(0,0,0,0.45)] transition-transform duration-300"
            style={{
              transform: isPlaying ? 'scale(1)' : 'scale(0.94)',
            }}
          >
            {track?.artwork_url ? (
              <img
                src={track.artwork_url}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-ink/25">
                <Music2 className="h-20 w-20" />
              </div>
            )}
          </div>
        )}

        {tab === 'lyrics' && (
          <div
            className="h-full w-full overflow-y-auto px-2 py-2"
            style={{
              WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 16%, black 84%, transparent 100%)',
              maskImage: 'linear-gradient(to bottom, transparent 0%, black 16%, black 84%, transparent 100%)',
            }}
          >
            <LyricsPanel
              lyrics={lyrics}
              loading={loadingLyrics}
              active
              variant="gravity"
              switchingSource={switchingLyricsSource}
              onSelectSource={onSelectLyricsSource}
              currentTimeMs={currentTimeMs}
              onSeekMs={onSeekMs}
            />
          </div>
        )}

        {tab === 'eq' && (
          <div className="h-full w-full overflow-y-auto px-2 py-1">
            <EqPanel
              enabled={settings.eq_enabled}
              gains={settings.eq_gains}
              preset={settings.eq_preset}
              preampDb={settings.preamp_db}
              balance={settings.balance}
              presets={eqPresets}
              isPlaying={isPlaying}
              engineRef={engineRef}
              onChange={(patch) => onUpdateSettings(patch)}
            />
          </div>
        )}
      </div>

      {/* Bottom Controls Block */}
      <div className="shrink-0 px-6 pb-1 pt-2">
        {/* Track Info + Like */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-[1.3rem] font-bold leading-tight tracking-tight">
                {track?.title || tr('Выберите трек', 'Select a track')}
              </span>
              {track?.explicit && (
                <span className="shrink-0 rounded bg-ink/15 px-1.5 py-0.5 text-[0.6rem] font-bold leading-none">E</span>
              )}
            </div>
            <div className="mt-1 truncate text-sm text-ink/60">
              {track?.artists?.length ? (
                track.artists.map((a, i) => (
                  <span key={`${a}-${i}`}>
                    {i > 0 && ', '}
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenArtistName(a);
                      }}
                      className="active:underline"
                    >
                      {a}
                    </button>
                  </span>
                ))
              ) : (
                tr('Неизвестный исполнитель', 'Unknown artist')
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={!track}
            onClick={onToggleLike}
            aria-label={tr('В избранное', 'Favorite')}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-90 ${
              liked ? 'text-ink' : 'text-ink/40'
            }`}
          >
            <Heart className={`h-6 w-6 ${liked ? 'fill-current' : ''}`} />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="mt-5">
          <div className="relative flex h-6 items-center">
            <div className="h-[3px] w-full overflow-hidden rounded-full bg-ink/15">
              <div
                className="h-full rounded-full bg-ink"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div
              className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink shadow-md"
              style={{ left: `${pct}%` }}
            />
            <input
              type="range"
              min={0}
              max={safeDur}
              step={250}
              value={Math.min(currentTimeMs, safeDur)}
              onChange={(e) => onSeekMs(Number(e.target.value))}
              disabled={!track}
              className="absolute inset-0 h-full w-full opacity-0"
              aria-label={tr('Позиция воспроизведения', 'Playback position')}
            />
          </div>
          <div className="mt-0.5 flex justify-between tabular-nums text-[0.72rem] font-medium text-ink/50">
            <span>{formatDuration(currentTimeMs)}</span>
            <span>{formatDuration(durationMs || track?.duration_ms || 0)}</span>
          </div>
        </div>

        {/* Main Transport Controls */}
        <div className="mt-4 flex items-center justify-between">
          <button
            type="button"
            onClick={onToggleShuffle}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition ${
              shuffle ? 'bg-ink text-canvas' : 'text-ink/50 active:bg-ink/10'
            }`}
            aria-label={tr('Перемешать', 'Shuffle')}
          >
            <Shuffle className="h-5 w-5" />
          </button>

          <button
            type="button"
            disabled={!track}
            onClick={onPrev}
            className="flex h-12 w-12 items-center justify-center rounded-full text-ink transition active:scale-90 disabled:opacity-30"
            aria-label={tr('Предыдущий', 'Previous')}
          >
            <SkipBack className="h-7 w-7 fill-current" />
          </button>

          <button
            type="button"
            disabled={!track}
            onClick={onPlayPause}
            className="flex h-[4.25rem] w-[4.25rem] items-center justify-center rounded-full bg-ink text-canvas shadow-lg transition active:scale-95 disabled:opacity-30"
            aria-label={isPlaying ? tr('Пауза', 'Pause') : tr('Воспроизвести', 'Play')}
          >
            {isBuffering ? (
              <Loader2 className="h-7 w-7 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-7 w-7 fill-current" />
            ) : (
              <Play className="h-7 w-7 translate-x-[2px] fill-current" />
            )}
          </button>

          <button
            type="button"
            disabled={!track}
            onClick={onNext}
            className="flex h-12 w-12 items-center justify-center rounded-full text-ink transition active:scale-90 disabled:opacity-30"
            aria-label={tr('Следующий', 'Next')}
          >
            <SkipForward className="h-7 w-7 fill-current" />
          </button>

          <button
            type="button"
            onClick={onToggleRepeat}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition ${
              repeat ? 'bg-ink text-canvas' : 'text-ink/50 active:bg-ink/10'
            }`}
            aria-label={tr('Повтор', 'Repeat')}
          >
            <Repeat className="h-5 w-5" />
          </button>
        </div>

        {/* Bottom Utility Rows — large, comfortable thumb-friendly tap targets */}
        <div className="mt-5 space-y-2.5 border-t border-ink/[0.08] pt-3.5">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onToggleBlacklist}
              className={`inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-3 text-[0.7rem] font-bold uppercase tracking-[0.13em] transition active:scale-[0.97] ${
                blacklistActive
                  ? 'bg-ink text-canvas shadow-sm'
                  : 'mobile-glass-surface text-ink/75'
              }`}
            >
              {blacklistBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <span className={`h-2 w-2 rounded-full ${blacklistActive ? 'bg-canvas' : 'bg-current opacity-55'}`} />
              )}
              <span>BLACK LIST</span>
            </button>

            <button
              type="button"
              disabled={!track || shieldBusy}
              onClick={onToggleShield}
              className={`inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-3 text-xs font-semibold transition active:scale-[0.97] disabled:opacity-35 ${
                isUncensored
                  ? 'bg-ink text-canvas shadow-sm'
                  : 'mobile-glass-surface text-ink/75'
              }`}
            >
              {shieldBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isUncensored ? (
                <ShieldOff className="h-4 w-4" />
              ) : (
                <Shield className="h-4 w-4" />
              )}
              <span>{isUncensored ? tr('Без цензуры', 'Uncensored') : tr('Оригинал', 'Original')}</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => setTab((cur) => (cur === 'lyrics' ? 'cover' : 'lyrics'))}
              disabled={!track || (!hasLyrics && tab !== 'lyrics')}
              className={`flex h-12 items-center justify-center gap-2 rounded-2xl text-xs font-semibold transition active:scale-[0.97] disabled:opacity-30 ${
                tab === 'lyrics'
                  ? 'bg-ink text-canvas shadow-sm'
                  : 'mobile-glass-surface text-ink/80'
              }`}
            >
              <Mic2 className="h-4 w-4 shrink-0" />
              <span>{tr('Текст', 'Lyrics')}</span>
            </button>

            <button
              type="button"
              onClick={() => setTab((cur) => (cur === 'eq' ? 'cover' : 'eq'))}
              className={`flex h-12 items-center justify-center gap-2 rounded-2xl text-xs font-semibold transition active:scale-[0.97] ${
                tab === 'eq'
                  ? 'bg-ink text-canvas shadow-sm'
                  : 'mobile-glass-surface text-ink/80'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0" />
              <span>EQ</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setQueueDragX(0);
                setQueueOpen(true);
              }}
              className={`flex h-12 items-center justify-center gap-2 rounded-2xl text-xs font-semibold transition active:scale-[0.97] ${
                queueOpen
                  ? 'bg-ink text-canvas shadow-sm'
                  : 'mobile-glass-surface text-ink/80'
              }`}
            >
              <ListMusic className="h-4 w-4 shrink-0" />
              <span>{tr('Очередь', 'Queue')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Right-hand slide-over Queue Drawer (stays inside Player without jumping to Library) */}
      <div
        className={`fixed inset-0 z-[65] transition-opacity duration-300 ${
          queueOpen ? 'pointer-events-auto bg-black/45 opacity-100' : 'pointer-events-none opacity-0'
        }`}
        onClick={() => {
          setQueueOpen(false);
          setQueueDragX(0);
        }}
      >
        <aside
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => {
            queueTouchStartX.current = e.touches[0].clientX;
            queueTouchStartY.current = e.touches[0].clientY;
            queueAxisRef.current = 'none';
          }}
          onTouchMove={(e) => {
            if (queueTouchStartX.current === null || queueTouchStartY.current === null) return;
            const dx = e.touches[0].clientX - queueTouchStartX.current;
            const dy = Math.abs(e.touches[0].clientY - queueTouchStartY.current);
            if (queueAxisRef.current === 'none' && (Math.abs(dx) > 10 || dy > 10)) {
              queueAxisRef.current = Math.abs(dx) > dy ? 'h' : 'v';
            }
            if (queueAxisRef.current === 'h' && dx > 0) {
              setQueueDragX(dx);
            }
          }}
          onTouchEnd={() => {
            if (queueAxisRef.current === 'h' && queueDragX > 85) {
              setQueueOpen(false);
            }
            setQueueDragX(0);
            queueTouchStartX.current = null;
            queueTouchStartY.current = null;
            queueAxisRef.current = 'none';
          }}
          style={{
            transform: queueOpen
              ? `translate3d(${queueDragX}px, 0, 0)`
              : 'translate3d(100%, 0, 0)',
            transition: queueDragX > 0 ? 'none' : 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)',
            paddingTop: 'max(14px, var(--safe-top, 24px))',
            paddingBottom: 'max(16px, var(--safe-bottom, 16px))',
          }}
          className="mobile-glass-drawer absolute inset-y-0 right-0 flex w-[86%] max-w-[23rem] flex-col border-l shadow-2xl"
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-ink/[0.08] px-4 pb-3 pt-1">
            <div className="min-w-0">
              <div className="text-[0.6rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                {queueSource?.kind === 'playlist'
                  ? tr('Плейлист', 'Playlist')
                  : queueSource?.kind === 'album'
                  ? tr('Альбом', 'Album')
                  : tr('Очередь', 'Queue')}
              </div>
              <div className="mt-0.5 truncate text-base font-bold text-ink">{queueHeading}</div>
              <div className="tabular-nums text-[0.7rem] text-ink/50">
                {currentIndex >= 0 ? `${currentIndex + 1}/${queue.length}` : queue.length} {tr('тр.', 'tr.')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setQueueOpen(false);
                setQueueDragX(0);
              }}
              aria-label={tr('Закрыть очередь', 'Close queue')}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/70 transition active:scale-90 active:bg-ink/[0.14]"
            >
              <X strokeWidth={1.6} className="h-4 w-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
            {queue.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center text-xs text-ink/50">
                <ListMusic className="mb-2 h-7 w-7 opacity-35" />
                {tr('Очередь пока пуста.', 'Queue is empty.')}
              </div>
            ) : (
              <div className="space-y-0.5">
                {queue.map((item, idx) => {
                  const active = track ? trackUid(item) === trackUid(track) : idx === currentIndex;
                  return (
                    <button
                      key={`${trackUid(item)}-${idx}`}
                      type="button"
                      onClick={() => {
                        if (active) {
                          onPlayPause();
                        } else if (onPlayTrack) {
                          onPlayTrack(item, queue);
                        } else {
                          onClose();
                          onOpenQueue();
                        }
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition active:scale-[0.98] ${
                        active ? 'bg-ink/[0.12]' : 'active:bg-ink/[0.06]'
                      }`}
                    >
                      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-ink/[0.08]">
                        {item.artwork_url ? (
                          <img src={item.artwork_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-ink/30">
                            <Music2 className="h-4 w-4" />
                          </div>
                        )}
                        {active && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/45 text-white">
                            {isPlaying ? (
                              <Pause className="h-4 w-4 fill-current" />
                            ) : (
                              <Play className="h-4 w-4 translate-x-[1px] fill-current" />
                            )}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className={`truncate text-[0.875rem] leading-tight ${active ? 'font-bold text-ink' : 'font-medium text-ink/90'}`}>
                            {item.title}
                          </span>
                          {item.explicit && (
                            <span className="inline-flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full border border-ink/40 text-[0.52rem] font-bold leading-none text-ink/65">
                              E
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-ink/55">
                          {item.artists.join(', ')}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Bottom Action Sheet for "..." button (Frosted Matte Glass) */}
      {menuOpen && track && (
        <div
          className="fixed inset-0 z-[70] flex flex-col justify-end bg-black/50 backdrop-blur-sm"
          onClick={closeMenu}
        >
          <div
            className="mobile-glass-drawer submenu-enter w-full rounded-t-[1.75rem] border-t px-4 pt-3 text-ink shadow-2xl"
            style={{ paddingBottom: 'max(1.25rem, var(--safe-bottom, 16px))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-ink/20" />

            {/* Sheet Header */}
            <div className="mb-3 flex items-center gap-3 border-b border-ink/[0.08] pb-3">
              <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-ink/[0.08]">
                {track.artwork_url ? (
                  <img src={track.artwork_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-ink/30">
                    <Music2 className="h-5 w-5" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold">{track.title}</div>
                <div className="truncate text-xs text-ink/55">
                  {track.artists.join(', ')} · {getProviderLabel(track.provider)}
                </div>
              </div>
              <button
                type="button"
                onClick={closeMenu}
                aria-label={tr('Закрыть', 'Close')}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/65 transition active:scale-90 active:bg-ink/[0.14]"
              >
                <X strokeWidth={1.6} className="h-4 w-4" />
              </button>
            </div>

            {menuPage === 'main' && (
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    onToggleLike();
                    closeMenu();
                  }}
                  className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-sm font-medium active:bg-ink/[0.08]"
                >
                  <Heart className={`h-4.5 w-4.5 ${liked ? 'fill-current' : 'text-ink/70'}`} />
                  <span>{liked ? tr('Убрать из избранного', 'Remove from favorites') : tr('Добавить в избранное', 'Add to favorites')}</span>
                </button>

                {onAddToPlaylist && (
                  <button
                    type="button"
                    onClick={() => setMenuPage('playlist')}
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium active:bg-ink/[0.08]"
                  >
                    <span className="flex items-center gap-3.5">
                      <ListPlus className="h-4.5 w-4.5 text-ink/70" />
                      <span>{tr('Добавить в плейлист', 'Add to playlist')}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 text-ink/40" />
                  </button>
                )}

                {track.artists[0] && (
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onClose();
                      onOpenArtistName(track.artists[0]);
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-sm font-medium active:bg-ink/[0.08]"
                  >
                    <UserRound className="h-4.5 w-4.5 text-ink/70" />
                    <span>{tr('Перейти к артисту', 'Go to artist')}</span>
                  </button>
                )}

                {hasAlbum && onOpenAlbum && (
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onClose();
                      onOpenAlbum(track);
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-sm font-medium active:bg-ink/[0.08]"
                  >
                    <Disc3 className="h-4.5 w-4.5 text-ink/70" />
                    <span>{tr('Открыть альбом', 'Open album')}</span>
                  </button>
                )}

                {onOpenBlacklistRule && (
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onOpenBlacklistRule();
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-sm font-medium active:bg-ink/[0.08]"
                  >
                    <Shield className="h-4.5 w-4.5 text-ink/70" />
                    <span>{tr('Правило BLACK LIST / версия трека', 'BLACK LIST rule / track version')}</span>
                  </button>
                )}

                {onSetSleepTimer && (
                  <button
                    type="button"
                    onClick={() => setMenuPage('sleep')}
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium active:bg-ink/[0.08]"
                  >
                    <span className="flex items-center gap-3.5">
                      <Timer className="h-4.5 w-4.5 text-ink/70" />
                      <span>{tr('Таймер сна', 'Sleep timer')}</span>
                    </span>
                    <span className="flex items-center gap-1 text-xs text-ink/50">
                      {sleepTimerMode === 'track'
                        ? tr('До конца трека', 'End of track')
                        : typeof sleepTimerMode === 'number'
                        ? formatSleepLeft(sleepRemainingSec) || `${sleepTimerMode} ${tr('мин', 'min')}`
                        : tr('Выкл', 'Off')}
                      <ChevronRight className="h-4 w-4 text-ink/40" />
                    </span>
                  </button>
                )}

                {hasLyrics && onOpenQuoteCard && (
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onOpenQuoteCard();
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-sm font-medium active:bg-ink/[0.08]"
                  >
                    <Quote className="h-4.5 w-4.5 text-ink/70" />
                    <span>{tr('Карточка-цитата', 'Quote card')}</span>
                  </button>
                )}
              </div>
            )}

            {menuPage === 'playlist' && onAddToPlaylist && (
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => setMenuPage('main')}
                  className="mb-1 flex w-full items-center gap-2 rounded-xl px-2 py-2 text-xs font-semibold uppercase tracking-wider text-ink/50 active:bg-ink/[0.06]"
                >
                  <ChevronDown className="h-4 w-4 rotate-90" />
                  <span>{tr('Выберите плейлист', 'Choose playlist')}</span>
                </button>
                {playlists.length === 0 ? (
                  <div className="py-6 text-center text-xs text-ink/45">
                    {tr('Локальных плейлистов пока нет.', 'No local playlists yet.')}
                  </div>
                ) : (
                  <div className="max-h-60 space-y-1 overflow-y-auto">
                    {playlists.map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => {
                          onAddToPlaylist(pl.id, track);
                          closeMenu();
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-sm font-medium active:bg-ink/[0.08]"
                      >
                        <span className="truncate">{pl.name}</span>
                        <span className="shrink-0 tabular-nums text-xs text-ink/45">
                          {pl.track_count} {tr('тр.', 'tr.')}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {menuPage === 'sleep' && onSetSleepTimer && (
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => setMenuPage('main')}
                  className="mb-1 flex w-full items-center gap-2 rounded-xl px-2 py-2 text-xs font-semibold uppercase tracking-wider text-ink/50 active:bg-ink/[0.06]"
                >
                  <ChevronDown className="h-4 w-4 rotate-90" />
                  <span>{tr('Таймер сна', 'Sleep timer')}</span>
                </button>
                {([
                  [null, tr('Выключен', 'Off')],
                  [15, tr('15 минут', '15 minutes')],
                  [30, tr('30 минут', '30 minutes')],
                  [45, tr('45 минут', '45 minutes')],
                  [60, tr('1 час', '1 hour')],
                  ['track', tr('До конца трека', 'End of track')],
                ] as const).map(([val, label]) => {
                  const active = sleepTimerMode === val;
                  return (
                    <button
                      key={String(val)}
                      type="button"
                      onClick={() => {
                        onSetSleepTimer(val);
                        closeMenu();
                      }}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-sm font-medium transition ${
                        active ? 'bg-ink text-canvas' : 'active:bg-ink/[0.08]'
                      }`}
                    >
                      <span>{label}</span>
                      {active && val !== null && (
                        <span className="text-xs opacity-75">{tr('Активно', 'Active')}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
