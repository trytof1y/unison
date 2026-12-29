from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field

ProviderId = Literal["yandex", "youtube", "soundcloud", "spotify", "vk"]
ImplementedProviderId = Literal["yandex", "youtube", "soundcloud"]


class Track(BaseModel):
    provider: ProviderId
    track_id: str
    title: str
    artists: list[str] = Field(default_factory=list)
    album: Optional[str] = None
    duration_ms: int = 0
    artwork_url: Optional[str] = None
    isrc: Optional[str] = None
    external_url: Optional[str] = None
    explicit: bool = False
    available: bool = True
    has_lyrics: Optional[bool] = None
    has_sync_lyrics: Optional[bool] = None
    extra: dict[str, Any] = Field(default_factory=dict)

    @property
    def artists_display(self) -> str:
        return ", ".join(self.artists) if self.artists else "Unknown Artist"

    @property
    def uid(self) -> str:
        return f"{self.provider}:{self.track_id}"


class StreamInfo(BaseModel):
    url: str
    headers: dict[str, str] = Field(default_factory=dict)
    mime_type: str = "audio/mpeg"
    is_hls: bool = False
    bitrate_kbps: Optional[int] = None
    codec: Optional[str] = None
    duration_ms: Optional[int] = None
    is_preview: bool = False


class PlaylistSummary(BaseModel):
    id: str
    name: str
    description: Optional[str] = None
    cover_url: Optional[str] = None
    track_count: int = 0
    provider: Optional[str] = "local"
    source_playlist_id: Optional[str] = None
    is_virtual: bool = False
    owner: Optional[str] = None
    updated_at: Optional[str] = None


class PlaylistTrack(Track):
    position: int = 0
    added_at: Optional[str] = None


class PlaylistDetail(PlaylistSummary):
    tracks: list[PlaylistTrack] = Field(default_factory=list)


class AccountProfile(BaseModel):
    provider: ProviderId
    connected: bool = False
    user_id: Optional[str] = None
    username: Optional[str] = None
    display_name: Optional[str] = None
    avatar_url: Optional[str] = None
    has_subscription: Optional[bool] = None
    subscription_label: Optional[str] = None
    error: Optional[str] = None


class ProviderInfo(BaseModel):
    id: ProviderId
    name: str
    status: Literal["ready", "needs_auth", "planned"]
    supports_auth: bool = False
    supports_playlists: bool = False
    supports_import: bool = False
    supports_lyrics: bool = False
    description: str = ""
    account: Optional[AccountProfile] = None


class ArtistSummary(BaseModel):
    provider: ProviderId
    artist_id: str
    name: str
    avatar_url: Optional[str] = None
    genres: list[str] = Field(default_factory=list)
    likes_count: Optional[int] = None


class AlbumSummary(BaseModel):
    provider: ProviderId
    album_id: str
    title: str
    year: Optional[int] = None
    cover_url: Optional[str] = None
    track_count: int = 0
    album_type: Optional[str] = None


class ArtistDetail(ArtistSummary):
    description: Optional[str] = None
    popular_tracks: list[Track] = Field(default_factory=list)
    recent_tracks: list[Track] = Field(default_factory=list)
    albums: list[AlbumSummary] = Field(default_factory=list)
    similar_artists: list[ArtistSummary] = Field(default_factory=list)


class ArtistTracksPage(BaseModel):
    tracks: list[Track] = Field(default_factory=list)
    offset: int = 0
    next_offset: int = 0
    has_more: bool = False
    total: Optional[int] = None


class AlbumDetail(AlbumSummary):
    artists: list[str] = Field(default_factory=list)
    tracks: list[Track] = Field(default_factory=list)


class SearchSuggestionsResponse(BaseModel):
    query: str
    suggestions: list[str] = Field(default_factory=list)
    artists: list[ArtistSummary] = Field(default_factory=list)
    best_track: Optional[Track] = None


class SearchProviderResult(BaseModel):
    provider: ProviderId
    tracks: list[Track] = Field(default_factory=list)
    artists: list[ArtistSummary] = Field(default_factory=list)
    error: Optional[str] = None
    elapsed_ms: int = 0
    cached: bool = False
    offset: int = 0
    has_more: bool = False


