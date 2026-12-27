import type { ProviderId } from '../types';

const META: Record<ProviderId, { label: string; dot: string; bg: string; text: string }> = {
  yandex: {
    label: 'Яндекс',
    dot: 'bg-[#ffcc00]',
    bg: 'bg-[#ffcc00]/12 border-[#ffcc00]/25',
    text: 'text-[#ffd84d]',
  },
  youtube: {
    label: 'YouTube',
    dot: 'bg-[#ff4d4f]',
    bg: 'bg-[#ff4d4f]/12 border-[#ff4d4f]/25',
    text: 'text-[#ff7875]',
  },
  soundcloud: {
    label: 'SoundCloud',
    dot: 'bg-[#ff7a1a]',
    bg: 'bg-[#ff7a1a]/12 border-[#ff7a1a]/25',
    text: 'text-[#ff9c54]',
  },
  spotify: {
    label: 'Spotify',
    dot: 'bg-[#1db954]',
    bg: 'bg-[#1db954]/12 border-[#1db954]/25',
    text: 'text-[#4ade80]',
  },
  vk: {
    label: 'VK',
    dot: 'bg-[#3b82f6]',
    bg: 'bg-[#3b82f6]/12 border-[#3b82f6]/25',
    text: 'text-[#60a5fa]',
  },
};

export function ProviderBadge({ provider, compact = false }: { provider: ProviderId; compact?: boolean }) {
  const m = META[provider] ?? META.youtube;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium leading-none ${m.bg} ${m.text} ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-1 text-[11px]'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
      {m.label}
    </span>
  );
}
