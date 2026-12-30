export type ProviderId = 'yandex' | 'youtube' | 'soundcloud' | 'spotify' | 'vk';

export interface Track {
  provider: ProviderId;
  track_id: string;
  title: string;
  artists: string[];
  album?: string | null;
  album_id?: string | null;
  duration_ms: number;
  artwork_url?: string | null;
  isrc?: string | null;
  external_url?: string | null;
  explicit?: boolean;
  available?: boolean;
  has_lyrics?: boolean | null;
  has_sync_lyrics?: boolean | null;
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

export interface ArtistSummary {
  provider: ProviderId;
  artist_id: string;
  name: string;
  avatar_url?: string | null;
  genres: string[];
  likes_count?: number | null;
}

export interface AlbumSummary {
  provider: ProviderId;
  album_id: string;
  title: string;
  year?: number | null;
  cover_url?: string | null;
  track_count: number;
  album_type?: string | null;
}

export interface ArtistDetail extends ArtistSummary {
  description?: string | null;
  popular_tracks: Track[];
  recent_tracks?: Track[];
  albums: AlbumSummary[];
  similar_artists: ArtistSummary[];
}

export interface ArtistTracksPage {
  tracks: Track[];
  offset: number;
  next_offset: number;
  has_more: boolean;
  total?: number | null;
}

export interface AlbumDetail extends AlbumSummary {
  artists: string[];
  tracks: Track[];
}

export interface SearchSuggestionsResponse {
  query: string;
  suggestions: string[];
  artists: ArtistSummary[];
  best_track?: Track | null;
}

export interface SearchProviderResult {
  provider: ProviderId;
  tracks: Track[];
  artists?: ArtistSummary[];
  error?: string | null;
  elapsed_ms: number;
  cached?: boolean;
  offset?: number;
  has_more?: boolean;
}

export interface SearchResponse {
  query: string;
  tracks: Track[];
  artists?: ArtistSummary[];
  by_provider: SearchProviderResult[];
}

export interface LyricLine {
  time_ms: number;
  text: string;
}

export type LyricsSourceStatus = 'synced' | 'plain' | 'missing' | 'unavailable' | 'idle';

export interface LyricsSourceInfo {
  id: string;
  label: string;
  synced?: boolean | null;
  status: LyricsSourceStatus;
}

export interface LyricsResult {
  found: boolean;
  synced: boolean;
  source?: string | null;
  source_id?: string | null;
  plain_lyrics?: string | null;
  lines: LyricLine[];
  sources?: LyricsSourceInfo[];
}

export interface LyricsAvailabilityFlag {
  has_lyrics: boolean;
  has_sync_lyrics: boolean;
}

export interface UiStatePayload {
  queue: Track[];
  current_index: number;
  queue_source?: QueueSource | null;
  current_time_ms: number;
  shuffle: boolean;
  repeat: boolean;
  show_home_lyrics: boolean;
  enabled_providers: ProviderId[];
  library_sources: string[];
  library_sub_tab: 'playlists' | 'tracks';
  sheet_tab?: 'library' | 'search' | 'wave';
  saved_view?: Record<string, unknown> | null;
  wave_selected_source: string;
  theme?: 'light' | 'dark';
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

export type ProxyScope = 'foreign' | 'youtube_soundcloud' | 'soundcloud' | 'youtube' | 'all';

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
  ui_scale_mul?: number;
  language?: 'ru' | 'en';
  bh_enabled?: boolean;
  bh_quality?: 'max' | 'balanced' | 'low' | 'static';
  bh_audio_reactive?: boolean;
  bh_kick_intensity?: number;
  bh_bass_tremor?: number;
  lyrics_priority?: string[];
  lyrics_auto_follow?: boolean;
  lyrics_font_scale?: number;
  crossfade_sec?: number;
  normalize_volume?: boolean;
  window_remember_bounds?: boolean;
  window_start_maximized?: boolean;
  close_to_tray?: boolean;
  discord_rpc_enabled?: boolean;
  discord_client_id?: string;
  global_hotkeys_enabled?: boolean;
  app_icon_variant?: 'dark' | 'light';
  auto_update?: boolean;
  last_seen_version?: string;
  hotkeys?: Record<string, string>;
  global_hotkeys?: Record<string, string>;
}

export interface BlacklistRule {
  original_uid: string;
  action: 'pin' | 'whitelist';
  original_track: Track;
  replacement_track?: Track | null;
  note?: string | null;
  created_at: string;
}

export interface BlacklistCandidate {
  track: Track;
  score: number;
}

export interface ListeningStats {
  period: '7d' | '30d' | 'all';
  total_plays: number;
  total_ms: number;
  unique_tracks: number;
  unique_artists: number;
  top_tracks: { track: Track; plays: number }[];
  top_artists: { name: string; plays: number; total_ms: number; artwork_url?: string | null }[];
  by_provider: { provider: string; plays: number }[];
  by_day: { date: string; label: string; count: number }[];
  by_hour: { hour: number; count: number }[];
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

export type WaveSourceId = 'mix' | ProviderId;

export interface QueueSource {
  kind: 'playlist' | 'album' | 'artist' | 'wave' | 'search' | 'liked' | 'history' | 'queue';
  title: string;
  artist?: string;
  id?: string;
  provider?: ProviderId;
}

export interface RecommendationsResponse {
  source: string;
  label: string;
  tracks: Track[];
  batch_id?: string | null;
  warnings?: string[];
}

export interface UpdateInfo {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  release_name?: string | null;
  release_notes?: string | null;
  release_url: string;
  download_url?: string | null;
  asset_name?: string | null;
  asset_size?: number | null;
  sha256?: string | null;
  error?: string | null;
}

export interface UpdateProgressEvent {
  phase: 'downloading' | 'verifying' | 'launching' | 'error';
  percent?: number;
  downloaded?: number;
  total?: number;
  error?: string;
}

declare global {
  interface Window {
    pywebview?: {
      api?: {
        toggle_mini: (enable?: boolean) => Promise<boolean>;
        minimize_window: () => Promise<boolean>;
        toggle_maximize: () => Promise<boolean>;
        is_maximized: () => Promise<boolean>;
        close_window: () => Promise<boolean>;
        show_main_window?: () => Promise<boolean>;
        quit_app?: () => Promise<boolean>;
        set_window_prefs?: (
          closeToTray: boolean,
          rememberBounds: boolean,
          startMaximized: boolean,
        ) => Promise<boolean>;
        set_global_hotkeys?: (
          enabled: boolean,
          bindings: Record<string, string>,
        ) => Promise<string[]>;
        update_media_metadata?: (payload: {
          title: string;
          artist: string;
          album: string;
          artworkUrl?: string | null;
          externalUrl?: string | null;
          provider: string;
          isPlaying: boolean;
          positionMs: number;
          durationMs: number;
          hasTrack: boolean;
          discordEnabled: boolean;
        }) => Promise<boolean>;
        app_ready?: () => Promise<boolean>;
        set_native_theme?: (theme: 'light' | 'dark') => Promise<boolean>;
        set_app_icon?: (variant: 'dark' | 'light') => Promise<boolean>;
        set_language?: (lang: 'ru' | 'en') => Promise<boolean>;
        get_app_version?: () => Promise<string>;
        download_and_install_update?: (
          url: string,
          version: string,
          sha256?: string | null,
        ) => Promise<{ ok: boolean; error?: string }>;
        start_drag: () => Promise<boolean>;
        start_resize: (edge: string) => Promise<boolean>;
        open_external: (url: string) => Promise<boolean>;
        open_auth_window?: (
          provider: ProviderId,
          url?: string,
        ) => Promise<{ ok: boolean; error?: string }>;
        close_auth_window?: () => Promise<boolean>;
        ping_bench?: () => Promise<number>;
        is_mini: () => Promise<boolean>;
      };
    };
  }
}