class SearchResponse(BaseModel):
    query: str
    tracks: list[Track] = Field(default_factory=list)
    artists: list[ArtistSummary] = Field(default_factory=list)
    by_provider: list[SearchProviderResult] = Field(default_factory=list)


class LyricLine(BaseModel):
    time_ms: int
    text: str


class LyricsSourceInfo(BaseModel):
    id: str
    label: str
    synced: Optional[bool] = None
    status: str = "idle"  # "synced" | "plain" | "missing" | "unavailable" | "idle"


class LyricsResult(BaseModel):
    found: bool = False
    synced: bool = False
    source: Optional[str] = None
    source_id: Optional[str] = None
    plain_lyrics: Optional[str] = None
    lines: list[LyricLine] = Field(default_factory=list)
    sources: list[LyricsSourceInfo] = Field(default_factory=list)


class ConnectYandexRequest(BaseModel):
    token: str = Field(..., min_length=10)


class SpotifyOAuthStartRequest(BaseModel):
    client_id: str = Field(..., min_length=10)


class ConnectSpotifyManualRequest(BaseModel):
    token: str = Field(..., min_length=10)
    client_id: Optional[str] = None


class ConnectVkRequest(BaseModel):
    token: str = Field(..., min_length=10)
    user_agent: Optional[str] = None


class ConnectSoundCloudRequest(BaseModel):
    profile_url: Optional[str] = None
    oauth_token: Optional[str] = None


class ConnectYouTubeRequest(BaseModel):
    playlist_urls: list[str] = Field(default_factory=list)
    cookies_txt: Optional[str] = None
    display_name: Optional[str] = None


class CreatePlaylistRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: Optional[str] = None


class RenamePlaylistRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: Optional[str] = None


class AddTrackRequest(BaseModel):
    track: Track


class ReorderTracksRequest(BaseModel):
    ordered_uids: list[str]


class ImportPlaylistRequest(BaseModel):
    url: str = Field(..., min_length=5)
    target_playlist_name: Optional[str] = None
    target_provider: Optional[ProviderId] = None


class MatchedTrackResult(BaseModel):
    source: Track
    matched: Optional[Track] = None
    score: float = 0.0
    status: Literal["matched", "kept_original", "unmatched"]


class ImportPlaylistResponse(BaseModel):
    playlist: PlaylistDetail
    total_source: int
    matched_count: int
    unmatched_count: int
    items: list[MatchedTrackResult] = Field(default_factory=list)


class SettingsPayload(BaseModel):
    eq_enabled: bool = True
    eq_preset: str = "Flat"
    eq_gains: list[float] = Field(default_factory=lambda: [0.0] * 10)
    preamp_db: float = 0.0
    balance: float = 0.0
    volume: float = 0.8
    audio_quality: Literal["high", "medium", "low"] = "high"
    auto_match_fallback: bool = True
    proxy_enabled: bool = False
    proxy_url: str = ""
    proxy_scope: Literal["foreign", "youtube_soundcloud", "soundcloud", "youtube", "all"] = "foreign"
    auto_replace_censored: bool = False
    prefer_explicit: bool = True
    uncensored_sources: list[ProviderId] = Field(
        default_factory=lambda: ["soundcloud", "youtube", "vk", "yandex"]
    )
    # UI / Black hole / Lyrics / Playback / Window / Hotkeys
    ui_scale_mul: float = 1.0
    language: Literal["ru", "en"] = "ru"
    bh_enabled: bool = True
    bh_quality: Literal["max", "balanced", "low", "static"] = "max"
    bh_audio_reactive: bool = True
    bh_kick_intensity: float = 1.0
    bh_bass_tremor: float = 1.0
    lyrics_priority: list[str] = Field(
        default_factory=lambda: ["yandex", "lrclib", "netease", "kugou", "kuwo", "lyricsovh"]
    )
    lyrics_auto_follow: bool = True
    lyrics_font_scale: float = 1.0
    crossfade_sec: int = 0
    normalize_volume: bool = False
    window_remember_bounds: bool = True
    window_start_maximized: bool = False
    close_to_tray: bool = True
    discord_rpc_enabled: bool = True
    discord_client_id: str = ""
    global_hotkeys_enabled: bool = True
    app_icon_variant: Literal["dark", "light"] = "dark"
    auto_update: bool = True
    last_seen_version: str = ""
    hotkeys: dict[str, str] = Field(
        default_factory=lambda: {
            "play_pause": "Space",
            "next": "Ctrl+ArrowRight",
            "prev": "Ctrl+ArrowLeft",
            "like": "Ctrl+Shift+L",
            "lyrics": "Ctrl+L",
            "blacklist": "Ctrl+Shift+B",
            "command_palette": "Ctrl+K",
            "theme": "Ctrl+Shift+T",
            "mini": "Ctrl+Shift+M",
            "volume_up": "Ctrl+ArrowUp",
            "volume_down": "Ctrl+ArrowDown",
            "mute": "Ctrl+M",
        }
    )
    global_hotkeys: dict[str, str] = Field(
        default_factory=lambda: {
            "play_pause": "Ctrl+Alt+Space",
            "next": "Ctrl+Alt+ArrowRight",
            "prev": "Ctrl+Alt+ArrowLeft",
            "like": "Ctrl+Alt+L",
        }
    )


