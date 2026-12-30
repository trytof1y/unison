import { Loader2, Pause, Play, SkipForward, X } from 'lucide-react';
import type { ProviderId, Track, WaveSourceId } from '../types';
import { ProviderIcon } from './ProviderBadge';
import { tr } from '../lib/i18n';

interface WaveStudioViewProps {
  selectedSource: WaveSourceId;
  activeWaveSource: WaveSourceId | null;
  connectedProviders: ProviderId[];
  currentTrack: Track | null;
  isPlaying: boolean;
  loading: boolean;
  onSelectSource: (src: WaveSourceId) => void;
  onLaunchWave: (src: WaveSourceId) => void;
  onPlayPause: () => void;
  onNext: () => void;
  onOpenAccounts: () => void;
  onClose?: () => void;
}

const WAVE_ITEMS: Array<{ id: WaveSourceId; short: string; fullRu: string; fullEn: string }> = [
  { id: 'yandex', short: 'Яндекс', fullRu: 'Яндекс · Моя волна', fullEn: 'Yandex · My Wave' },
  { id: 'mix', short: 'Микс', fullRu: 'Микс Unison', fullEn: 'Unison Mix' },
  { id: 'vk', short: 'VK', fullRu: 'VK Микс', fullEn: 'VK Mix' },
  { id: 'spotify', short: 'Spotify', fullRu: 'Spotify Radio', fullEn: 'Spotify Radio' },
  { id: 'youtube', short: 'YouTube', fullRu: 'YouTube Mix', fullEn: 'YouTube Mix' },
  { id: 'soundcloud', short: 'SC', fullRu: 'SoundCloud', fullEn: 'SoundCloud' },
];

