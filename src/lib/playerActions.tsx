import { createContext, useContext, type ReactNode } from 'react';
import type { LyricsAvailabilityFlag, PlaylistSummary, ProviderId, Track } from '../types';

export interface RemotePlaylistRef {
  provider: ProviderId;
  playlist: PlaylistSummary;
}

export interface PlayerActionsValue {
  playlists: PlaylistSummary[];
  remotePlaylists: RemotePlaylistRef[];
  playNext: (track: Track) => void;
  addToQueue: (track: Track) => void;
  appendTracksToQueue: (tracks: Track[]) => void;
  playTracksList: (tracks: Track[], shuffle?: boolean) => void;
  quickPlayPlaylist: (
    kind: 'local' | 'account',
    id: string,
    provider?: ProviderId,
    shuffle?: boolean,
  ) => Promise<void>;
  quickQueuePlaylist: (
    kind: 'local' | 'account',
    id: string,
    provider?: ProviderId,
  ) => Promise<void>;
  quickPlayAlbum: (provider: ProviderId, albumId: string, shuffle?: boolean) => Promise<void>;
  quickQueueAlbum: (provider: ProviderId, albumId: string) => Promise<void>;
  deletePlaylist: (id: string) => void;
  addTrackToPlaylist: (playlistId: string, track: Track) => void;
  addTrackToRemotePlaylist: (provider: ProviderId, playlistId: string, track: Track) => void;
  renameRemotePlaylist: (provider: ProviderId, pl: PlaylistSummary) => void;
  deleteRemotePlaylist: (provider: ProviderId, pl: PlaylistSummary) => void;
  toggleLike: (track: Track) => void;
  findUncensored: (track: Track) => void;
  openBlacklistRule?: (track: Track) => void;
  openArtistName: (name: string) => void;
  openAlbumForTrack: (track: Track) => void;
  seekMs: (ms: number) => void;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
  lyricsFlags?: Record<string, LyricsAvailabilityFlag>;
  requestLyricsFlags?: (tracks: Track[]) => void;
}

const PlayerActionsContext = createContext<PlayerActionsValue | null>(null);

export function PlayerActionsProvider({
  value,
  children,
}: {
  value: PlayerActionsValue;
  children: ReactNode;
}) {
  return (
    <PlayerActionsContext.Provider value={value}>{children}</PlayerActionsContext.Provider>
  );
}

export function usePlayerActions(): PlayerActionsValue {
  const ctx = useContext(PlayerActionsContext);
  if (!ctx) {
    throw new Error('usePlayerActions must be used inside PlayerActionsProvider');
  }
  return ctx;
}

export interface PlaybackProgressValue {
  currentTimeMs: number;
  durationMs: number;
  getLiveTimeMs?: () => number;
}

const PlaybackProgressContext = createContext<PlaybackProgressValue>({
  currentTimeMs: 0,
  durationMs: 0,
});

export function PlaybackProgressProvider({
  value,
  children,
}: {
  value: PlaybackProgressValue;
  children: ReactNode;
}) {
  return (
    <PlaybackProgressContext.Provider value={value}>{children}</PlaybackProgressContext.Provider>
  );
}

export function usePlaybackProgress(): PlaybackProgressValue {
  return useContext(PlaybackProgressContext);
}
