export type ProviderId = 'yandex' | 'youtube' | 'soundcloud' | 'spotify' | 'vk';

export interface Track {
  provider: ProviderId;
  track_id: string;
  title: string;
  artists: string[];
  album?: string | null;
  duration_ms: number;
  artwork_url?: string | null;
  isrc?: string | null;
  external_url?: string | null;
  explicit?: boolean;
  available?: boolean;
  extra?: Record<string, unknown>;
}

export interface PlaylistTrack extends Track {
  position: number;
  added_at?: string | null;
}

export interface PlaylistSummary {
  id: string;
  name: string;
  description?: string | null;
  cover_url?: string | null;
  track_count: number;
  provider?: string | null;
  source_playlist_id?: string | null;
  is_virtual?: boolean;
  owner?: string | null;
  updated_at?: string | null;
}

export interface PlaylistDetail extends PlaylistSummary {
  tracks: PlaylistTrack[];
}

export interface AccountProfile {
  provider: ProviderId;
  connected: boolean;
  user_id?: string | null;
  username?: string | null;
  display_name?: string | null;
  avatar_url?: string | null;
  has_subscription?: boolean | null;
  subscription_label?: string | null;
  error?: string | null;
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  status: 'ready' | 'needs_auth' | 'planned';
  supports_auth: boolean;
  supports_playlists: boolean;
  supports_import: boolean;
  supports_lyrics: boolean;
  description: string;
  account?: AccountProfile | null;
}

export interface SearchProviderResult {
  provider: ProviderId;
  tracks: Track[];
  error?: string | null;
  elapsed_ms: number;
}

export interface SearchResponse {
  query: string;
  tracks: Track[];
  by_provider: SearchProviderResult[];
}

export interface LyricLine {
  time_ms: number;
  text: string;
}

export interface LyricsResult {
  found: boolean;
  synced: boolean;
  source?: string | null;
  plain_lyrics?: string | null;
  lines: LyricLine[];
}

export interface MatchedTrackResult {
  source: Track;
  matched?: Track | null;
  score: number;
  status: 'matched' | 'kept_original' | 'unmatched';
}

export interface ImportPlaylistResponse {
  playlist: PlaylistDetail;
  total_source: number;
  matched_count: number;
  unmatched_count: number;
  items: MatchedTrackResult[];
}

export type ProxyScope = 'foreign' | 'youtube_soundcloud' | 'all';

export interface SettingsPayload {
  eq_enabled: boolean;
  eq_preset: string;
  eq_gains: number[];
  preamp_db: number;
  balance: number;
  volume: number;
  audio_quality: 'high' | 'medium' | 'low';
  auto_match_fallback: boolean;
  proxy_enabled: boolean;
  proxy_url: string;
  proxy_scope: ProxyScope;
  auto_replace_censored: boolean;
  prefer_explicit: boolean;
  uncensored_sources: ProviderId[];
}

export interface ProxyTestResult {
  ok: boolean;
  proxy: string;
  youtube_ok: boolean;
  youtube_ms?: number | null;
  soundcloud_ok: boolean;
  soundcloud_ms?: number | null;
  exit_ip?: string | null;
  error?: string | null;
}

export interface ReplaceCensoredItem {
  index: number;
  status: 'replaced' | 'not_found';
  original: Track;
  replacement?: Track | null;
  score: number;
  reason: string;
}

export interface ReplaceCensoredResponse {
  playlist: PlaylistDetail;
  scanned: number;
  replaced_count: number;
  not_found_count: number;
  items: ReplaceCensoredItem[];
}

export interface EqPresetsResponse {
  frequencies: number[];
  presets: Record<string, number[]>;
}

declare global {
  interface Window {
    pywebview?: {
      api?: {
        toggle_mini: (enable?: boolean) => Promise<boolean>;
        open_external: (url: string) => Promise<boolean>;
        is_mini: () => Promise<boolean>;
      };
    };
  }
}
