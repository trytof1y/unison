import { tr } from './i18n';
import type {
  AccountProfile,
  AlbumDetail,
  ArtistDetail,
  ArtistTracksPage,
  EqPresetsResponse,
  ImportPlaylistResponse,
  LyricsAvailabilityFlag,
  LyricsResult,
  PlaylistDetail,
  PlaylistSummary,
  ProviderId,
  ProviderInfo,
  ProxyTestResult,
  RecommendationsResponse,
  ReplaceCensoredResponse,
  SearchProviderResult,
  SearchResponse,
  SearchSuggestionsResponse,
  SettingsPayload,
  Track,
  UiStatePayload,
  UpdateInfo,
  WaveSourceId,
} from '../types';

const API_BASE = '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!resp.ok) {
    let detail = `${tr('Ошибка', 'Error')} ${resp.status}`;
    try {
      const data = await resp.json();
      if (data?.detail) detail = String(data.detail);
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return resp.json() as Promise<T>;
}

export function trackUid(t: Track): string {
  return `${t.provider}:${t.track_id}`;
}

export function formatDuration(ms: number): string {
  if (!ms || ms < 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function buildStreamUrl(track: Track, quality: string = 'high'): string {
  const params = new URLSearchParams({ quality });
  const srcUrl = track.extra?.source_url;
  if (typeof srcUrl === 'string' && srcUrl.startsWith('http')) {
    params.set('source_url', srcUrl);
  }
  return `${API_BASE}/stream/${track.provider}/${encodeURIComponent(track.track_id)}?${params.toString()}`;
}

export function openExternalUrl(url: string): void {
  if (window.pywebview?.api?.open_external) {
    window.pywebview.api.open_external(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export const api = {
  getProviders: () => request<ProviderInfo[]>('/providers'),
  getYandexOAuthInfo: () =>
    request<{ oauth_url: string; instructions: string[] }>('/accounts/yandex/oauth-info'),
  connectYandex: (token: string) =>
    request<AccountProfile>('/accounts/yandex', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  disconnectYandex: () =>
    request<{ connected: boolean }>('/accounts/yandex', { method: 'DELETE' }),
  startSpotifyOAuth: (client_id: string) =>
    request<{ auth_url: string; redirect_uri: string; state: string }>(
      '/accounts/spotify/oauth-start',
      { method: 'POST', body: JSON.stringify({ client_id }) },
    ),
  connectSpotifyManual: (token: string, client_id?: string) =>
    request<AccountProfile>('/accounts/spotify', {
      method: 'POST',
      body: JSON.stringify({ token, client_id: client_id || null }),
    }),
  disconnectSpotify: () =>
    request<{ connected: boolean }>('/accounts/spotify', { method: 'DELETE' }),
  getVkOAuthInfo: () =>
    request<{ oauth_url: string; instructions: string[] }>('/accounts/vk/oauth-info'),
  connectVk: (token: string, user_agent?: string) =>
    request<AccountProfile>('/accounts/vk', {
      method: 'POST',
      body: JSON.stringify({ token, user_agent: user_agent || null }),
    }),
  disconnectVk: () =>
    request<{ connected: boolean }>('/accounts/vk', { method: 'DELETE' }),
  connectSoundCloud: (profile_url?: string, oauth_token?: string) =>
    request<AccountProfile>('/accounts/soundcloud', {
      method: 'POST',
      body: JSON.stringify({
        profile_url: profile_url || null,
        oauth_token: oauth_token || null,
      }),
    }),
  disconnectSoundCloud: () =>
    request<{ connected: boolean }>('/accounts/soundcloud', { method: 'DELETE' }),
  connectYouTube: (playlist_urls: string[], cookies_txt?: string, display_name?: string) =>
    request<AccountProfile>('/accounts/youtube', {
      method: 'POST',
      body: JSON.stringify({
        playlist_urls,
        cookies_txt: cookies_txt || null,
        display_name: display_name || null,
      }),
    }),
  disconnectYouTube: () =>
    request<{ connected: boolean }>('/accounts/youtube', { method: 'DELETE' }),
  getAccountPlaylists: (provider: ProviderId) =>
    request<PlaylistSummary[]>(`/account/${provider}/playlists`),
  getAccountPlaylistDetail: (provider: ProviderId, playlistId: string) =>
    request<PlaylistDetail>(`/account/${provider}/playlists/${encodeURIComponent(playlistId)}`),
  syncAccountPlaylist: (provider: ProviderId, playlistId: string) =>
    request<PlaylistDetail>(`/account/${provider}/sync/${encodeURIComponent(playlistId)}`, {
      method: 'POST',
    }),
  createAccountPlaylist: (provider: ProviderId, name: string) =>
    request<PlaylistSummary>(`/account/${provider}/playlists`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  renameAccountPlaylist: (provider: ProviderId, playlistId: string, name: string) =>
    request<PlaylistDetail>(`/account/${provider}/playlists/${encodeURIComponent(playlistId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  deleteAccountPlaylist: (provider: ProviderId, playlistId: string) =>
    request<{ deleted: boolean }>(`/account/${provider}/playlists/${encodeURIComponent(playlistId)}`, {
      method: 'DELETE',
    }),
  addTrackToAccountPlaylist: (provider: ProviderId, playlistId: string, track: Track) =>
    request<PlaylistDetail>(`/account/${provider}/playlists/${encodeURIComponent(playlistId)}/tracks`, {
      method: 'POST',
      body: JSON.stringify({ track }),
    }),
  removeTrackFromAccountPlaylist: (
    provider: ProviderId,
    playlistId: string,
    trackId: string,
    position?: number,
  ) =>
    request<PlaylistDetail>(
      `/account/${provider}/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}${
        position !== undefined ? `?position=${position}` : ''
      }`,
      { method: 'DELETE' },
    ),
  search: (q: string, providers: ProviderId[], limit = 20, offset = 0, signal?: AbortSignal) =>
    request<SearchResponse>(
      `/search?q=${encodeURIComponent(q)}&providers=${providers.join(',')}&limit=${limit}&offset=${offset}`,
      { signal },
    ),
  getSuggestions: (q: string, signal?: AbortSignal) =>
    request<SearchSuggestionsResponse>(`/search/suggest?q=${encodeURIComponent(q)}`, { signal }),
  streamSearch: async (
    q: string,
    providers: ProviderId[],
    limit: number,
    onProvider: (res: SearchProviderResult) => void,
    signal?: AbortSignal,
    offset = 0,
  ): Promise<void> => {
    const resp = await fetch(
      `${API_BASE}/search/stream?q=${encodeURIComponent(q)}&providers=${providers.join(',')}&limit=${limit}&offset=${offset}`,
      { signal },
    );
    if (!resp.ok || !resp.body) {
      throw new Error(`${tr('Ошибка поиска', 'Search error')} (${resp.status})`);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';
      for (const chunk of chunks) {
        const line = chunk.trim();
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        try {
          const evt = JSON.parse(raw) as { type: string; result?: SearchProviderResult };
          if (evt.type === 'provider' && evt.result) {
            onProvider(evt.result);
          }
        } catch {
          // ignore malformed SSE line
        }
      }
    }
  },
  getArtistDetail: (provider: ProviderId, artistId: string) =>
    request<ArtistDetail>(`/artist/${provider}/${encodeURIComponent(artistId)}`),
  getArtistByName: (name: string, provider?: ProviderId) =>
    request<ArtistDetail>(
      `/artist-by-name?name=${encodeURIComponent(name)}${provider ? `&provider=${encodeURIComponent(provider)}` : ''}`,
    ),
  getArtistTracks: (
    provider: ProviderId,
    artistId: string,
    kind: 'popular' | 'recent',
    offset = 0,
    limit = 30,
    name?: string,
  ) => {
    const params = new URLSearchParams({
      kind,
      offset: String(offset),
      limit: String(limit),
    });
    if (name) params.set('name', name);
    return request<ArtistTracksPage>(
      `/artist/${provider}/${encodeURIComponent(artistId)}/tracks?${params.toString()}`,
    );
  },
  getAlbumDetail: (provider: ProviderId, albumId: string) =>
    request<AlbumDetail>(`/album/${provider}/${encodeURIComponent(albumId)}`),
  listPlaylists: () => request<PlaylistSummary[]>('/playlists'),
  createPlaylist: (name: string, description?: string) =>
    request<PlaylistDetail>('/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    }),
  getPlaylist: (id: string) => request<PlaylistDetail>(`/playlists/${id}`),
  renamePlaylist: (id: string, name: string, description?: string) =>
    request<PlaylistDetail>(`/playlists/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name, description }),
    }),
  deletePlaylist: (id: string) =>
    request<{ deleted: boolean }>(`/playlists/${id}`, { method: 'DELETE' }),
  addTrackToPlaylist: (playlistId: string, track: Track) =>
    request<PlaylistDetail>(`/playlists/${playlistId}/tracks`, {
      method: 'POST',
      body: JSON.stringify({ track }),
    }),
  removeTrackFromPlaylist: (playlistId: string, provider: string, trackId: string) =>
    request<PlaylistDetail>(
      `/playlists/${playlistId}/tracks/${provider}/${encodeURIComponent(trackId)}`,
      { method: 'DELETE' },
    ),
  importPlaylist: (url: string, targetPlaylistName?: string, targetProvider?: ProviderId | '') =>
    request<ImportPlaylistResponse>('/import', {
      method: 'POST',
      body: JSON.stringify({
        url,
        target_playlist_name: targetPlaylistName || null,
        target_provider: targetProvider || null,
      }),
    }),
  getLiked: () => request<Track[]>('/liked'),
  toggleLiked: (track: Track) =>
    request<{ liked: boolean }>('/liked/toggle', {
      method: 'POST',
      body: JSON.stringify(track),
    }),
  getHistory: () => request<Track[]>('/history'),
  recordHistory: (track: Track) =>
    request<{ ok: boolean }>('/history', { method: 'POST', body: JSON.stringify(track) }),
  getLyrics: (track: Track, source?: string) => {
    const params = new URLSearchParams({
      provider: track.provider,
      track_id: track.track_id,
      title: track.title,
      artist: track.artists.join(', '),
      duration_ms: String(track.duration_ms || 0),
    });
    const orig = track.extra?.original_censored as { title?: string; artists?: string[] } | undefined;
    if (orig?.title) {
      params.set('alt_title', orig.title);
      if (Array.isArray(orig.artists) && orig.artists.length) {
        params.set('alt_artist', orig.artists.join(', '));
      }
    }
    if (source) {
      params.set('source', source);
    }
    return request<LyricsResult>(`/lyrics?${params.toString()}`);
  },
  saveCustomLyrics: (provider: string, track_id: string, text: string) =>
    request<{ ok: boolean; source: string; source_id: string }>('/lyrics/custom', {
      method: 'POST',
      body: JSON.stringify({ provider, track_id, text }),
    }),
  deleteCustomLyrics: (provider: string, track_id: string) =>
    request<{ ok: boolean }>(
      `/lyrics/custom?provider=${encodeURIComponent(provider)}&track_id=${encodeURIComponent(track_id)}`,
      { method: 'DELETE' },
    ),
  getEqPresets: () => request<EqPresetsResponse>('/eq-presets'),
  checkLyricsBatch: (tracks: { provider: ProviderId; track_id: string }[]) =>
    request<Record<string, LyricsAvailabilityFlag>>('/lyrics/check-batch', {
      method: 'POST',
      body: JSON.stringify({ tracks }),
    }),
  getBlacklistRules: () => request<import('../types').BlacklistRule[]>('/blacklist/rules'),
  pinBlacklistVersion: (original_track: Track, replacement_track: Track, note?: string) =>
    request<import('../types').BlacklistRule>('/blacklist/pin', {
      method: 'POST',
      body: JSON.stringify({ original_track, replacement_track, note }),
    }),
  whitelistBlacklistTrack: (track: Track, note?: string) =>
    request<import('../types').BlacklistRule>('/blacklist/whitelist', {
      method: 'POST',
      body: JSON.stringify({ track, note }),
    }),
  deleteBlacklistRule: (uid: string) =>
    request<{ ok: boolean }>(`/blacklist/rules/${encodeURIComponent(uid)}`, {
      method: 'DELETE',
    }),
  searchUncensoredCandidates: (track: Track, priority_order?: ProviderId[]) =>
    request<{ query: string; candidates: import('../types').BlacklistCandidate[] }>(
      '/tracks/search-candidates',
      {
        method: 'POST',
        body: JSON.stringify({ track, priority_order }),
      },
    ),
  getStats: (period: '7d' | '30d' | 'all' = '30d') =>
    request<import('../types').ListeningStats>(`/stats?period=${period}`),
  getSettings: () => request<SettingsPayload>('/settings'),
  saveSettings: (settings: SettingsPayload) =>
    request<SettingsPayload>('/settings', { method: 'PUT', body: JSON.stringify(settings) }),
  getUiState: () => request<UiStatePayload>('/state'),
  saveUiState: (state: UiStatePayload) =>
    request<UiStatePayload>('/state', { method: 'PUT', body: JSON.stringify(state) }),
  saveUiPosition: (current_index: number, current_time_ms: number) =>
    request<{ ok: boolean }>('/state/position', {
      method: 'PATCH',
      body: JSON.stringify({ current_index, current_time_ms }),
    }),
  clearCache: (scope: 'lyrics' | 'streams' | 'all' = 'all') =>
    request<{ ok: boolean; scope: string; cleared_lyrics: number }>('/cache/clear', {
      method: 'POST',
      body: JSON.stringify({ scope }),
    }),
  testProxy: (proxy_url: string) =>
    request<ProxyTestResult>('/settings/proxy/test', {
      method: 'POST',
      body: JSON.stringify({ proxy_url }),
    }),
  replaceCensoredInPlaylist: (
    playlistId: string,
    check_non_explicit = false,
    priority_order?: ProviderId[],
  ) =>
    request<ReplaceCensoredResponse>(`/playlists/${playlistId}/replace-censored`, {
      method: 'POST',
      body: JSON.stringify({ check_non_explicit, priority_order: priority_order ?? null }),
    }),
  revertReplacedTrack: (playlistId: string, provider: ProviderId, trackId: string) =>
    request<PlaylistDetail>(`/playlists/${playlistId}/revert-track`, {
      method: 'POST',
      body: JSON.stringify({ provider, track_id: trackId }),
    }),
  findUncensoredTrack: (track: Track, prefer_explicit = true, blacklist_mode = false) =>
    request<{ found: boolean; track: Track | null; score: number; reason: string }>(
      '/tracks/find-uncensored',
      { method: 'POST', body: JSON.stringify({ track, prefer_explicit, blacklist_mode }) },
    ),
  getRecommendations: (source: WaveSourceId, limit = 18, lastTrackId?: string) => {
    const params = new URLSearchParams({ source, limit: String(limit) });
    if (lastTrackId) params.set('last_track_id', lastTrackId);
    return request<RecommendationsResponse>(`/recommendations?${params.toString()}`);
  },
  sendWaveFeedback: (
    provider: ProviderId,
    track_id: string,
    event: 'started' | 'skip' | 'finished',
    batch_id?: string | null,
    played_seconds = 0,
  ) =>
    request<{ ok: boolean }>('/recommendations/feedback', {
      method: 'POST',
      body: JSON.stringify({
        provider,
        track_id,
        event,
        batch_id: batch_id ?? null,
        played_seconds,
      }),
    }),
  checkUpdate: (force = false) =>
    request<UpdateInfo>(`/update/check${force ? '?force=1' : ''}`),
};

export function prefetchStream(track: Track, quality: 'high' | 'medium' | 'low'): Promise<void> {
  const params = new URLSearchParams({
    provider: track.provider,
    track_id: track.track_id,
    quality,
  });
  const srcUrl = typeof track.extra?.source_url === 'string' ? track.extra.source_url : '';
  if (srcUrl && (track.provider === 'soundcloud' || track.provider === 'youtube')) {
    params.set('source_url', srcUrl);
  }
  return fetch(`/api/stream/prefetch?${params.toString()}`, { method: 'POST' })
    .then(() => undefined)
    .catch(() => undefined);
}
