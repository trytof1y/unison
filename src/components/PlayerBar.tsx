import { useEffect, useRef, useState } from 'react';
import { isWindowVisible, onWindowVisibleChange } from '../lib/windowVisibility';
import {
  Heart,
  Loader2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Repeat,
  Shield,
  ShieldOff,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Track } from '../types';
import { formatDuration } from '../lib/api';
import { buildTrackMenuEntries } from '../lib/menuBuilders';
import { usePlaybackProgress, usePlayerActions } from '../lib/playerActions';
import { tr } from '../lib/i18n';
import { useContextMenu } from './ContextMenu';

interface PlayerBarProps {
  track: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTimeMs: number;
  durationMs: number;
  volume: number;
  shuffle: boolean;
  repeat: boolean;
  liked: boolean;
  hasLyrics?: boolean;
  lyricsLoading?: boolean;
  lyricsActive: boolean;
  eqActive: boolean;
  blacklistActive?: boolean;
  blacklistBusy?: boolean;
  isUncensored?: boolean;
  shieldBusy?: boolean;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekMs: (ms: number) => void;
  onVolume: (v: number) => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onToggleLike: () => void;
  onToggleLyrics: () => void;
  onToggleEq: () => void;
  onToggleBlacklist?: () => void;
  onToggleShield?: () => void;
  onOpenShieldRules?: () => void;
  sleepTimerMode?: number | 'track' | null;
  sleepRemainingSec?: number | null;
  onSetSleepTimer?: (mode: number | 'track' | null) => void;
  onOpenArtistName?: (name: string) => void;
  onOpenMobilePlayer?: () => void;
  popoverDown?: boolean;
}

import { getProviderLabel } from './ProviderBadge';

/**
 * Compact "Orbital" floating monochrome capsule dock.
 */
