import type { ProviderId } from '../types';
import { tr } from '../lib/i18n';

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  yandex: 'Яндекс',
  spotify: 'Spotify',
  vk: 'VK',
  youtube: 'YouTube',
  soundcloud: 'SoundCloud',
};

export function getProviderLabel(provider: ProviderId): string {
  return provider === 'yandex' ? tr('Яндекс', 'Yandex') : PROVIDER_LABELS[provider];
}

const META: Record<ProviderId, { label: string; filled: boolean }> = {
  yandex: { label: 'Яндекс', filled: true },
  spotify: { label: 'Spotify', filled: false },
  vk: { label: 'VK', filled: false },
  youtube: { label: 'YouTube', filled: false },
  soundcloud: { label: 'SoundCloud', filled: false },
};

export function ProviderIcon({
  provider,
  className = 'h-3.5 w-3.5',
}: {
  provider: ProviderId;
  className?: string;
}) {
  switch (provider) {
    case 'yandex':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
          <path d="M13.8 3.5h-2.1C8.3 3.5 6.4 5.4 6.4 8.5c0 2.5 1.1 4.1 3.1 5.1L6 20.5h3l3.2-6.3h1.6v6.3h2.8V3.5h-2.8Zm0 8.2h-1.4c-1.8 0-3-.9-3-3.1 0-1.9 1-2.8 2.8-2.8h1.6v5.9Z" />
        </svg>
      );
    case 'spotify':
      return (
        <svg
          viewBox="0 0 24 24"
          className={className}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9.25" strokeWidth="1.9" />
          <path d="M7.4 9.5c3.2-1 6.8-.7 9.6.9" strokeWidth="1.95" />
          <path d="M8.3 12.7c2.6-.7 5.5-.5 7.8.8" strokeWidth="1.75" />
          <path d="M9.1 15.7c2-.5 4.2-.3 6 .6" strokeWidth="1.55" />
        </svg>
      );
    case 'vk':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
          <path d="M13.1 17.5c-5.9 0-9.3-4.1-9.4-10.9h3c.1 5 2.3 7.1 4 7.5V6.6h2.8v4.3c1.7-.2 3.4-2.1 4-4.3h2.8c-.5 2.7-2.4 4.6-3.8 5.4 1.4.7 3.6 2.4 4.4 5.5h-3.1c-.7-2.1-2.3-3.7-4.3-3.9v3.9h-.4Z" />
        </svg>
      );
    case 'youtube':
      return (
        <svg
          viewBox="0 0 24 24"
          className={className}
          fill="currentColor"
          fillRule="evenodd"
          clipRule="evenodd"
          aria-hidden="true"
        >
          <path d="M21.4 7.8a2.7 2.7 0 0 0-1.9-1.9C17.8 5.4 12 5.4 12 5.4s-5.8 0-7.5.5A2.7 2.7 0 0 0 2.6 7.8C2.1 9.5 2.1 12 2.1 12s0 2.5.5 4.2a2.7 2.7 0 0 0 1.9 1.9c1.7.5 7.5.5 7.5.5s5.8 0 7.5-.5a2.7 2.7 0 0 0 1.9-1.9c.5-1.7.5-4.2.5-4.2s0-2.5-.5-4.2ZM10 14.9V9.1l5.1 2.9-5.1 2.9Z" />
        </svg>
      );
    case 'soundcloud':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
          <rect x="1.8" y="13.2" width="1.6" height="4" rx="0.8" />
          <rect x="4.6" y="11" width="1.6" height="6.2" rx="0.8" />
          <rect x="7.4" y="11.6" width="1.6" height="5.6" rx="0.8" />
          <path d="M11 17.2h7.6a3.3 3.3 0 0 0 .4-6.56 4.75 4.75 0 0 0-8.9-1.36V17.2Z" />
        </svg>
      );
  }
}

export function ProviderBadge({ provider, compact = false }: { provider: ProviderId; compact?: boolean }) {
  const m = META[provider] ?? META.youtube;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium leading-none tracking-tight ${
        m.filled
          ? 'border-ink/80 bg-ink text-canvas'
          : 'border-ink/15 bg-white/60 text-ink/75'
      } ${compact ? 'px-2 py-0.5 text-[0.625rem]' : 'px-2.5 py-1 text-[0.6875rem]'}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${m.filled ? 'bg-canvas' : 'bg-ink/50'}`} />
      {getProviderLabel(provider)}
    </span>
  );
}