export function WaveStudioView({
  selectedSource,
  activeWaveSource,
  connectedProviders,
  currentTrack,
  isPlaying,
  loading,
  onSelectSource,
  onLaunchWave,
  onPlayPause,
  onNext,
  onOpenAccounts,
  onClose,
}: WaveStudioViewProps) {
  const activeItem = WAVE_ITEMS.find((w) => w.id === selectedSource) ?? WAVE_ITEMS[0];
  const isSelectedPlaying = activeWaveSource === selectedSource && isPlaying;
  const isSelectedCurrent = activeWaveSource === selectedSource && Boolean(currentTrack);
  const needsAuth =
    (selectedSource === 'yandex' || selectedSource === 'spotify' || selectedSource === 'vk') &&
    !connectedProviders.includes(selectedSource as ProviderId);

  const handleMainAction = () => {
    if (loading) return;
    if (needsAuth) {
      onOpenAccounts();
      return;
    }
    if (isSelectedCurrent) {
      onPlayPause();
    } else {
      onLaunchWave(selectedSource);
    }
  };

  return (
    <div className="flex min-h-full flex-col px-4 pb-6 pt-3.5 md:px-6 md:py-5">
      {/* Header row with top-anchored close X */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[0.65rem] font-bold uppercase tracking-[0.2em] text-ink/45">
            {tr('Поток', 'Stream')}
          </div>
          <h1 className="mt-0.5 text-[1.6rem] font-black leading-none tracking-tight text-ink">
            {tr('Моя волна', 'My Wave')}
          </h1>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Закрыть волну', 'Close wave')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/70 transition active:scale-90 active:bg-ink/[0.14] md:hidden"
          >
            <X strokeWidth={1.6} className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Centerpiece orbital Play / Pause trigger */}
      <div className="flex flex-1 flex-col items-center justify-center py-7">
        <div className="relative flex h-44 w-44 items-center justify-center">
          <div
            className={`absolute inset-0 rounded-full border border-ink/20 transition-opacity duration-500 ${
              isSelectedPlaying ? 'animate-ping opacity-25' : 'opacity-60'
            }`}
            style={{ animationDuration: '3.2s' }}
          />
          <div
            className={`absolute inset-2.5 rounded-full border border-dashed border-ink/25 ${
              isSelectedPlaying || loading ? 'animate-spin' : ''
            }`}
            style={{ animationDuration: '22s' }}
          />
          <button
            type="button"
            onClick={handleMainAction}
            disabled={loading}
            aria-label={
              isSelectedPlaying
                ? tr('Пауза', 'Pause')
                : needsAuth
                ? tr('Подключить аккаунт', 'Connect account')
                : tr('Запустить волну', 'Launch wave')
            }
            className="relative z-10 flex h-24 w-24 items-center justify-center rounded-full bg-ink text-canvas shadow-[0_0_48px_rgb(var(--color-ink)/0.26)] transition active:scale-95 disabled:opacity-80"
          >
            {loading ? (
              <Loader2 className="h-8 w-8 animate-spin" />
            ) : isSelectedPlaying ? (
              <Pause className="h-8 w-8 fill-current" />
            ) : (
              <Play className="h-8 w-8 translate-x-[2px] fill-current" />
            )}
          </button>
        </div>

        <div className="mt-4 text-center">
          <div className="text-base font-bold tracking-tight text-ink">
            {tr(activeItem.fullRu, activeItem.fullEn)}
          </div>
          <div className="mt-1 text-xs text-ink/55">
            {loading
              ? tr('Загружаем поток…', 'Loading stream…')
              : needsAuth
              ? tr('Нужно подключить аккаунт', 'Account connection required')
              : isSelectedPlaying
              ? tr('Сейчас играет', 'Now playing')
              : tr('Бесконечный поток под ваш вкус', 'Endless stream tailored to you')}
          </div>
        </div>

        {needsAuth && (
          <button
            type="button"
            onClick={onOpenAccounts}
            className="mobile-glass-surface mt-4 rounded-full px-4 py-2 text-xs font-semibold text-ink transition active:scale-95"
          >
            {tr('Подключить аккаунт', 'Connect account')}
          </button>
        )}
      </div>

      {/* 3×2 Source grid */}
      <div>
        <div className="mb-2.5 text-[0.65rem] font-bold uppercase tracking-[0.18em] text-ink/45">
          {tr('Источник', 'Source')}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {WAVE_ITEMS.map((item) => {
            const active = selectedSource === item.id;
            const locked =
              (item.id === 'yandex' || item.id === 'spotify' || item.id === 'vk') &&
              !connectedProviders.includes(item.id as ProviderId);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSource(item.id)}
                className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-3 text-xs font-semibold transition active:scale-95 ${
                  active
                    ? 'bg-ink text-canvas shadow-[0_6px_22px_rgb(var(--color-ink)/0.22)]'
                    : 'mobile-glass-surface text-ink/75 hover:text-ink'
                } ${locked && !active ? 'opacity-55' : ''}`}
              >
                <span className="flex h-5 w-5 items-center justify-center">
                  {item.id === 'mix' ? (
                    <span
                      className={`block h-2.5 w-2.5 rounded-full ${
                        active ? 'bg-canvas' : 'bg-current'
                      }`}
                    />
                  ) : (
                    <ProviderIcon provider={item.id} className="h-[1.15rem] w-[1.15rem]" />
                  )}
                </span>
                <span className="truncate">{item.short}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active wave now-playing control card */}
      {activeWaveSource && currentTrack && (
        <div className="mobile-glass-surface mt-4 flex items-center gap-3 rounded-2xl p-2.5">
          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-ink/[0.08]">
            {currentTrack.artwork_url ? (
              <img src={currentTrack.artwork_url} alt="" className="h-full w-full object-cover" />
            ) : null}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-ink">{currentTrack.title}</div>
            <div className="truncate text-xs text-ink/55">{currentTrack.artists.join(', ')}</div>
          </div>
          <button
            type="button"
            onClick={onNext}
            aria-label={tr('Следующий трек', 'Next track')}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink transition active:scale-90"
          >
            <SkipForward className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
