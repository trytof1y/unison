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
import { PROVIDER_LABELS, ProviderIcon } from '../components/ProviderBadge';
import type { PlaylistSummary, ProviderId, Track } from '../types';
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
      label: opts.isActive && opts.isPlaying ? 'Пауза' : 'Воспроизвести',
      icon: opts.isActive && opts.isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />,
      onClick: opts.onPlay,
    },
  ];

  if (opts.onPlayNext) {
    entries.push({
      kind: 'item',
      label: 'Играть следующим',
      icon: <ListStart className="h-3.5 w-3.5" />,
      onClick: opts.onPlayNext,
    });
  }
  if (opts.onAddToQueue) {
    entries.push({
      kind: 'item',
      label: 'Добавить в очередь',
      icon: <ListEnd className="h-3.5 w-3.5" />,
      onClick: opts.onAddToQueue,
    });
  }

  entries.push({ kind: 'divider' });

  entries.push({
    kind: 'item',
    label: opts.liked ? 'Убрать из избранного' : 'В избранное',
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
          : [{ kind: 'label', text: 'Сначала создайте плейлист' }],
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
        label: PROVIDER_LABELS[prov],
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
    label: 'Добавить в плейлист',
    icon: <ListPlus className="h-3.5 w-3.5" />,
    submenu: platformSubmenu,
  });

  if (opts.onFindUncensored) {
    entries.push({
      kind: 'item',
      label: 'Найти без цензуры',
      icon: <ShieldCheck className="h-3.5 w-3.5" />,
      onClick: opts.onFindUncensored,
    });
  }

  if (opts.onOpenBlacklistRule) {
    entries.push({
      kind: 'item',
      label: 'BLACK LIST · Правило…',
      icon: <ShieldCheck className="h-3.5 w-3.5" />,
      onClick: opts.onOpenBlacklistRule,
    });
  }

  if (opts.onRevertTrack && Boolean(track.extra?.original_censored)) {
    entries.push({
      kind: 'item',
      label: 'Вернуть исходный трек',
      icon: <Undo2 className="h-3.5 w-3.5" />,
      onClick: opts.onRevertTrack,
    });
  }

  entries.push({ kind: 'divider' });

  if (opts.onOpenArtistName && track.artists.length > 0) {
    entries.push({
      kind: 'item',
      label: `Артист: ${track.artists[0]}`,
      icon: <UserRound className="h-3.5 w-3.5" />,
      onClick: () => opts.onOpenArtistName?.(track.artists[0]),
    });
  }

  entries.push({
    kind: 'item',
    label: 'Копировать название',
    icon: <Copy className="h-3.5 w-3.5" />,
    onClick: () => {
      const text = track.artists.length > 0 ? `${track.artists.join(', ')} — ${track.title}` : track.title;
      void navigator.clipboard?.writeText(text).catch(() => undefined);
      opts.onNotify?.('Скопировано в буфер обмена');
    },
  });

  if (track.external_url) {
    entries.push({
      kind: 'item',
      label: 'Открыть на платформе',
      icon: <ExternalLink className="h-3.5 w-3.5" />,
      onClick: () => openExternalUrl(track.external_url!),
    });
  }

  if (opts.onSetSleepTimer) {
    const mode = opts.sleepTimerMode ?? null;
    const hint =
      mode === 'track'
        ? 'после трека'
        : typeof opts.sleepRemainingSec === 'number' && opts.sleepRemainingSec > 0
        ? `${Math.ceil(opts.sleepRemainingSec / 60)}м`
        : undefined;
    const item = (val: number | 'track' | null, label: string): ContextMenuEntry => ({
      kind: 'item',
      label: mode === val ? `• ${label}` : label,
      onClick: () => opts.onSetSleepTimer?.(val),
    });
    entries.push({ kind: 'divider' });
    entries.push({
      kind: 'item',
      label: 'Таймер сна',
      icon: <Timer className="h-3.5 w-3.5" />,
      hint,
      submenu: [
        item(null, 'Выкл'),
        item(15, '15 минут'),
        item(30, '30 минут'),
        item(45, '45 минут'),
        item(60, '60 минут'),
        item('track', 'После текущего трека'),
      ],
    });
  }

  if (opts.onRemoveFromPlaylist) {
    entries.push({ kind: 'divider' });
    entries.push({
      kind: 'item',
      label: 'Убрать из плейлиста',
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
      label: 'Слушать',
      icon: <Play className="h-3.5 w-3.5 fill-current" />,
      onClick: opts.onPlay,
    },
    {
      kind: 'item',
      label: 'Перемешать и слушать',
      icon: <Shuffle className="h-3.5 w-3.5" />,
      onClick: opts.onShufflePlay,
    },
    {
      kind: 'item',
      label: 'Добавить в очередь',
      icon: <ListEnd className="h-3.5 w-3.5" />,
      onClick: opts.onAddToQueue,
    },
    { kind: 'divider' },
    {
      kind: 'item',
      label: 'Открыть',
      icon: <ExternalLink className="h-3.5 w-3.5" />,
      onClick: opts.onOpen,
    },
  ];

  if (opts.onSyncToLocal) {
    entries.push({
      kind: 'item',
      label: 'Сохранить в общие Unison',
      icon: <Download className="h-3.5 w-3.5" />,
      onClick: opts.onSyncToLocal,
    });
  }

  if (opts.onRename) {
    entries.push({
      kind: 'item',
      label: 'Переименовать',
      icon: <Pencil className="h-3.5 w-3.5" />,
      onClick: opts.onRename,
    });
  }

  if (opts.onDelete) {
    entries.push({ kind: 'divider' });
    entries.push({
      kind: 'item',
      label: opts.deleteLabel || 'Удалить плейлист',
      icon: <Trash2 className="h-3.5 w-3.5" />,
      onClick: opts.onDelete,
    });
  }

  return entries;
}
