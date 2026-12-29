import {
  Copy,
  Download,
  ExternalLink,
  Heart,
  ListEnd,
  ListPlus,
  ListStart,
  Pause,
  Pencil,
  Play,
  ShieldCheck,
  Shuffle,
  Timer,
  Trash2,
  Undo2,
  UserRound,
} from 'lucide-react';
import type { ContextMenuEntry } from '../components/ContextMenu';
import { getProviderLabel, ProviderIcon } from '../components/ProviderBadge';
import type { PlaylistSummary, ProviderId, Track } from '../types';
import { tr } from './i18n';
import { openExternalUrl } from './api';
import type { RemotePlaylistRef } from './playerActions';

export interface BuildTrackMenuOptions {
  track: Track;
  isActive: boolean;
  isPlaying: boolean;
  liked: boolean;
  playlists: PlaylistSummary[];
  remotePlaylists?: RemotePlaylistRef[];
  onPlay: () => void;
  onPlayNext?: () => void;
  onAddToQueue?: () => void;
  onToggleLike: () => void;
  onAddToPlaylist: (playlistId: string) => void;
  onAddToRemotePlaylist?: (provider: ProviderId, playlistId: string) => void;
  onFindUncensored?: () => void;
  onOpenBlacklistRule?: () => void;
  onRevertTrack?: () => void;
  onRemoveFromPlaylist?: () => void;
  onOpenArtistName?: (name: string) => void;
  onNotify?: (msg: string) => void;
  sleepTimerMode?: number | 'track' | null;
  sleepRemainingSec?: number | null;
  onSetSleepTimer?: (mode: number | 'track' | null) => void;
}

export function buildTrackMenuEntries(opts: BuildTrackMenuOptions): ContextMenuEntry[] {
  const { track } = opts;
  const entries: ContextMenuEntry[] = [
    {
      kind: 'item',
      label: opts.isActive && opts.isPlaying ? tr('Пауза', 'Pause') : tr('Воспроизвести', 'Play'),
      icon: opts.isActive && opts.isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />,
      onClick: opts.onPlay,
    },
  ];

  if (opts.onPlayNext) {
    entries.push({
      kind: 'item',
      label: tr('Играть следующим', 'Play next'),
      icon: <ListStart className="h-3.5 w-3.5" />,
      onClick: opts.onPlayNext,
    });
  }
  if (opts.onAddToQueue) {
    entries.push({
      kind: 'item',
      label: tr('Добавить в очередь', 'Add to queue'),
      icon: <ListEnd className="h-3.5 w-3.5" />,
      onClick: opts.onAddToQueue,
    });
  }

  entries.push({ kind: 'divider' });

  entries.push({
    kind: 'item',
    label: opts.liked ? tr('Убрать из избранного', 'Remove from favorites') : tr('В избранное', 'Add to favorites'),
    icon: <Heart className={`h-3.5 w-3.5 ${opts.liked ? 'fill-current' : ''}`} />,
    onClick: opts.onToggleLike,
  });

  // Cascading level 1: choose platform -> level 2: choose playlist
  const platformSubmenu: ContextMenuEntry[] = [
    {
      kind: 'item',
      label: 'Unison',
      icon: <span className="h-2 w-2 rounded-full bg-current" />,
      hint: opts.playlists.length > 0 ? String(opts.playlists.length) : undefined,
      submenu:
        opts.playlists.length > 0
          ? opts.playlists.map((pl) => ({
              kind: 'item',
              label: pl.name,
              hint: String(pl.track_count),
              onClick: () => opts.onAddToPlaylist(pl.id),
            }))
          : [{ kind: 'label', text: tr('Сначала создайте плейлист', 'Create a playlist first') }],
    },
  ];

  const remoteList = opts.remotePlaylists ?? [];
  if (remoteList.length > 0 && opts.onAddToRemotePlaylist) {
    const byProvider = new Map<ProviderId, RemotePlaylistRef[]>();
    for (const r of remoteList) {
      if (!byProvider.has(r.provider)) byProvider.set(r.provider, []);
      byProvider.get(r.provider)!.push(r);
    }
    for (const [prov, items] of byProvider.entries()) {
      platformSubmenu.push({
        kind: 'item',
        label: getProviderLabel(prov),
        icon: <ProviderIcon provider={prov} className="h-3.5 w-3.5" />,
        hint: String(items.length),
        submenu: items.map((r) => ({
          kind: 'item',
          label: r.playlist.name,
          hint: String(r.playlist.track_count),
          onClick: () => opts.onAddToRemotePlaylist?.(r.provider, r.playlist.id),
        })),
      });
    }
  }

  entries.push({
    kind: 'item',
    label: tr('Добавить в плейлист', 'Add to playlist'),
    icon: <ListPlus className="h-3.5 w-3.5" />,
    submenu: platformSubmenu,
  });

  if (opts.onFindUncensored) {
    entries.push({
      kind: 'item',
      label: tr('Найти без цензуры', 'Find uncensored'),
      icon: <ShieldCheck className="h-3.5 w-3.5" />,
      onClick: opts.onFindUncensored,
    });
  }

  if (opts.onOpenBlacklistRule) {
    entries.push({
      kind: 'item',
      label: tr('BLACK LIST · Правило…', 'BLACK LIST · Rule…'),
      icon: <ShieldCheck className="h-3.5 w-3.5" />,
      onClick: opts.onOpenBlacklistRule,
    });
  }

  if (opts.onRevertTrack && Boolean(track.extra?.original_censored)) {
    entries.push({
      kind: 'item',
      label: tr('Вернуть исходный трек', 'Restore original track'),
      icon: <Undo2 className="h-3.5 w-3.5" />,
      onClick: opts.onRevertTrack,
    });
  }

  entries.push({ kind: 'divider' });

  if (opts.onOpenArtistName && track.artists.length > 0) {
    entries.push({
      kind: 'item',
      label: `${tr('Артист', 'Artist')}: ${track.artists[0]}`,
      icon: <UserRound className="h-3.5 w-3.5" />,
      onClick: () => opts.onOpenArtistName?.(track.artists[0]),
    });
  }

  entries.push({
    kind: 'item',
    label: tr('Копировать название', 'Copy title'),
    icon: <Copy className="h-3.5 w-3.5" />,
    onClick: () => {
      const text = track.artists.length > 0 ? `${track.artists.join(', ')} — ${track.title}` : track.title;
      void navigator.clipboard?.writeText(text).catch(() => undefined);
      opts.onNotify?.(tr('Скопировано в буфер обмена', 'Copied to clipboard'));
    },
  });

  if (track.external_url) {
    entries.push({
      kind: 'item',
      label: tr('Открыть на платформе', 'Open on platform'),
      icon: <ExternalLink className="h-3.5 w-3.5" />,
      onClick: () => openExternalUrl(track.external_url!),
    });
  }

  if (opts.onSetSleepTimer) {
    const mode = opts.sleepTimerMode ?? null;
    const hint =
      mode === 'track'
        ? tr('после трека', 'after track')
        : typeof opts.sleepRemainingSec === 'number' && opts.sleepRemainingSec > 0
        ? `${Math.ceil(opts.sleepRemainingSec / 60)}${tr('м', 'm')}`
        : undefined;
    const item = (val: number | 'track' | null, label: string): ContextMenuEntry => ({
      kind: 'item',
      label: mode === val ? `• ${label}` : label,
      onClick: () => opts.onSetSleepTimer?.(val),
    });
    entries.push({ kind: 'divider' });
    entries.push({
      kind: 'item',
      label: tr('Таймер сна', 'Sleep timer'),
      icon: <Timer className="h-3.5 w-3.5" />,
      hint,
      submenu: [
        item(null, tr('Выкл', 'Off')),
        item(15, tr('15 минут', '15 minutes')),
        item(30, tr('30 минут', '30 minutes')),
        item(45, tr('45 минут', '45 minutes')),
        item(60, tr('60 минут', '60 minutes')),
        item('track', tr('После текущего трека', 'End of current track')),
      ],
    });
  }

  if (opts.onRemoveFromPlaylist) {
    entries.push({ kind: 'divider' });
    entries.push({
      kind: 'item',
      label: tr('Убрать из плейлиста', 'Remove from playlist'),
      icon: <Trash2 className="h-3.5 w-3.5" />,
      onClick: opts.onRemoveFromPlaylist,
    });
  }

  return entries;
}

