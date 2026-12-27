import type { ProviderId } from '../types';

const META: Record<ProviderId, { label: string; filled: boolean }> = {
  yandex: { label: 'Яндекс', filled: true },
  spotify: { label: 'Spotify', filled: false },
  vk: { label: 'VK', filled: false },
  youtube: { label: 'YouTube', filled: false },
  soundcloud: { label: 'SoundCloud', filled: false },
};

export function ProviderBadge({ provider, compact = false }: { provider: ProviderId; compact?: boolean }) {
  const m = META[provider] ?? META.youtube;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium leading-none tracking-tight ${
        m.filled
          ? 'border-ink/80 bg-ink text-[#f7f6f3]'
          : 'border-ink/15 bg-white/60 text-ink/75'
      } ${compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${m.filled ? 'bg-[#f7f6f3]' : 'bg-ink/50'}`} />
      {m.label}
    </span>
  );
}
