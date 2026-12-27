import { useEffect, useRef, useState } from 'react';
import {
  Heart,
  Loader2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Repeat,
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
import { useContextMenu } from './ContextMenu';

interface PlayerBarProps {
  track: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTimeMs: number;
  durationMs: number;
  volume: number;
  balance?: number;
  shuffle: boolean;
  repeat: boolean;
  liked: boolean;
  hasLyrics?: boolean;
  lyricsLoading?: boolean;
  lyricsActive: boolean;
  eqActive: boolean;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekMs: (ms: number) => void;
  onVolume: (v: number) => void;
  onBalance?: (b: number) => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onToggleLike: () => void;
  onToggleLyrics: () => void;
  onToggleEq: () => void;
  onToggleMini: () => void;
  onOpenArtistName?: (name: string) => void;
  popoverDown?: boolean;
}

const PROVIDER_SHORT: Record<Track['provider'], string> = {
  yandex: 'Яндекс',
  spotify: 'Spotify',
  vk: 'VK',
  youtube: 'YouTube',
  soundcloud: 'SoundCloud',
};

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
  balance = 0,
  shuffle,
  repeat,
  liked,
  hasLyrics = false,
  lyricsLoading = false,
  lyricsActive,
  eqActive,
  onPlayPause,
  onPrev,
  onNext,
  onSeekMs,
  onVolume,
  onBalance,
  onToggleShuffle,
  onToggleRepeat,
  onToggleLike,
  onToggleLyrics,
  onToggleEq,
  onOpenArtistName,
  popoverDown = false,
}: PlayerBarProps) {
  const [volOpen, setVolOpen] = useState(false);
  const volRef = useRef<HTMLDivElement | null>(null);
  const barFillRef = useRef<HTMLDivElement | null>(null);
  const barDotRef = useRef<HTMLSpanElement | null>(null);
  const { openMenu, openMenuAtElement } = useContextMenu();
  const actions = usePlayerActions();
  const liveProgress = usePlaybackProgress();
  const safeDuration = durationMs || track?.duration_ms || 0;
  const pct = safeDuration > 0 ? Math.min(100, (currentTimeMs / safeDuration) * 100) : 0;

  // Drive the top hairline timeline at true 60fps only while actively playing (idle when paused)
  const curMsRef = useRef(currentTimeMs);
  curMsRef.current = currentTimeMs;
  useEffect(() => {
    if (!track || safeDuration <= 0 || !liveProgress.getLiveTimeMs) return;
    const syncOnce = () => {
      const ms = liveProgress.getLiveTimeMs ? liveProgress.getLiveTimeMs() : curMsRef.current;
      const p = Math.min(100, Math.max(0, (ms / safeDuration) * 100));
      if (barFillRef.current) barFillRef.current.style.width = `${p}%`;
      if (barDotRef.current) barDotRef.current.style.left = `${p}%`;
    };
    syncOnce();
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      syncOnce();
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [track?.track_id, track?.provider, safeDuration, isPlaying, liveProgress.getLiveTimeMs]);

  useEffect(() => {
    if (isPlaying || !track || safeDuration <= 0) return;
    const p = Math.min(100, Math.max(0, (currentTimeMs / safeDuration) * 100));
    if (barFillRef.current) barFillRef.current.style.width = `${p}%`;
    if (barDotRef.current) barDotRef.current.style.left = `${p}%`;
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
      onFindUncensored: () => actions.findUncensored(track),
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
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [volOpen]);

  return (
    <div className="pointer-events-none relative z-30 shrink-0 px-5 pb-1 pt-2">
      <div className="pointer-events-auto mx-auto w-full max-w-4xl">
        {/* Organic full-width hairline timeline sitting seamlessly along the top edge */}
        <div className="group relative flex h-4 items-center px-3">
          <div className="relative h-[1.5px] w-full overflow-visible rounded-full bg-ink/[0.13] transition-all duration-200 group-hover:h-[3px]">
            <div
              ref={barFillRef}
              className="h-full rounded-full bg-ink"
              style={{ width: `${pct}%` }}
            />
            {track && (
              <span
                ref={barDotRef}
                className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-ink transition-transform duration-150 group-hover:scale-100"
                style={{ left: `${pct}%` }}
              />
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
            aria-label="Позиция воспроизведения"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>

        <footer className="glass-pill grid w-full grid-cols-[1fr_auto_1fr] items-center gap-4 rounded-full px-4 py-1.5 text-ink">
          {/* Left: tiny disc + track info */}
          <div
            onContextMenu={(e) => {
              if (track) openMenu(e, makeCurrentTrackMenu());
            }}
            className="flex w-full min-w-0 items-center gap-3 justify-self-start"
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
                  {Boolean(track.extra?.album_id) ? (
                    <button
                      type="button"
                      onClick={() => actions.openAlbumForTrack(track)}
                      className="truncate text-left text-[0.8125rem] font-bold tracking-tight hover:underline"
                      title="Открыть альбом"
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
                    title="В избранное"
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
                    'Неизвестный исполнитель'
                  )}
                  {' · '}
                  {PROVIDER_SHORT[track.provider]}
                </div>
              </div>
            ) : (
              <div className="truncate text-[0.8125rem] text-ink/45">Выберите трек</div>
            )}
          </div>

          {/* Center: clean transport (exact center of window) */}
          <div className="flex shrink-0 items-center justify-center gap-2 justify-self-center">
            <button
              type="button"
              onClick={onToggleShuffle}
              className={`hidden rounded-full p-1.5 transition sm:inline-flex ${
                shuffle ? 'bg-ink text-canvas' : 'text-ink/35 hover:bg-ink/10 hover:text-ink'
              }`}
              title="Перемешать"
            >
              <Shuffle className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onPrev}
              disabled={!track}
              className="rounded-full p-1.5 text-ink/70 transition hover:bg-ink/10 hover:text-ink disabled:opacity-30"
              title="Предыдущий"
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>
            <button
              type="button"
              onClick={onPlayPause}
              disabled={!track}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-canvas transition hover:scale-105 disabled:opacity-30"
              title={isPlaying ? 'Пауза (Пробел)' : 'Воспроизвести (Пробел)'}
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
              title="Следующий"
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
            <button
              type="button"
              onClick={onToggleRepeat}
              className={`hidden rounded-full p-1.5 transition sm:inline-flex ${
                repeat ? 'bg-ink text-canvas' : 'text-ink/35 hover:bg-ink/10 hover:text-ink'
              }`}
              title="Повтор"
            >
              <Repeat className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Right: compact tools */}
          <div className="flex shrink-0 items-center justify-end gap-1 justify-self-end">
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
              title={
                !track
                  ? 'Выберите трек'
                  : lyricsLoading
                  ? 'Поиск текста…'
                  : hasLyrics || lyricsActive
                  ? 'Текст песни'
                  : 'У этого трека нет текста'
              }
              aria-label="Текст песни"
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
              title="Эквалайзер (10 полос)"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>

            <div
              ref={volRef}
              className="relative"
              onWheel={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const delta = e.deltaY < 0 ? 0.05 : -0.05;
                onVolume(Math.max(0, Math.min(1, Math.round((volume + delta) * 100) / 100)));
              }}
            >
              <button
                type="button"
                onClick={() => setVolOpen((v) => !v)}
                className={`rounded-full p-1.5 transition ${
                  volOpen ? 'bg-ink text-canvas' : 'text-ink/55 hover:bg-ink/10 hover:text-ink'
                }`}
                title={`Громкость ${Math.round(volume * 100)}% (колесо мыши — изменить)`}
              >
                {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              {volOpen && (
                <div
                  className={`surface-popover absolute right-0 z-40 w-60 rounded-2xl border border-ink/[0.08] p-3.5 text-ink ${
                    popoverDown ? 'top-10' : 'bottom-10'
                  }`}
                >
                  <div className="mb-2.5 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => onVolume(volume > 0 ? 0 : 0.8)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-ink/70 transition hover:text-ink"
                      title="Выключить / включить звук"
                    >
                      {volume === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                      <span>Звук</span>
                    </button>
                    <span className="tabular-nums text-base font-bold leading-none">
                      {Math.round(volume * 100)}%
                    </span>
                  </div>

                  {/* Filled smooth volume slider */}
                  <div className="relative flex h-6 items-center">
                    <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-ink/[0.12]">
                      <div
                        className="h-full rounded-full bg-ink transition-[width] duration-75"
                        style={{ width: `${Math.round(volume * 100)}%` }}
                      />
                    </div>
                    <div
                      className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-canvas bg-ink shadow-sm"
                      style={{ left: `${Math.round(volume * 100)}%` }}
                    />
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={volume}
                      onChange={(e) => onVolume(parseFloat(e.target.value))}
                      aria-label="Громкость"
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </div>

                  {/* One-click volume presets */}
                  <div className="mt-2.5 grid grid-cols-5 gap-1">
                    {[0, 0.25, 0.5, 0.75, 1].map((st) => {
                      const active = Math.abs(volume - st) < 0.025;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => onVolume(st)}
                          className={`rounded-lg py-1 text-[0.625rem] font-semibold tabular-nums transition ${
                            active
                              ? 'bg-ink text-canvas'
                              : 'bg-ink/[0.06] text-ink/60 hover:bg-ink/[0.12] hover:text-ink'
                          }`}
                        >
                          {Math.round(st * 100)}%
                        </button>
                      );
                    })}
                  </div>

                  {/* Compact L/R balance */}
                  {onBalance && (
                    <div className="mt-3 border-t border-ink/[0.08] pt-2.5">
                      <div className="mb-1 flex items-center justify-between text-[0.625rem]">
                        <button
                          type="button"
                          onClick={() => onBalance(0)}
                          className="text-ink/50 transition hover:text-ink"
                          title="Сбросить баланс в центр"
                        >
                          Баланс L / R
                        </button>
                        <span className="tabular-nums font-semibold text-ink/75">
                          {balance === 0 ? 'Центр' : balance < 0 ? `L ${Math.round(-balance * 100)}%` : `R ${Math.round(balance * 100)}%`}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.05}
                        value={balance}
                        onChange={(e) => onBalance(parseFloat(e.target.value))}
                        className="studio-slider w-full"
                      />
                    </div>
                  )}

                  {/* Quick link to full Sound / EQ drawer */}
                  <button
                    type="button"
                    onClick={() => {
                      setVolOpen(false);
                      onToggleEq();
                    }}
                    className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-ink/[0.06] py-1.5 text-[0.6875rem] font-semibold text-ink/75 transition hover:bg-ink hover:text-canvas"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Эквалайзер и звук
                  </button>
                </div>
              )}
            </div>

            {track && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openMenuAtElement(e.currentTarget, makeCurrentTrackMenu(), !popoverDown);
                }}
                className="rounded-full p-1.5 text-ink/55 transition hover:bg-ink/10 hover:text-ink"
                title="Дополнительные действия"
                aria-label="Дополнительные действия"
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