export function PlayerBar({
  track,
  isPlaying,
  isBuffering,
  currentTimeMs,
  durationMs,
  volume,
  shuffle,
  repeat,
  liked,
  hasLyrics = false,
  lyricsLoading = false,
  lyricsActive,
  eqActive,
  blacklistActive = false,
  blacklistBusy = false,
  isUncensored = false,
  shieldBusy = false,
  onPlayPause,
  onPrev,
  onNext,
  onSeekMs,
  onVolume,
  onToggleShuffle,
  onToggleRepeat,
  onToggleLike,
  onToggleLyrics,
  onToggleEq,
  onToggleBlacklist,
  onToggleShield,
  onOpenShieldRules,
  sleepTimerMode = null,
  sleepRemainingSec = null,
  onSetSleepTimer,
  onOpenArtistName,
  onOpenMobilePlayer,
  popoverDown = false,
}: PlayerBarProps) {
  const [volOpen, setVolOpen] = useState(false);
  const volRef = useRef<HTMLDivElement | null>(null);
  const barFillRef = useRef<HTMLDivElement | null>(null);
  const barDotRef = useRef<HTMLDivElement | null>(null);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const { openMenu, openMenuAtElement } = useContextMenu();
  const actions = usePlayerActions();
  const liveProgress = usePlaybackProgress();
  const safeDuration = durationMs || track?.duration_ms || 0;
  const pct = safeDuration > 0 ? Math.min(100, (currentTimeMs / safeDuration) * 100) : 0;

  // Drive the top hairline timeline via GPU-composited transforms (zero layout thrash),
  // capped at ~20fps while actively playing and stopped when paused or hidden.
  const curMsRef = useRef(currentTimeMs);
  curMsRef.current = currentTimeMs;
  useEffect(() => {
    if (!track || safeDuration <= 0 || !liveProgress.getLiveTimeMs) return;
    const syncOnce = () => {
      const ms = liveProgress.getLiveTimeMs ? liveProgress.getLiveTimeMs() : curMsRef.current;
      const frac = Math.min(1, Math.max(0, ms / safeDuration));
      if (barFillRef.current) barFillRef.current.style.transform = `scaleX(${frac})`;
      if (barDotRef.current) barDotRef.current.style.transform = `translate3d(${frac * 100}%, 0, 0)`;
    };
    syncOnce();
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = 0;
    let disposed = false;
    const tick = (ts: number) => {
      rafId = 0;
      if (disposed || !isWindowVisible()) return;
      if (lastTs === 0 || ts - lastTs >= 48) {
        lastTs = ts;
        syncOnce();
      }
      rafId = window.requestAnimationFrame(tick);
    };
    const unsubVis = onWindowVisibleChange((vis) => {
      if (!vis) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!disposed && !rafId) {
        lastTs = 0;
        syncOnce();
        rafId = window.requestAnimationFrame(tick);
      }
    });
    if (isWindowVisible()) rafId = window.requestAnimationFrame(tick);
    return () => {
      disposed = true;
      unsubVis();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [track?.track_id, track?.provider, safeDuration, isPlaying, liveProgress.getLiveTimeMs]);

  useEffect(() => {
    if (isPlaying || !track || safeDuration <= 0) return;
    const frac = Math.min(1, Math.max(0, currentTimeMs / safeDuration));
    if (barFillRef.current) barFillRef.current.style.transform = `scaleX(${frac})`;
    if (barDotRef.current) barDotRef.current.style.transform = `translate3d(${frac * 100}%, 0, 0)`;
  }, [isPlaying, currentTimeMs, safeDuration, track]);

  const makeCurrentTrackMenu = () => {
    if (!track) return [];
    return buildTrackMenuEntries({
      track,
      isActive: true,
      isPlaying,
      liked,
      playlists: actions.playlists,
      remotePlaylists: actions.remotePlaylists,
      onPlay: onPlayPause,
      onPlayNext: () => actions.playNext(track),
      onAddToQueue: () => actions.addToQueue(track),
      onToggleLike,
      onAddToPlaylist: (pid) => actions.addTrackToPlaylist(pid, track),
      onAddToRemotePlaylist: (prov, pid) => actions.addTrackToRemotePlaylist(prov, pid, track),
      onOpenBlacklistRule: actions.openBlacklistRule
        ? () => actions.openBlacklistRule?.(track)
        : undefined,
      sleepTimerMode,
      sleepRemainingSec,
      onSetSleepTimer,
      onOpenArtistName,
      onNotify: (msg) => actions.notify(msg),
    });
  };

  useEffect(() => {
    if (!volOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (volRef.current && !volRef.current.contains(e.target as Node)) {
        setVolOpen(false);
      }
    };
    const onNativeBack = (e: Event) => {
      e.stopImmediatePropagation();
      e.preventDefault();
      setVolOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('unison-back', onNativeBack, true);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('unison-back', onNativeBack, true);
    };
  }, [volOpen]);

  return (
    <div className="pointer-events-none relative z-30 shrink-0 px-5 pb-1 pt-2">
      <div className="pointer-events-auto mx-auto w-full max-w-4xl">
        {/* Organic full-width hairline timeline sitting seamlessly along the top edge */}
        <div className="group relative flex h-4 items-center px-3">
          <div className="relative h-[1.5px] w-full overflow-visible rounded-full bg-ink/[0.13] transition-all duration-200 group-hover:h-[3px]">
            <div
              ref={barFillRef}
              className="h-full w-full origin-left rounded-full bg-ink will-change-transform"
              style={{ transform: `scaleX(${Math.min(1, Math.max(0, pct / 100))})` }}
            />
            {track && (
              <div
                ref={barDotRef}
                className="pointer-events-none absolute inset-0 will-change-transform"
                style={{ transform: `translate3d(${pct}%, 0, 0)` }}
              >
                <span className="pointer-events-none absolute left-0 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-ink transition-transform duration-150 group-hover:scale-100" />
              </div>
            )}
          </div>
          {track && (
            <>
              <span className="pointer-events-none absolute -top-2.5 left-3 tabular-nums text-[0.625rem] font-medium text-ink/40 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                {formatDuration(currentTimeMs)}
              </span>
              <span className="pointer-events-none absolute -top-2.5 right-3 tabular-nums text-[0.625rem] font-medium text-ink/40 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                {formatDuration(safeDuration)}
              </span>
            </>
          )}
          <input
            type="range"
            min={0}
            max={Math.max(1, safeDuration)}
            step={250}
            value={Math.min(currentTimeMs, safeDuration)}
            onChange={(e) => onSeekMs(Number(e.target.value))}
            disabled={!track}
            aria-label={tr('Позиция воспроизведения', 'Playback position')}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>

        {/* Mobile Yandex Music-style compact floating mini-player */}
        <div
          className="glass-pill relative flex w-full items-center gap-2.5 overflow-hidden rounded-2xl px-2.5 py-2 text-ink shadow-xl md:hidden"
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0].clientX;
            touchStartY.current = e.touches[0].clientY;
          }}
          onTouchEnd={(e) => {
            if (touchStartX.current === null || touchStartY.current === null || !track) return;
            const dx = e.changedTouches[0].clientX - touchStartX.current;
            const dy = e.changedTouches[0].clientY - touchStartY.current;
            touchStartX.current = null;
            touchStartY.current = null;
            // Ignore mostly-vertical swipes so scrolling never accidentally skips tracks
            if (Math.abs(dy) > Math.abs(dx) * 0.85) return;
            if (dx < -55) onNext();
            else if (dx > 55) onPrev();
          }}
        >
          <button
            type="button"
            onClick={() => onOpenMobilePlayer?.()}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          >
            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-ink/10 bg-ink/[0.06]">
              {track?.artwork_url ? (
                <img src={track.artwork_url} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-ink/35">
                  <Music2 className="h-4 w-4" />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[0.85rem] font-bold leading-tight tracking-tight">
                {track?.title || tr('Выберите трек', 'Select a track')}
              </div>
              <div className="mt-0.5 truncate text-[0.72rem] leading-tight text-ink/55">
                {track
                  ? `${track.artists.join(', ') || tr('Неизвестный исполнитель', 'Unknown artist')}`
                  : tr('Открыть плеер', 'Open player')}
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={!track}
            onClick={(e) => {
              e.stopPropagation();
              onToggleLike();
            }}
            aria-label={tr('В избранное', 'Favorite')}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-90 disabled:opacity-30 ${
              liked ? 'text-ink' : 'text-ink/45'
            }`}
          >
            <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
          </button>

          <button
            type="button"
            disabled={!track}
            onClick={(e) => {
              e.stopPropagation();
              onPlayPause();
            }}
            aria-label={isPlaying ? tr('Пауза', 'Pause') : tr('Воспроизвести', 'Play')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-canvas transition active:scale-90 disabled:opacity-30"
          >
            {isBuffering ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 translate-x-[1px] fill-current" />
            )}
          </button>
        </div>

        <footer className="glass-pill hidden w-full text-ink md:grid md:grid-cols-[1fr_auto_1fr] md:items-center md:gap-4 md:rounded-full md:px-4 md:py-1.5">
          {/* Row 1 on mobile: disc + track info + transport */}
          <div
            onContextMenu={(e) => {
              if (track) openMenu(e, makeCurrentTrackMenu());
            }}
            className="flex w-full min-w-0 items-center justify-start gap-3 md:justify-self-start"
          >
            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-ink/10 bg-ink/[0.06]">
              {track?.artwork_url ? (
                <img src={track.artwork_url} alt="" className="h-full w-full object-cover grayscale-[20%]" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-ink/35">
                  <Music2 className="h-4 w-4" />
                </div>
              )}
            </div>
            {track ? (
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  {Boolean(track.album_id || track.extra?.album_id) ? (
                    <button
                      type="button"
                      onClick={() => actions.openAlbumForTrack(track)}
                      className="truncate text-left text-[0.8125rem] font-bold tracking-tight hover:underline"
                      aria-label={tr('Открыть альбом', 'Open album')}
                    >
                      {track.title}
                    </button>
                  ) : (
                    <span className="truncate text-[0.8125rem] font-bold tracking-tight">{track.title}</span>
                  )}
                  <button
                    type="button"
                    onClick={onToggleLike}
                    className={`shrink-0 transition ${liked ? 'text-ink' : 'text-ink/30 hover:text-ink'}`}
                    aria-label={tr('В избранное', 'Add to favorites')}
                  >
                    <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-current' : ''}`} />
                  </button>
                </div>
                <div className="truncate text-[0.6875rem] text-ink/50">
                  {track.artists.length > 0 ? (
                    track.artists.map((a, i) => (
                      <span key={`${a}-${i}`}>
                        {i > 0 && ', '}
                        {onOpenArtistName ? (
                          <button type="button" onClick={() => onOpenArtistName(a)} className="hover:underline">
                            {a}
                          </button>
                        ) : (
                          a
                        )}
                      </span>
                    ))
                  ) : (
                    tr('Неизвестный исполнитель', 'Unknown artist')
                  )}
                  {' · '}
                  {getProviderLabel(track.provider)}
                </div>
              </div>
            ) : (
              <div className="truncate text-[0.8125rem] text-ink/45">{tr('Выберите трек', 'Select a track')}</div>
            )}
          </div>

          {/* Center: clean transport (exact center of window) */}
          <div className="flex shrink-0 items-center justify-center gap-2 justify-self-center">
            <button
              type="button"
              onClick={onToggleShuffle}
              className={`inline-flex rounded-full p-1.5 transition ${
                shuffle ? 'bg-ink text-canvas' : 'text-ink/35 hover:bg-ink/10 hover:text-ink'
              }`}
              aria-label={tr('Перемешать', 'Shuffle')}
            >
              <Shuffle className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onPrev}
              disabled={!track}
              className="rounded-full p-1.5 text-ink/70 transition hover:bg-ink/10 hover:text-ink disabled:opacity-30"
              aria-label={tr('Предыдущий', 'Previous')}
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>
            <button
              type="button"
              onClick={onPlayPause}
              disabled={!track}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-canvas transition hover:scale-105 disabled:opacity-30"
              aria-label={isPlaying ? tr('Пауза (Пробел)', 'Pause (Space)') : tr('Воспроизвести (Пробел)', 'Play (Space)')}
            >
              {isBuffering ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 translate-x-[1px] fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!track}
              className="rounded-full p-1.5 text-ink/70 transition hover:bg-ink/10 hover:text-ink disabled:opacity-30"
              aria-label={tr('Следующий', 'Next')}
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
            <button
              type="button"
              onClick={onToggleRepeat}
              className={`inline-flex rounded-full p-1.5 transition ${
                repeat ? 'bg-ink text-canvas' : 'text-ink/35 hover:bg-ink/10 hover:text-ink'
              }`}
              aria-label={tr('Повтор', 'Repeat')}
            >
              <Repeat className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Right: compact tools */}
          <div className="flex w-full flex-wrap items-center justify-center gap-1 border-t border-ink/[0.06] pt-1.5 md:w-auto md:flex-nowrap md:justify-end md:justify-self-end md:border-t-0 md:pt-0">
            {onToggleBlacklist && (
              <button
                type="button"
                onClick={onToggleBlacklist}
                aria-pressed={blacklistActive}
                aria-label={
                  blacklistActive
                    ? tr('BLACK LIST включён: следующие треки автоматически заменяются на версии без цензуры', 'BLACK LIST on: upcoming tracks auto-switch to uncensored versions')
                    : tr('Включить BLACK LIST (автозамена следующих треков без цензуры)', 'Enable BLACK LIST (auto-replace upcoming tracks with uncensored versions)')
                }
                className={`mr-0.5 inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[0.5625rem] font-bold uppercase tracking-[0.14em] transition-all duration-300 ${
                  blacklistActive
                    ? 'bg-ink text-canvas'
                    : 'border border-ink/15 text-ink/45 hover:border-ink/35 hover:text-ink'
                }`}
              >
                {blacklistBusy ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                ) : (
                  <span
                    className={`h-1.5 w-1.5 rounded-full transition ${
                      blacklistActive ? 'bg-canvas' : 'bg-current opacity-50'
                    }`}
                  />
                )}
                <span>BLACK LIST</span>
              </button>
            )}
            {onToggleShield && (
              <button
                type="button"
                disabled={!track || shieldBusy}
                onClick={onToggleShield}
                onContextMenu={(e) => {
                  if (!track || !onOpenShieldRules) return;
                  e.preventDefault();
                  onOpenShieldRules();
                }}
                aria-pressed={isUncensored}
                aria-label={
                  isUncensored
                    ? tr('Версия без цензуры — нажмите, чтобы вернуть оригинал (ПКМ — правило BLACK LIST)', 'Uncensored version — click to restore original (right-click for BLACK LIST rule)')
                    : tr('Найти версию без цензуры (ПКМ — правило BLACK LIST)', 'Find uncensored version (right-click for BLACK LIST rule)')
                }
                className={`rounded-full p-1.5 transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-25 ${
                  isUncensored
                    ? 'bg-ink text-canvas'
                    : 'text-ink/55 hover:bg-ink/10 hover:text-ink'
                }`}
              >
                {shieldBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isUncensored ? (
                  <ShieldOff className="h-4 w-4 transition-transform duration-300" />
                ) : (
                  <Shield className="h-4 w-4 transition-transform duration-300" />
                )}
              </button>
            )}
            <button
              type="button"
              data-player-drawer-toggle="lyrics"
              disabled={!track || (!hasLyrics && !lyricsActive)}
              onClick={onToggleLyrics}
              className={`rounded-full p-1.5 transition ${
                lyricsActive
                  ? 'bg-ink text-canvas'
                  : !track || !hasLyrics
                  ? 'cursor-not-allowed text-ink/20'
                  : 'text-ink/55 hover:bg-ink/10 hover:text-ink'
              }`}
              aria-label={tr('Текст песни', 'Lyrics')}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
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
            </button>
            <button
              type="button"
              data-player-drawer-toggle="eq"
              onClick={onToggleEq}
              className={`rounded-full p-1.5 transition ${
                eqActive ? 'bg-ink text-canvas' : 'text-ink/55 hover:bg-ink/10 hover:text-ink'
              }`}
              aria-label={tr('Эквалайзер (10 полос)', 'Equalizer (10-band)')}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>

            <div
              ref={volRef}
              className="relative hidden md:block"
              onWheel={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const delta = e.deltaY < 0 ? 0.04 : -0.04;
                onVolume(Math.max(0, Math.min(1, Math.round((volume + delta) * 100) / 100)));
              }}
            >
              <button
                type="button"
                onClick={() => setVolOpen((v) => !v)}
                className={`rounded-full p-1.5 transition ${
                  volOpen ? 'bg-ink text-canvas' : 'text-ink/55 hover:bg-ink/10 hover:text-ink'
                }`}
                aria-label={`${tr('Громкость', 'Volume')} ${Math.round(volume * 100)}% (${tr('колесо мыши — изменить', 'scroll to adjust')})`}
              >
                {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <div
                aria-hidden={!volOpen}
                data-tv-scope={volOpen ? 'drawer' : undefined}
                className={`vol-popover surface-popover absolute right-0 z-40 flex items-center gap-3 rounded-full border border-ink/[0.08] px-3.5 py-2 text-ink ${
                  popoverDown ? 'is-down top-10' : 'bottom-10'
                } ${
                  volOpen
                    ? 'pointer-events-auto translate-y-0 scale-100 opacity-100'
                    : popoverDown
                    ? 'pointer-events-none -translate-y-2 scale-95 opacity-0'
                    : 'pointer-events-none translate-y-2 scale-95 opacity-0'
                }`}
              >
                <button
                  type="button"
                  tabIndex={volOpen ? 0 : -1}
                  onClick={() => onVolume(volume > 0 ? 0 : 0.8)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink/60 transition hover:bg-ink/[0.08] hover:text-ink"
                  aria-label={tr('Выключить / включить звук', 'Mute / unmute')}
                >
                  {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
                <div className="group/vol relative flex h-5 w-32 items-center">
                  <div className="h-[3px] w-full overflow-hidden rounded-full bg-ink/[0.14]">
                    <div
                      className="h-full rounded-full bg-ink"
                      style={{ width: `${Math.round(volume * 100)}%` }}
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 rounded-full border-2 border-canvas bg-ink transition-transform group-hover/vol:scale-125"
                    style={{ left: `${Math.round(volume * 100)}%` }}
                  />
                  <input
                    type="range"
                    tabIndex={volOpen ? 0 : -1}
                    min={0}
                    max={1}
                    step={0.01}
                    value={volume}
                    onChange={(e) => onVolume(parseFloat(e.target.value))}
                    aria-label={tr('Громкость', 'Volume')}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </div>
                <span className="w-8 shrink-0 text-right tabular-nums text-[0.6875rem] font-semibold text-ink/75">
                  {Math.round(volume * 100)}%
                </span>
              </div>
            </div>

            {track && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openMenuAtElement(e.currentTarget, makeCurrentTrackMenu(), !popoverDown);
                }}
                className="rounded-full p-1.5 text-ink/55 transition hover:bg-ink/10 hover:text-ink"
                aria-label={tr('Дополнительные действия', 'More actions')}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