class BlacklistRulePayload(BaseModel):
    original_uid: str
    action: Literal["pin", "whitelist"]
    original_track: Track
    replacement_track: Optional[Track] = None
    note: Optional[str] = None
    created_at: str = ""


class PinBlacklistRequest(BaseModel):
    original_track: Track
    replacement_track: Track
    note: Optional[str] = None


class WhitelistBlacklistRequest(BaseModel):
    track: Track
    note: Optional[str] = None


class CandidatesSearchRequest(BaseModel):
    track: Track
    priority_order: Optional[list[ProviderId]] = None
    limit_per_provider: int = 6


class ProxyTestRequest(BaseModel):
    proxy_url: str = Field(..., min_length=5)


class ReplaceCensoredRequest(BaseModel):
    check_non_explicit: bool = False
    priority_order: Optional[list[ProviderId]] = None


class RevertTrackRequest(BaseModel):
    provider: ProviderId
    track_id: str


class FindUncensoredRequest(BaseModel):
    track: Track
    prefer_explicit: bool = True
    priority_order: Optional[list[ProviderId]] = None
    blacklist_mode: bool = False


class RecommendationsResponse(BaseModel):
    source: str
    label: str
    tracks: list[Track] = Field(default_factory=list)
    batch_id: Optional[str] = None
    warnings: list[str] = Field(default_factory=list)


class WaveFeedbackRequest(BaseModel):
    provider: ProviderId = "yandex"
    track_id: str
    event: Literal["started", "skip", "finished"]
    batch_id: Optional[str] = None
    played_seconds: float = 0.0


class LyricsCheckItem(BaseModel):
    provider: ProviderId
    track_id: str


class LyricsCheckRequest(BaseModel):
    tracks: list[LyricsCheckItem] = Field(default_factory=list)


class LyricsAvailabilityFlag(BaseModel):
    has_lyrics: bool
    has_sync_lyrics: bool = False


class UiStatePayload(BaseModel):
    queue: list[Track] = Field(default_factory=list)
    current_index: int = -1
    queue_source: Optional[dict[str, Any]] = None
    current_time_ms: int = 0
    shuffle: bool = False
    repeat: bool = False
    show_home_lyrics: bool = True
    enabled_providers: list[ProviderId] = Field(
        default_factory=lambda: ["yandex", "youtube", "soundcloud"]
    )
    library_sources: list[str] = Field(
        default_factory=lambda: ["unison", "yandex", "spotify", "vk", "youtube", "soundcloud"]
    )
    library_sub_tab: Literal["playlists", "tracks"] = "playlists"
    sheet_tab: Literal["library", "search"] = "library"
    saved_view: Optional[dict[str, Any]] = None
    wave_selected_source: str = "yandex"
    theme: Literal["light", "dark"] = "light"