export interface BuildCollectionMenuOptions {
  onPlay: () => void;
  onShufflePlay: () => void;
  onAddToQueue: () => void;
  onOpen: () => void;
  onSyncToLocal?: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  deleteLabel?: string;
}

export function buildCollectionMenuEntries(opts: BuildCollectionMenuOptions): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = [
    {
      kind: 'item',
      label: tr('Слушать', 'Play'),
      icon: <Play className="h-3.5 w-3.5 fill-current" />,
      onClick: opts.onPlay,
    },
    {
      kind: 'item',
      label: tr('Перемешать и слушать', 'Shuffle & play'),
      icon: <Shuffle className="h-3.5 w-3.5" />,
      onClick: opts.onShufflePlay,
    },
    {
      kind: 'item',
      label: tr('Добавить в очередь', 'Add to queue'),
      icon: <ListEnd className="h-3.5 w-3.5" />,
      onClick: opts.onAddToQueue,
    },
    { kind: 'divider' },
    {
      kind: 'item',
      label: tr('Открыть', 'Open'),
      icon: <ExternalLink className="h-3.5 w-3.5" />,
      onClick: opts.onOpen,
    },
  ];

  if (opts.onSyncToLocal) {
    entries.push({
      kind: 'item',
      label: tr('Сохранить в общие Unison', 'Save to Unison library'),
      icon: <Download className="h-3.5 w-3.5" />,
      onClick: opts.onSyncToLocal,
    });
  }

  if (opts.onRename) {
    entries.push({
      kind: 'item',
      label: tr('Переименовать', 'Rename'),
      icon: <Pencil className="h-3.5 w-3.5" />,
      onClick: opts.onRename,
    });
  }

  if (opts.onDelete) {
    entries.push({ kind: 'divider' });
    entries.push({
      kind: 'item',
      label: opts.deleteLabel || tr('Удалить плейлист', 'Delete playlist'),
      icon: <Trash2 className="h-3.5 w-3.5" />,
      onClick: opts.onDelete,
    });
  }

  return entries;
}
