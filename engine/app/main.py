from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import time
from collections import OrderedDict
from pathlib import Path
from typing import Any, Optional

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .censorship import detect_censorship, find_uncensored_track, mark_replacement
from .db import Database
from .i18n import set_language as i18n_set_language
from .lyrics import fetch_lyrics
from .matcher import match_track_on_provider
from .models import (
    AccountProfile,
    AddTrackRequest,
    AlbumDetail,
    ArtistDetail,
    ArtistSummary,
    ArtistTracksPage,
    CandidatesSearchRequest,
    ConnectSoundCloudRequest,
    ConnectSpotifyManualRequest,
    ConnectVkRequest,
    ConnectYandexRequest,
    ConnectYouTubeRequest,
    CreatePlaylistRequest,
    FindUncensoredRequest,
    ImportPlaylistRequest,
    ImportPlaylistResponse,
    LyricsAvailabilityFlag,
    LyricsCheckRequest,
    MatchedTrackResult,
    PinBlacklistRequest,
    PlaylistDetail,
    PlaylistSummary,
    ProviderInfo,
    ProxyTestRequest,
    RecommendationsResponse,
    RenamePlaylistRequest,
    ReorderTracksRequest,
    ReplaceCensoredRequest,
    RevertTrackRequest,
    SearchProviderResult,
    SearchResponse,
    SearchSuggestionsResponse,
    SettingsPayload,
    SpotifyOAuthStartRequest,
    Track,
    UiStatePayload,
    WaveFeedbackRequest,
    WhitelistBlacklistRequest,
)
from .providers.base import MusicProvider, ProviderError
from .providers.spotify import SpotifyProvider
from .providers.vk import VK_OAUTH_URL, VkMusicProvider
from .providers.yandex import YANDEX_OAUTH_URL, YandexMusicProvider
from .providers.ytdlp_provider import SoundCloudProvider, YouTubeProvider
from .proxy_config import proxy_manager, test_proxy_connection, validate_proxy_url

ENGINE_ROOT = Path(__file__).resolve().parent.parent
if getattr(sys, "frozen", False):
    _resource_root = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    PROJECT_ROOT = _resource_root
    _default_data_dir = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "Unison" / "data"
else:
    PROJECT_ROOT = ENGINE_ROOT.parent
    _default_data_dir = ENGINE_ROOT / "data"
DATA_DIR = Path(os.environ.get("UNISON_DATA_DIR", str(_default_data_dir)))
DIST_DIR = PROJECT_ROOT / "dist"
if not DIST_DIR.exists() and getattr(sys, "frozen", False):
    _alt_dist = Path(sys.executable).resolve().parent / "dist"
    if _alt_dist.exists():
        DIST_DIR = _alt_dist

EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
EQ_PRESETS: dict[str, list[float]] = {
    "Flat": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    "Bass Boost": [6, 5, 4, 2, 0, 0, 0, 0, 1, 2],
    "Vocal": [-2, -2, -1, 1, 3.5, 4, 3, 1, -1, -2],
    "Electronic": [5, 4, 1.5, 0, -2, 0, 2, 3.5, 4.5, 5],
    "Rock": [4.5, 3, 1.5, -1, -1.5, 0.5, 2.5, 3.5, 4, 4.5],
    "Acoustic": [3, 2, 1, 0.5, 1.5, 1.5, 2.5, 3, 2.5, 1.5],
    "Late Night": [3, 2.5, 1, 0, -1, -1, 0, 1, 2, 2],
    "Studio Clear": [1.5, 1, 0, -0.5, 0, 1, 1.5, 2.5, 3, 3.5],
}

db = Database(DATA_DIR)
_initial_settings = db.get_settings()
i18n_set_language(_initial_settings.language)
proxy_manager.configure(
    _initial_settings.proxy_enabled, _initial_settings.proxy_url, _initial_settings.proxy_scope
)
yandex_provider = YandexMusicProvider(token=db.get_account_token("yandex"))


def _save_spotify_creds(creds_json: str, profile: Optional[AccountProfile]) -> None:
    if profile is not None:
        db.save_account("spotify", creds_json, profile)


spotify_provider = SpotifyProvider(
    credentials_json=db.get_account_token("spotify"), on_credentials_update=_save_spotify_creds
)
vk_provider = VkMusicProvider(credentials_json=db.get_account_token("vk"))
youtube_provider = YouTubeProvider(credentials_json=db.get_account_token("youtube"))
soundcloud_provider = SoundCloudProvider(credentials_json=db.get_account_token("soundcloud"))

PROVIDERS: dict[str, MusicProvider] = {
    "yandex": yandex_provider,
    "spotify": spotify_provider,
    "vk": vk_provider,
    "youtube": youtube_provider,
    "soundcloud": soundcloud_provider,
}

app = FastAPI(title="Unison Engine", version="0.2.2")


def _is_en() -> bool:
    try:
        return getattr(db.get_settings(), "language", "ru") == "en"
    except Exception:
        return False


def _t(ru: str, en: str) -> str:
    return en if _is_en() else ru

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:41731",
        "http://127.0.0.1:41731",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "Content-Range",
        "Accept-Ranges",
        "Content-Length",
        "X-Unison-Preview",
        "X-Unison-Bitrate",
        "X-Unison-Matched-From",
        "X-Unison-Matched-Via",
    ],
)


@app.exception_handler(ProviderError)
async def _provider_error_handler(_: Request, exc: ProviderError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "engine": "unison-python",
        "ffmpeg": bool(shutil.which("ffmpeg")),
        "data_dir": str(DATA_DIR),
        "yandex_connected": yandex_provider.is_connected(),
    }


@app.get("/api/providers", response_model=list[ProviderInfo])
async def list_providers() -> list[ProviderInfo]:
    ya_profile, sp_profile, vk_profile, yt_profile, sc_profile = await asyncio.gather(
        yandex_provider.get_account_profile(),
        spotify_provider.get_account_profile(),
        vk_provider.get_account_profile(),
        youtube_provider.get_account_profile(),
        soundcloud_provider.get_account_profile(),
    )
    return [
        ProviderInfo(
            id="yandex",
            name=_t("Яндекс Музыка", "Yandex Music"),
            status="ready" if (ya_profile and ya_profile.connected) else "needs_auth",
            supports_auth=True,
            supports_playlists=True,
            supports_import=True,
            supports_lyrics=True,
            description=_t(
                "Аккаунт, «Мне нравится», плейлисты, прямой поток (до 320 kbps) и тексты LRC.",
                "Account, Liked Tracks, playlists, direct stream (up to 320 kbps) & LRC lyrics.",
            ),
            account=ya_profile,
        ),
        ProviderInfo(
            id="spotify",
            name="Spotify",
            status="ready" if (sp_profile and sp_profile.connected) else "needs_auth",
            supports_auth=True,
            supports_playlists=True,
            supports_import=True,
            supports_lyrics=False,
            description=_t(
                "OAuth PKCE / токен: Liked Songs, плейлисты и ISRC-метаданные. Воспроизведение идёт через авто-матчинг в Яндекс/YouTube (работает наш EQ).",
                "OAuth PKCE / token: Liked Songs, playlists & ISRC metadata. Playback matches automatically via Yandex/YouTube (with our EQ).",
            ),
            account=sp_profile,
        ),
        ProviderInfo(
            id="vk",
            name=_t("VK Музыка", "VK Music"),
            status="ready" if (vk_profile and vk_profile.connected) else "needs_auth",
            supports_auth=True,
            supports_playlists=True,
            supports_import=False,
            supports_lyrics=False,
            description=_t(
                "Изолированный плагин: токен VK (scope audio), «Моя музыка», плейлисты и HLS/MP3 потоки.",
                "Isolated plugin: VK token (audio scope), My Music, playlists & HLS/MP3 streams.",
            ),
            account=vk_profile,
        ),
        ProviderInfo(
            id="youtube",
            name="YouTube / YT Music",
            status="ready",
            supports_auth=True,
            supports_playlists=True,
            supports_import=True,
            supports_lyrics=False,
            description=_t(
                "Открытый поиск без ключа. Можно прикрепить свои плейлисты и cookies.txt для приватных списков.",
                "Open search without an API key. Attach your playlists and cookies.txt for private lists.",
            ),
            account=yt_profile,
        ),
        ProviderInfo(
            id="soundcloud",
            name="SoundCloud",
            status="ready",
            supports_auth=True,
            supports_playlists=True,
            supports_import=True,
            supports_lyrics=False,
            description=_t(
                "Открытый поиск без ключа. Можно подключить профиль (ник/ссылку) и/или OAuth-токен для лайков и сетов.",
                "Open search without an API key. Connect a profile URL/handle and/or OAuth token for likes and sets.",
            ),
            account=sc_profile,
        ),
    ]


@app.get("/api/accounts", response_model=list[AccountProfile])
async def list_accounts() -> list[AccountProfile]:
    profiles = await asyncio.gather(*[p.get_account_profile() for p in PROVIDERS.values()])
    return [p for p in profiles if p is not None]


# ---- Account Connection: Yandex ----
@app.get("/api/accounts/yandex/oauth-info")
async def yandex_oauth_info() -> dict[str, Any]:
    return {
        "oauth_url": YANDEX_OAUTH_URL,
        "instructions": [
            _t("Нажмите «Открыть вход в Яндекс» (войдите в свой аккаунт в браузере).", "Click \"Open Yandex Sign-In\" and sign in to your account in the browser."),
            _t("Подтвердите доступ — браузер перенаправит вас на music.yandex.ru с #access_token=... в адресной строке.", "Approve access — the browser redirects to music.yandex.ru with #access_token=... in the address bar."),
            _t("Скопируйте всю ссылку из адресной строки (или только токен после access_token=) и вставьте ниже.", "Copy the full URL from the address bar (or just the token after access_token=) and paste it below."),
            _t("Токен шифруется локально (Windows DPAPI) и никогда не покидает ваш компьютер.", "The token is encrypted locally (Windows DPAPI) and never leaves your PC."),
        ],
    }


@app.get("/api/accounts/yandex", response_model=AccountProfile)
async def get_yandex_account() -> AccountProfile:
    prof = await yandex_provider.get_account_profile()
    return prof or AccountProfile(provider="yandex", connected=False)


@app.post("/api/accounts/yandex", response_model=AccountProfile)
async def connect_yandex_account(payload: ConnectYandexRequest) -> AccountProfile:
    clean_token, profile = await yandex_provider.verify_and_connect(payload.token)
    db.save_account("yandex", clean_token, profile)
    return profile


@app.delete("/api/accounts/yandex")
async def disconnect_yandex_account() -> dict[str, Any]:
    yandex_provider.set_token(None)
    db.delete_account("yandex")
    return {"connected": False}


# ---- Account Connection: Spotify (PKCE + manual token) ----
@app.post("/api/accounts/spotify/oauth-start")
async def spotify_oauth_start(request: Request, payload: SpotifyOAuthStartRequest) -> dict[str, str]:
    base = str(request.base_url).rstrip("/")
    redirect_uri = f"{base}/api/accounts/spotify/callback"
    return spotify_provider.start_pkce_flow(payload.client_id, redirect_uri)


@app.get("/api/accounts/spotify/callback", response_class=HTMLResponse)
async def spotify_oauth_callback(code: Optional[str] = None, state: Optional[str] = None, error: Optional[str] = None):
    if error:
        return HTMLResponse(
            f"<html><body style='background:#0d0d10;color:#fca5a5;font-family:sans-serif;padding:40px'>"
            f"<h2>{_t('Вход в Spotify отменён', 'Spotify sign-in cancelled')}</h2><p>{error}</p></body></html>",
            status_code=400,
        )
    if not code or not state:
        return HTMLResponse(
            "<html><body style='background:#0d0d10;color:#fca5a5;font-family:sans-serif;padding:40px'>"
            f"<h2>{_t('Отсутствует code/state', 'Missing code/state')}</h2></body></html>",
            status_code=400,
        )
    try:
        creds_json, profile = await spotify_provider.complete_pkce_callback(code, state)
        db.save_account("spotify", creds_json, profile)
        return HTMLResponse(
            f"<html><body style='background:#0d0d10;color:#f4f4f5;font-family:sans-serif;padding:40px;text-align:center'>"
            f"<h2 style='color:#4ade80'>{_t('Spotify подключён!', 'Spotify connected!')}</h2>"
            f"<p>{_t('Аккаунт', 'Account')}: <b>{profile.display_name}</b></p>"
            f"<p style='color:#a1a1aa'>{_t('Можете закрыть эту вкладку и вернуться в Unison — нажмите «Обновить».', 'You can close this tab and return to Unison — click Refresh.')}</p>"
            f"</body></html>"
        )
    except ProviderError as exc:
        return HTMLResponse(
            f"<html><body style='background:#0d0d10;color:#fca5a5;font-family:sans-serif;padding:40px'>"
            f"<h2>{_t('Ошибка подключения Spotify', 'Spotify connection error')}</h2><p>{exc.message}</p></body></html>",
            status_code=exc.status_code,
        )


@app.post("/api/accounts/spotify", response_model=AccountProfile)
async def connect_spotify_manual(payload: ConnectSpotifyManualRequest) -> AccountProfile:
    creds_json, profile = await spotify_provider.connect_manual_token(payload.token, payload.client_id)
    db.save_account("spotify", creds_json, profile)
    return profile


@app.delete("/api/accounts/spotify")
async def disconnect_spotify_account() -> dict[str, Any]:
    spotify_provider.clear()
    db.delete_account("spotify")
    return {"connected": False}


# ---- Account Connection: VK Music ----
@app.get("/api/accounts/vk/oauth-info")
async def vk_oauth_info() -> dict[str, Any]:
    return {
        "oauth_url": VK_OAUTH_URL,
        "instructions": [
            _t("Нажмите «Открыть вход в VK» (или используйте свой токен с доступом audio).", "Click \"Open VK Sign-In\" (or use your own token with audio access)."),
            _t("После редиректа скопируйте всю ссылку из адресной строки (https://oauth.vk.com/blank.html#access_token=...).", "After redirect, copy the full URL from the address bar (https://oauth.vk.com/blank.html#access_token=...)."),
            _t("Вставьте ссылку или токен ниже — при необходимости можно указать свой User-Agent.", "Paste the URL or token below — you can optionally provide a custom User-Agent."),
            _t("Примечание: VK может ограничивать доступ к аудио для отдельных токенов — плагин изолирован и не влияет на остальные сервисы.", "Note: VK may restrict audio access for some tokens — this integration is isolated and does not affect other services."),
        ],
    }


@app.post("/api/accounts/vk", response_model=AccountProfile)
async def connect_vk_account(payload: ConnectVkRequest) -> AccountProfile:
    creds_json, profile = await vk_provider.verify_and_connect(payload.token, payload.user_agent)
    db.save_account("vk", creds_json, profile)
    return profile


@app.delete("/api/accounts/vk")
async def disconnect_vk_account() -> dict[str, Any]:
    vk_provider.clear()
    db.delete_account("vk")
    return {"connected": False}


# ---- Account Connection: SoundCloud ----
@app.post("/api/accounts/soundcloud", response_model=AccountProfile)
async def connect_soundcloud_account(payload: ConnectSoundCloudRequest) -> AccountProfile:
    creds_json, profile = soundcloud_provider.connect(payload.profile_url, payload.oauth_token)
    db.save_account("soundcloud", creds_json, profile)
    return profile


@app.delete("/api/accounts/soundcloud")
async def disconnect_soundcloud_account() -> dict[str, Any]:
    soundcloud_provider.clear()
    db.delete_account("soundcloud")
    return {"connected": False}


# ---- Account Connection: YouTube / YT Music ----
@app.post("/api/accounts/youtube", response_model=AccountProfile)
async def connect_youtube_account(payload: ConnectYouTubeRequest) -> AccountProfile:
    creds_json, profile = youtube_provider.connect(
        payload.playlist_urls, payload.cookies_txt, payload.display_name
    )
    db.save_account("youtube", creds_json, profile)
    return profile


@app.delete("/api/accounts/youtube")
async def disconnect_youtube_account() -> dict[str, Any]:
    youtube_provider.clear()
    db.delete_account("youtube")
    return {"connected": False}


# ---- Account Playlists & Sync ----
@app.get("/api/account/{provider_id}/playlists", response_model=list[PlaylistSummary])
async def get_account_playlists(provider_id: str) -> list[PlaylistSummary]:
    prov = PROVIDERS.get(provider_id)
    if not prov or not prov.supports_playlists:
        raise HTTPException(status_code=400, detail=_t("Провайдер не поддерживает плейлисты аккаунта.", "Provider does not support account playlists."))
    return await prov.get_user_playlists()


@app.get("/api/account/{provider_id}/playlists/{playlist_id}", response_model=PlaylistDetail)
async def get_account_playlist_detail(provider_id: str, playlist_id: str) -> PlaylistDetail:
    prov = PROVIDERS.get(provider_id)
    if not prov or not prov.supports_playlists:
        raise HTTPException(status_code=400, detail=_t("Провайдер не поддерживает плейлисты аккаунта.", "Provider does not support account playlists."))
    return await prov.get_playlist_detail(playlist_id)


@app.post("/api/account/{provider_id}/sync/{playlist_id}", response_model=PlaylistDetail)
async def sync_account_playlist_to_library(provider_id: str, playlist_id: str) -> PlaylistDetail:
    prov = PROVIDERS.get(provider_id)
    if not prov or not prov.supports_playlists:
        raise HTTPException(status_code=400, detail=_t("Провайдер не поддерживает синхронизацию.", "Provider does not support sync."))
    remote = await prov.get_playlist_detail(playlist_id)
    local = db.create_playlist(
        name=remote.name,
        description=remote.description or _t(f"Синхронизировано из {prov.name}", f"Synced from {prov.name}"),
        cover_url=remote.cover_url,
        source_provider=provider_id,
        source_playlist_id=playlist_id,
    )
    tracks_to_save = [Track(**t.model_dump()) for t in remote.tracks]
    app_settings = db.get_settings()
    if app_settings.auto_replace_censored:
        tracks_to_save, _ = await _run_uncensored_pass(
            tracks_to_save,
            priority_order=list(app_settings.uncensored_sources),
            prefer_explicit=app_settings.prefer_explicit,
            check_non_explicit=False,
        )
    updated = db.replace_playlist_tracks(local.id, tracks_to_save)
    assert updated is not None
    return updated


@app.post("/api/account/{provider_id}/playlists", response_model=PlaylistSummary)
async def create_account_playlist_api(provider_id: str, payload: CreatePlaylistRequest) -> PlaylistSummary:
    prov = PROVIDERS.get(provider_id)
    if not prov:
        raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))
    return await prov.create_playlist(payload.name)


@app.patch("/api/account/{provider_id}/playlists/{playlist_id}", response_model=PlaylistDetail)
async def rename_account_playlist_api(
    provider_id: str, playlist_id: str, payload: RenamePlaylistRequest
) -> PlaylistDetail:
    prov = PROVIDERS.get(provider_id)
    if not prov:
        raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))
    return await prov.rename_playlist(playlist_id, payload.name)


@app.delete("/api/account/{provider_id}/playlists/{playlist_id}")
async def delete_account_playlist_api(provider_id: str, playlist_id: str) -> dict[str, bool]:
    prov = PROVIDERS.get(provider_id)
    if not prov:
        raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))
    ok = await prov.delete_playlist(playlist_id)
    return {"deleted": ok}


@app.post("/api/account/{provider_id}/playlists/{playlist_id}/tracks", response_model=PlaylistDetail)
async def add_track_to_account_playlist_api(
    provider_id: str, playlist_id: str, payload: AddTrackRequest
) -> PlaylistDetail:
    prov = PROVIDERS.get(provider_id)
    if not prov:
        raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))
    target_track = payload.track
    if target_track.provider != provider_id:
        match_res = await match_track_on_provider(target_track, prov)
        if not match_res.matched:
            raise HTTPException(
                status_code=404,
                detail=_t(
                    f"Трек «{target_track.title}» не найден в каталоге {prov.name}.",
                    f"Track \"{target_track.title}\" was not found on {prov.name}.",
                ),
            )
        target_track = match_res.matched
    return await prov.add_track_to_playlist(playlist_id, target_track)


@app.delete("/api/account/{provider_id}/playlists/{playlist_id}/tracks/{track_id}", response_model=PlaylistDetail)
async def remove_track_from_account_playlist_api(
    provider_id: str,
    playlist_id: str,
    track_id: str,
    position: Optional[int] = Query(None, ge=0),
) -> PlaylistDetail:
    prov = PROVIDERS.get(provider_id)
    if not prov:
        raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))
    return await prov.remove_track_from_playlist(playlist_id, track_id, position=position)


# ---- Fast TTL Caches for Search / Suggest / Artists ----
class _TTLCache:
    def __init__(self, max_items: int = 256, ttl_s: float = 180.0) -> None:
        self._max = max_items
        self._ttl = ttl_s
        self._data: OrderedDict[str, tuple[float, Any]] = OrderedDict()

    def get(self, key: str) -> Any:
        entry = self._data.get(key)
        if not entry:
            return None
        ts, val = entry
        if time.time() - ts > self._ttl:
            self._data.pop(key, None)
            return None
        self._data.move_to_end(key)
        return val

    def set(self, key: str, val: Any) -> None:
        self._data[key] = (time.time(), val)
        self._data.move_to_end(key)
        while len(self._data) > self._max:
            self._data.popitem(last=False)


_SEARCH_CACHE = _TTLCache(max_items=240, ttl_s=180.0)
_SUGGEST_CACHE = _TTLCache(max_items=240, ttl_s=120.0)
_ARTIST_CACHE = _TTLCache(max_items=120, ttl_s=300.0)

PROVIDER_TIMEOUTS: dict[str, float] = {
    "yandex": 5.5,
    "spotify": 5.5,
    "vk": 5.5,
    "youtube": 14.0,
    "soundcloud": 25.0,
}


async def _search_provider_cached(pid: str, q: str, limit: int, offset: int = 0) -> SearchProviderResult:
    prov = PROVIDERS[pid]
    # Fast skip for auth-required providers that are not connected
    if pid in ("spotify", "vk") and hasattr(prov, "is_connected") and not prov.is_connected():
        return SearchProviderResult(
            provider=pid, tracks=[], artists=[], error=None, elapsed_ms=0, offset=offset, has_more=False
        )

    norm_q = q.strip().lower()
    cache_key = f"{pid}:{limit}:{offset}:{norm_q}"
    cached = _SEARCH_CACHE.get(cache_key)
    if cached is not None:
        return cached.model_copy(update={"elapsed_ms": 1, "cached": True})

    t0 = time.perf_counter()
    base_timeout = PROVIDER_TIMEOUTS.get(pid, 8.0)
    timeout_s = base_timeout + (4.0 if offset > 0 and pid in ("youtube", "soundcloud") else 0.0)
    try:
        items, artists = await asyncio.wait_for(
            prov.search_full(q, limit=limit, offset=offset), timeout=timeout_s
        )
        elapsed = int((time.perf_counter() - t0) * 1000)
        max_cap = 100 if pid in ("youtube", "soundcloud") else 200
        has_more = len(items) >= limit and (offset + len(items)) < max_cap
        res = SearchProviderResult(
            provider=pid,
            tracks=items,
            artists=artists,
            elapsed_ms=elapsed,
            offset=offset,
            has_more=has_more,
        )
        if items or artists:
            _SEARCH_CACHE.set(cache_key, res)
        return res
    except asyncio.TimeoutError:
        elapsed = int((time.perf_counter() - t0) * 1000)
        return SearchProviderResult(
            provider=pid,
            tracks=[],
            artists=[],
            error=_t(f"Таймаут ({timeout_s:.0f}с)", f"Timeout ({timeout_s:.0f}s)"),
            elapsed_ms=elapsed,
            offset=offset,
            has_more=False,
        )
    except ProviderError as exc:
        elapsed = int((time.perf_counter() - t0) * 1000)
        return SearchProviderResult(
            provider=pid, tracks=[], artists=[], error=exc.message, elapsed_ms=elapsed, offset=offset, has_more=False
        )
    except Exception as exc:
        elapsed = int((time.perf_counter() - t0) * 1000)
        return SearchProviderResult(
            provider=pid, tracks=[], artists=[], error=str(exc), elapsed_ms=elapsed, offset=offset, has_more=False
        )


# ---- Search Suggestions (Autocomplete) ----
@app.get("/api/search/suggest", response_model=SearchSuggestionsResponse)
async def search_suggest(q: str = Query(..., min_length=1)) -> SearchSuggestionsResponse:
    part = q.strip()
    if not part:
        return SearchSuggestionsResponse(query="")

    cache_key = part.lower()
    cached = _SUGGEST_CACHE.get(cache_key)
    if cached is not None:
        return cached

    # Fast local suggestions from recent history
    local_hits: list[str] = []
    q_low = part.lower()
    for t in db.list_history(limit=40):
        candidate = f"{t.artists[0]} - {t.title}" if t.artists else t.title
        if q_low in candidate.lower() and candidate not in local_hits:
            local_hits.append(candidate)
        if len(local_hits) >= 3:
            break

    ya_res = await yandex_provider.suggest(part)
    suggestions: list[str] = []
    for s in [*ya_res["suggestions"], *local_hits]:
        if s and s.lower() not in {x.lower() for x in suggestions}:
            suggestions.append(s)

    resp = SearchSuggestionsResponse(
        query=part,
        suggestions=suggestions[:8],
        artists=ya_res["artists"],
        best_track=ya_res["best_track"],
    )
    _SUGGEST_CACHE.set(cache_key, resp)
    return resp


# ---- Progressive SSE Unified Search ----
@app.get("/api/search/stream")
async def unified_search_stream(
    q: str = Query(..., min_length=1),
    providers: str = Query("yandex,youtube,soundcloud"),
    limit: int = Query(20, ge=1, le=50),
    offset: int = Query(0, ge=0, le=200),
):
    requested = [p.strip() for p in providers.split(",") if p.strip() in PROVIDERS]
    if not requested:
        requested = ["yandex", "youtube", "soundcloud"]

    async def _gen():
        tasks = [asyncio.create_task(_search_provider_cached(pid, q, limit, offset)) for pid in requested]
        try:
            for fut in asyncio.as_completed(tasks):
                res: SearchProviderResult = await fut
                payload = json.dumps({"type": "provider", "result": res.model_dump()}, ensure_ascii=False)
                yield f"data: {payload}\n\n"
            yield 'data: {"type":"done"}\n\n'
        finally:
            for t in tasks:
                if not t.done():
                    t.cancel()

    return StreamingResponse(
        _gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---- Unified Search (JSON + Cache) ----
@app.get("/api/search", response_model=SearchResponse)
async def unified_search(
    q: str = Query(..., min_length=1),
    providers: str = Query("yandex,youtube,soundcloud"),
    limit: int = Query(20, ge=1, le=50),
    offset: int = Query(0, ge=0, le=200),
) -> SearchResponse:
    requested = [p.strip() for p in providers.split(",") if p.strip() in PROVIDERS]
    if not requested:
        requested = ["yandex", "youtube", "soundcloud"]

    results = await asyncio.gather(*[_search_provider_cached(pid, q, limit, offset) for pid in requested])

    merged: list[Track] = []
    artists: list[ArtistSummary] = []
    seen_artists: set[str] = set()
    for r in results:
        for a in r.artists:
            key = f"{a.provider}:{a.artist_id}"
            if key not in seen_artists:
                seen_artists.add(key)
                artists.append(a)

    max_len = max((len(r.tracks) for r in results), default=0)
    for i in range(max_len):
        for r in results:
            if i < len(r.tracks):
                merged.append(r.tracks[i])

    return SearchResponse(query=q, tracks=merged, artists=artists, by_provider=list(results))


# ---- Artist Cards & Albums ----
@app.get("/api/artist/{provider_id}/{artist_id}", response_model=ArtistDetail)
async def get_artist_detail_api(provider_id: str, artist_id: str) -> ArtistDetail:
    cache_key = f"{provider_id}:{artist_id}"
    cached = _ARTIST_CACHE.get(cache_key)
    if cached is not None:
        return cached
    prov = PROVIDERS.get(provider_id)
    if not prov:
        raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))
    detail = await prov.get_artist_detail(artist_id)
    _ARTIST_CACHE.set(cache_key, detail)
    return detail


@app.get("/api/artist-by-name", response_model=ArtistDetail)
async def get_artist_by_name(
    name: str = Query(..., min_length=1),
    provider: Optional[str] = Query(None),
) -> ArtistDetail:
    target = (provider or "").strip().lower()
    if target and target not in PROVIDERS:
        raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))

    def _build_tracks_artist(pid: str, tracks: list[Track]) -> ArtistDetail:
        low = name.strip().lower()
        exact = [t for t in tracks if any(low in a.lower() for a in t.artists) or low in t.title.lower()]
        chosen = exact if len(exact) >= 3 else tracks
        avatar = next((t.artwork_url for t in chosen if t.artwork_url), None)
        return ArtistDetail(
            provider=pid,
            artist_id=f"search:{low}",
            name=name.strip(),
            avatar_url=avatar,
            genres=[],
            popular_tracks=chosen[:25],
            albums=[],
            similar_artists=[],
        )

    if target:
        cache_key = f"byname:{target}:{name.strip().lower()}"
        cached = _ARTIST_CACHE.get(cache_key)
        if cached is not None:
            return cached

        if target == "yandex":
            _, ya_artists = await yandex_provider.search_full(name, limit=1)
            if ya_artists:
                detail = await get_artist_detail_api("yandex", ya_artists[0].artist_id)
                _ARTIST_CACHE.set(cache_key, detail)
                return detail
            raise HTTPException(status_code=404, detail=_t(f"Артист «{name}» не найден в Яндекс Музыке.", f"Artist \"{name}\" was not found on Yandex Music."))

        if target == "spotify":
            if not spotify_provider.is_connected():
                raise HTTPException(status_code=401, detail=_t("Подключите аккаунт Spotify во вкладке «Аккаунты».", "Connect your Spotify account in Accounts."))
            _, sp_artists = await spotify_provider.search_full(name, limit=1)
            if sp_artists:
                detail = await get_artist_detail_api("spotify", sp_artists[0].artist_id)
                _ARTIST_CACHE.set(cache_key, detail)
                return detail
            raise HTTPException(status_code=404, detail=_t(f"Артист «{name}» не найден в Spotify.", f"Artist \"{name}\" was not found on Spotify."))

        if target == "vk":
            if not vk_provider.is_connected():
                raise HTTPException(status_code=401, detail=_t("Подключите аккаунт VK Музыки во вкладке «Аккаунты».", "Connect your VK Music account in Accounts."))
            tracks, _ = await vk_provider.search_full(name, limit=25)
            if not tracks:
                raise HTTPException(status_code=404, detail=_t(f"Треки «{name}» не найдены в VK Музыке.", f"No tracks found for \"{name}\" on VK Music."))
            detail = _build_tracks_artist("vk", tracks)
            _ARTIST_CACHE.set(cache_key, detail)
            return detail

        # youtube / soundcloud via yt-dlp track search
        prov = PROVIDERS[target]
        tracks, _ = await asyncio.wait_for(prov.search_full(name, limit=20), timeout=12.0)
        if not tracks:
            raise HTTPException(status_code=404, detail=_t(f"Треки «{name}» не найдены на {prov.name}.", f"No tracks found for \"{name}\" on {prov.name}."))
        detail = _build_tracks_artist(target, tracks)
        _ARTIST_CACHE.set(cache_key, detail)
        return detail

    # Default: prefer Yandex Music catalog (works anonymously), fallback to Spotify if connected
    _, ya_artists = await yandex_provider.search_full(name, limit=1)
    if ya_artists:
        return await get_artist_detail_api("yandex", ya_artists[0].artist_id)
    if spotify_provider.is_connected():
        _, sp_artists = await spotify_provider.search_full(name, limit=1)
        if sp_artists:
            return await get_artist_detail_api("spotify", sp_artists[0].artist_id)
    raise HTTPException(status_code=404, detail=_t(f"Карточка артиста «{name}» не найдена.", f"Artist profile \"{name}\" was not found."))


@app.get("/api/artist/{provider_id}/{artist_id}/tracks", response_model=ArtistTracksPage)
async def get_artist_tracks_api(
    provider_id: str,
    artist_id: str,
    kind: str = Query("popular"),
    offset: int = Query(0, ge=0, le=2000),
    limit: int = Query(30, ge=5, le=50),
    name: Optional[str] = Query(None),
) -> ArtistTracksPage:
    prov = PROVIDERS.get(provider_id)
    if not prov:
        raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))
    norm_kind = "recent" if kind == "recent" else "popular"

    if provider_id in ("vk", "youtube", "soundcloud") or artist_id.startswith("search:"):
        search_name = (name or artist_id.removeprefix("search:")).strip()
        if not search_name:
            return ArtistTracksPage(tracks=[], offset=offset, next_offset=offset, has_more=False, total=0)
        page_limit = min(limit, 25)
        items, _ = await asyncio.wait_for(
            prov.search_full(search_name, limit=page_limit, offset=offset),
            timeout=12.0,
        )
        max_cap = 100 if provider_id in ("youtube", "soundcloud") else 200
        return ArtistTracksPage(
            tracks=items,
            offset=offset,
            next_offset=offset + page_limit,
            has_more=len(items) >= page_limit and (offset + page_limit) < max_cap,
            total=None,
        )

    data = await prov.get_artist_tracks(artist_id, kind=norm_kind, offset=offset, limit=limit)
    return ArtistTracksPage(**data)


@app.get("/api/album/{provider_id}/{album_id}", response_model=AlbumDetail)
async def get_album_detail_api(provider_id: str, album_id: str) -> AlbumDetail:
    prov = PROVIDERS.get(provider_id)
    if not prov:
        raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))
    return await prov.get_album_detail(album_id)


# ---- Unified Local Playlists ----
@app.get("/api/playlists", response_model=list[PlaylistSummary])
async def list_playlists() -> list[PlaylistSummary]:
    return db.list_playlists()


@app.post("/api/playlists", response_model=PlaylistDetail)
async def create_playlist(payload: CreatePlaylistRequest) -> PlaylistDetail:
    return db.create_playlist(name=payload.name.strip(), description=payload.description)


@app.get("/api/playlists/{playlist_id}", response_model=PlaylistDetail)
async def get_playlist(playlist_id: str) -> PlaylistDetail:
    detail = db.get_playlist(playlist_id)
    if not detail:
        raise HTTPException(status_code=404, detail=_t("Плейлист не найден.", "Playlist not found."))
    return detail


@app.patch("/api/playlists/{playlist_id}", response_model=PlaylistDetail)
async def rename_playlist(playlist_id: str, payload: RenamePlaylistRequest) -> PlaylistDetail:
    updated = db.update_playlist(playlist_id, payload.name.strip(), payload.description)
    if not updated:
        raise HTTPException(status_code=404, detail=_t("Плейлист не найден.", "Playlist not found."))
    return updated


@app.delete("/api/playlists/{playlist_id}")
async def delete_playlist(playlist_id: str) -> dict[str, bool]:
    ok = db.delete_playlist(playlist_id)
    if not ok:
        raise HTTPException(status_code=404, detail=_t("Плейлист не найден.", "Playlist not found."))
    return {"deleted": True}


@app.post("/api/playlists/{playlist_id}/tracks", response_model=PlaylistDetail)
async def add_playlist_track(playlist_id: str, payload: AddTrackRequest) -> PlaylistDetail:
    updated = db.add_track_to_playlist(playlist_id, payload.track)
    if not updated:
        raise HTTPException(status_code=404, detail=_t("Плейлист не найден.", "Playlist not found."))
    return updated


@app.delete("/api/playlists/{playlist_id}/tracks/{provider}/{track_id}", response_model=PlaylistDetail)
async def remove_playlist_track(playlist_id: str, provider: str, track_id: str) -> PlaylistDetail:
    updated = db.remove_track_from_playlist(playlist_id, provider, track_id)
    if not updated:
        raise HTTPException(status_code=404, detail=_t("Плейлист не найден.", "Playlist not found."))
    return updated


@app.put("/api/playlists/{playlist_id}/reorder", response_model=PlaylistDetail)
async def reorder_playlist(playlist_id: str, payload: ReorderTracksRequest) -> PlaylistDetail:
    updated = db.reorder_playlist_tracks(playlist_id, payload.ordered_uids)
    if not updated:
        raise HTTPException(status_code=404, detail=_t("Плейлист не найден.", "Playlist not found."))
    return updated


# ---- Import & Cross-Platform Matching ----
@app.post("/api/import", response_model=ImportPlaylistResponse)
async def import_playlist(payload: ImportPlaylistRequest) -> ImportPlaylistResponse:
    url = payload.url.strip()
    source_prov: Optional[MusicProvider] = None
    for p in PROVIDERS.values():
        if p.supports_import and p.matches_playlist_url(url):
            source_prov = p
            break
    if not source_prov:
        raise HTTPException(
            status_code=400,
            detail=_t(
                "Не удалось распознать ссылку. Поддерживаются плейлисты Яндекс Музыки, YouTube и SoundCloud (/sets/).",
                "Could not recognize link. Supported playlists: Yandex Music, YouTube, and SoundCloud (/sets/).",
            ),
        )

    remote = await source_prov.import_playlist_from_url(url)
    target_prov: Optional[MusicProvider] = (
        PROVIDERS.get(payload.target_provider) if payload.target_provider else None
    )

    items: list[MatchedTrackResult] = []
    tracks_to_save: list[Track] = []
    matched_count = 0
    unmatched_count = 0

    if target_prov and target_prov.id != source_prov.id:
        sem = asyncio.Semaphore(4)

        async def _match(t: Track) -> MatchedTrackResult:
            async with sem:
                return await match_track_on_provider(t, target_prov)

        items = await asyncio.gather(*[_match(Track(**pt.model_dump())) for pt in remote.tracks[:60]])
        for item in items:
            if item.matched:
                tracks_to_save.append(item.matched)
                matched_count += 1
            else:
                # Keep original so user never loses a track in a unified playlist
                tracks_to_save.append(item.source)
                unmatched_count += 1
    else:
        for pt in remote.tracks:
            src_track = Track(**pt.model_dump())
            items.append(
                MatchedTrackResult(source=src_track, matched=src_track, score=100.0, status="kept_original")
            )
            tracks_to_save.append(src_track)
            matched_count += 1

    name = (payload.target_playlist_name or "").strip() or remote.name
    desc = _t(f"Импорт из {source_prov.name}", f"Imported from {source_prov.name}")
    if target_prov and target_prov.id != source_prov.id:
        desc += _t(
            f" → матчинг в {target_prov.name} ({matched_count}/{len(items)})",
            f" → matched to {target_prov.name} ({matched_count}/{len(items)})",
        )

    created = db.create_playlist(
        name=name,
        description=desc,
        cover_url=remote.cover_url,
        source_provider="local",
    )
    app_settings = db.get_settings()
    if app_settings.auto_replace_censored:
        tracks_to_save, _ = await _run_uncensored_pass(
            tracks_to_save,
            priority_order=list(app_settings.uncensored_sources),
            prefer_explicit=app_settings.prefer_explicit,
            check_non_explicit=False,
        )
    saved = db.replace_playlist_tracks(created.id, tracks_to_save)
    assert saved is not None
    return ImportPlaylistResponse(
        playlist=saved,
        total_source=len(items),
        matched_count=matched_count,
        unmatched_count=unmatched_count,
        items=items,
    )


# ---- Liked & History ----
@app.get("/api/liked", response_model=list[Track])
async def get_liked() -> list[Track]:
    return db.list_liked_tracks()


@app.post("/api/liked/toggle")
async def toggle_liked(track: Track) -> dict[str, bool]:
    liked = db.toggle_liked(track)
    return {"liked": liked}


@app.get("/api/history", response_model=list[Track])
async def get_history() -> list[Track]:
    return db.list_history(limit=50)


@app.post("/api/history")
async def add_history(track: Track) -> dict[str, bool]:
    db.add_history(track)
    return {"ok": True}


# ---- Lyrics ----
@app.get("/api/lyrics")
async def get_lyrics(
    provider: str = Query(...),
    track_id: str = Query(...),
    title: str = Query(...),
    artist: str = Query(""),
    duration_ms: int = Query(0),
    source: Optional[str] = Query(None),
    alt_title: Optional[str] = Query(None),
    alt_artist: Optional[str] = Query(None),
):
    custom_text = db.get_custom_lyrics(provider, track_id)
    if source == "genius":
        res = {
            "found": bool(custom_text),
            "synced": False,
            "source": "Genius",
            "source_id": "genius",
            "plain_lyrics": custom_text,
            "lines": [],
            "sources": [
                {"id": "genius", "label": "Genius", "status": "found" if custom_text else "missing", "synced": False}
            ],
        }
        return res
    app_settings = db.get_settings()
    result = await fetch_lyrics(
        db,
        PROVIDERS,
        provider,
        track_id,
        title,
        artist,
        duration_ms,
        source=source,
        alt_title=alt_title,
        alt_artist=alt_artist,
        priority_order=app_settings.lyrics_priority,
    )
    # Surface saved Genius lyrics in the source switcher (and as fallback if auto found nothing)
    if custom_text and not source and not result.found:
        result.found = True
        result.synced = False
        result.source = "Genius"
        result.source_id = "genius"
        result.plain_lyrics = custom_text
    if hasattr(result, "sources") and isinstance(result.sources, list):
        from .models import LyricsSourceInfo
        if not any(s.id == "genius" for s in result.sources):
            result.sources.append(
                LyricsSourceInfo(
                    id="genius",
                    label="Genius",
                    status="found" if custom_text else "missing",
                    synced=False,
                )
            )
    return result


@app.post("/api/lyrics/custom")
async def save_custom_lyrics(payload: dict[str, Any]) -> dict[str, Any]:
    provider = str(payload.get("provider") or "").strip()
    track_id = str(payload.get("track_id") or "").strip()
    text = str(payload.get("text") or "").strip()
    if not provider or not track_id or not text:
        raise HTTPException(status_code=400, detail=_t("Укажите трек и текст", "Track and lyrics are required"))
    db.save_custom_lyrics(provider, track_id, text)
    return {"ok": True, "source": "Genius", "source_id": "genius"}


@app.delete("/api/lyrics/custom")
async def delete_custom_lyrics(provider: str = Query(...), track_id: str = Query(...)) -> dict[str, bool]:
    db.delete_custom_lyrics(provider, track_id)
    return {"ok": True}


@app.post("/api/lyrics/check-batch")
async def check_lyrics_batch(payload: LyricsCheckRequest) -> dict[str, LyricsAvailabilityFlag]:
    """Return known lyrics availability flags from local cache + single Yandex batch call."""
    if not payload.tracks:
        return {}
    wanted_uids = {f"{t.provider}:{t.track_id}" for t in payload.tracks[:120]}
    cached = db.get_cached_lyrics_flags(wanted_uids)
    out: dict[str, LyricsAvailabilityFlag] = {
        uid: LyricsAvailabilityFlag(
            has_lyrics=bool(info["has_lyrics"]),
            has_sync_lyrics=bool(info["has_sync_lyrics"]),
        )
        for uid, info in cached.items()
    }
    yandex_missing = [
        t.track_id
        for t in payload.tracks[:120]
        if t.provider == "yandex" and f"yandex:{t.track_id}" not in out
    ]
    if yandex_missing:
        ym_flags = await yandex_provider.batch_check_lyrics_availability(list(dict.fromkeys(yandex_missing))[:50])
        for tid, info in ym_flags.items():
            out[f"yandex:{tid}"] = LyricsAvailabilityFlag(
                has_lyrics=bool(info["has_lyrics"]),
                has_sync_lyrics=bool(info["has_sync_lyrics"]),
            )
    return out


# ---- Censored Track Auto-Replacement ----
async def _run_uncensored_pass(
    tracks: list[Track],
    priority_order: Optional[list[str]] = None,
    prefer_explicit: bool = True,
    check_non_explicit: bool = False,
) -> tuple[list[Track], list[dict[str, Any]]]:
    sem = asyncio.Semaphore(3)
    order = priority_order or ["soundcloud", "youtube", "vk", "yandex"]
    report: list[dict[str, Any]] = []
    out: list[Track] = list(tracks)

    async def _check_one(idx: int, t: Track) -> None:
        censored, reason = detect_censorship(t)
        should_check = censored or (check_non_explicit and not t.explicit)
        if not should_check:
            return
        async with sem:
            found = await find_uncensored_track(
                t, PROVIDERS, priority_order=order, prefer_explicit=prefer_explicit
            )
        if found:
            repl = mark_replacement(t, found["track"], found["reason"], found["score"])
            out[idx] = repl
            report.append(
                {
                    "index": idx,
                    "status": "replaced",
                    "original": t.model_dump(),
                    "replacement": repl.model_dump(),
                    "score": found["score"],
                    "reason": reason or found["reason"],
                }
            )
        elif censored:
            report.append(
                {
                    "index": idx,
                    "status": "not_found",
                    "original": t.model_dump(),
                    "replacement": None,
                    "score": 0.0,
                    "reason": reason or _t("Не найдена версия без цензуры", "No uncensored version found"),
                }
            )

    await asyncio.gather(*[_check_one(i, t) for i, t in enumerate(tracks)])
    report.sort(key=lambda r: r["index"])
    return out, report


@app.post("/api/playlists/{playlist_id}/replace-censored")
async def replace_censored_in_playlist_api(
    playlist_id: str, payload: ReplaceCensoredRequest
) -> dict[str, Any]:
    detail = db.get_playlist(playlist_id)
    if not detail:
        raise HTTPException(status_code=404, detail=_t("Плейлист не найден.", "Playlist not found."))
    app_settings = db.get_settings()
    order = list(payload.priority_order or app_settings.uncensored_sources)
    src_tracks = [Track(**t.model_dump()) for t in detail.tracks]
    new_tracks, report = await _run_uncensored_pass(
        src_tracks,
        priority_order=order,
        prefer_explicit=app_settings.prefer_explicit,
        check_non_explicit=payload.check_non_explicit,
    )
    replaced_count = sum(1 for r in report if r["status"] == "replaced")
    not_found_count = sum(1 for r in report if r["status"] == "not_found")
    updated = db.replace_playlist_tracks(playlist_id, new_tracks) if replaced_count > 0 else detail
    return {
        "playlist": updated.model_dump() if updated else detail.model_dump(),
        "scanned": len(src_tracks),
        "replaced_count": replaced_count,
        "not_found_count": not_found_count,
        "items": report,
    }


@app.post("/api/playlists/{playlist_id}/revert-track", response_model=PlaylistDetail)
async def revert_replaced_track(playlist_id: str, payload: RevertTrackRequest) -> PlaylistDetail:
    detail = db.get_playlist(playlist_id)
    if not detail:
        raise HTTPException(status_code=404, detail=_t("Плейлист не найден.", "Playlist not found."))
    new_tracks: list[Track] = []
    changed = False
    for pt in detail.tracks:
        t = Track(**pt.model_dump())
        if (
            not changed
            and t.provider == payload.provider
            and t.track_id == payload.track_id
            and t.extra.get("original_censored")
        ):
            orig = Track.model_validate(t.extra["original_censored"])
            new_tracks.append(orig)
            changed = True
        else:
            new_tracks.append(t)
    updated = db.replace_playlist_tracks(playlist_id, new_tracks)
    assert updated is not None
    return updated


@app.post("/api/tracks/find-uncensored")
async def find_uncensored_single(payload: FindUncensoredRequest) -> dict[str, Any]:
    # Always honor manual whitelist / pinned version rules before searching
    rule = db.get_blacklist_rule(payload.track.uid)
    if rule:
        if rule.get("action") == "whitelist":
            return {
                "found": False,
                "whitelisted": True,
                "track": None,
                "score": 0.0,
                "reason": _t("Трек в белом списке — всегда оригинал", "Whitelisted track — always play original"),
            }
        if rule.get("action") == "pin" and rule.get("replacement_track"):
            try:
                pinned_track = Track.model_validate(rule["replacement_track"])
                pinned_reason = _t("Закреплённая версия", "Pinned version")
                repl = mark_replacement(payload.track, pinned_track, pinned_reason, 1.0)
                return {
                    "found": True,
                    "pinned": True,
                    "track": repl.model_dump(),
                    "score": 1.0,
                    "reason": pinned_reason,
                }
            except Exception:
                pass

    app_settings = db.get_settings()
    order = list(payload.priority_order or app_settings.uncensored_sources)
    found = await find_uncensored_track(
        payload.track,
        PROVIDERS,
        priority_order=order,
        prefer_explicit=payload.prefer_explicit,
        blacklist_mode=payload.blacklist_mode,
    )
    if not found:
        return {"found": False, "track": None, "score": 0.0, "reason": _t("Версия без цензуры не найдена", "No uncensored version found")}
    repl = mark_replacement(payload.track, found["track"], found["reason"], found["score"])
    return {
        "found": True,
        "track": repl.model_dump(),
        "score": found["score"],
        "reason": found["reason"],
    }


@app.get("/api/blacklist/rules")
async def get_blacklist_rules() -> list[dict[str, Any]]:
    return db.list_blacklist_rules()


@app.post("/api/blacklist/pin")
async def pin_blacklist_version(payload: PinBlacklistRequest) -> dict[str, Any]:
    return db.save_blacklist_rule(
        original_track=payload.original_track,
        action="pin",
        replacement_track=payload.replacement_track,
        note=payload.note,
    )


@app.post("/api/blacklist/whitelist")
async def whitelist_track_for_blacklist(payload: WhitelistBlacklistRequest) -> dict[str, Any]:
    return db.save_blacklist_rule(
        original_track=payload.track,
        action="whitelist",
        replacement_track=None,
        note=payload.note,
    )


@app.delete("/api/blacklist/rules/{uid:path}")
async def delete_blacklist_rule(uid: str) -> dict[str, Any]:
    ok = db.delete_blacklist_rule(uid)
    return {"ok": ok}


@app.post("/api/tracks/search-candidates")
async def search_uncensored_candidates(payload: CandidatesSearchRequest) -> dict[str, Any]:
    """Search cross-platform candidate versions so user can manually preview & pin one."""
    from .matcher import score_match

    app_settings = db.get_settings()
    order = list(payload.priority_order or app_settings.uncensored_sources or ["soundcloud", "youtube", "vk", "yandex"])
    artist = payload.track.artists[0] if payload.track.artists else ""
    query = f"{artist} {payload.track.title}".strip()
    limit = max(3, min(10, int(payload.limit_per_provider or 6)))

    async def _search_one(pid: str) -> list[dict[str, Any]]:
        prov = PROVIDERS.get(pid)
        if not prov:
            return []
        if pid in ("yandex", "vk", "spotify") and not prov.is_connected():
            return []
        timeout_s = PROVIDER_TIMEOUTS.get(pid, 10.0)
        try:
            items = await asyncio.wait_for(prov.search(query, limit=limit), timeout=timeout_s)
        except Exception:
            return []
        scored: list[dict[str, Any]] = []
        for cand in items:
            if cand.uid == payload.track.uid:
                continue
            sc = score_match(payload.track, cand)
            scored.append({"track": cand.model_dump(), "score": round(float(sc), 3)})
        return scored

    batches = await asyncio.gather(*(_search_one(pid) for pid in order), return_exceptions=True)
    all_items: list[dict[str, Any]] = []
    seen: set[str] = set()
    for batch in batches:
        if not isinstance(batch, list):
            continue
        for entry in batch:
            t = entry["track"]
            uid = f"{t['provider']}:{t['track_id']}"
            if uid in seen:
                continue
            seen.add(uid)
            all_items.append(entry)
    all_items.sort(key=lambda x: x["score"], reverse=True)
    return {"query": query, "candidates": all_items[:24]}


@app.get("/api/stats")
async def get_stats(period: str = Query("30d")) -> dict[str, Any]:
    if period not in ("7d", "30d", "all"):
        period = "30d"
    return db.get_listening_stats(period)


# ---- Audio Proxy with HTTP Range + HLS ffmpeg fallback ----
def _ffmpeg_popen_kwargs(stdin_pipe: bool = False) -> dict[str, Any]:
    popen_kwargs: dict[str, Any] = {
        "stdin": subprocess.PIPE if stdin_pipe else subprocess.DEVNULL,
        "stdout": subprocess.PIPE,
        "stderr": subprocess.DEVNULL,
        "bufsize": 65536,
    }
    if os.name == "nt":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 0  # SW_HIDE
        popen_kwargs["startupinfo"] = si
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    return popen_kwargs


async def _stream_hls_via_socks_proxy(url: str, headers: dict[str, str], service: str = "soundcloud"):
    """Fetch HLS playlist & segments via httpx (supports socks5/socks5h) and pipe into ffmpeg."""
    import re
    from urllib.parse import urljoin

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise ProviderError(_t("Для HLS-потока требуется ffmpeg, но он не найден в PATH.", "HLS streaming requires ffmpeg, which was not found in PATH."), 500)

    clean_headers = {k: v for k, v in (headers or {}).items() if k.lower() != "host"}
    async with proxy_manager.async_client(
        service,
        timeout=httpx.Timeout(20.0, connect=10.0),
        follow_redirects=True,
        headers=clean_headers,
    ) as client:
        pl_resp = await client.get(url)
        pl_resp.raise_for_status()
        playlist_text = pl_resp.text
        base_url = str(pl_resp.url)

        # Follow master playlist once if needed
        if "#EXT-X-STREAM-INF" in playlist_text:
            variant_url: Optional[str] = None
            for raw in playlist_text.splitlines():
                line = raw.strip()
                if line and not line.startswith("#"):
                    variant_url = urljoin(base_url, line)
                    break
            if variant_url:
                pl_resp = await client.get(variant_url)
                pl_resp.raise_for_status()
                playlist_text = pl_resp.text
                base_url = str(pl_resp.url)

        segment_urls: list[str] = []
        for raw in playlist_text.splitlines():
            line = raw.strip()
            if not line:
                continue
            if line.startswith("#EXT-X-MAP:"):
                m = re.search(r'URI="([^"]+)"', line)
                if m:
                    segment_urls.append(urljoin(base_url, m.group(1)))
            elif not line.startswith("#"):
                segment_urls.append(urljoin(base_url, line))

        if not segment_urls:
            raise ProviderError(_t("Не удалось разобрать HLS-плейлист аудиопотока.", "Failed to parse HLS audio playlist."), 502)

        cmd = [
            ffmpeg,
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            "pipe:0",
            "-vn",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            "-f",
            "mp3",
            "pipe:1",
        ]
        proc = subprocess.Popen(cmd, **_ffmpeg_popen_kwargs(stdin_pipe=True))

        async def _feed_segments() -> None:
            try:
                assert proc.stdin is not None
                for seg_url in segment_urls:
                    if proc.poll() is not None:
                        break
                    async with client.stream("GET", seg_url) as seg_resp:
                        seg_resp.raise_for_status()
                        async for chunk in seg_resp.aiter_bytes(chunk_size=32768):
                            if proc.poll() is not None:
                                return
                            await asyncio.to_thread(proc.stdin.write, chunk)
                await asyncio.to_thread(proc.stdin.close)
            except Exception:
                try:
                    if proc.stdin and not proc.stdin.closed:
                        proc.stdin.close()
                except Exception:
                    pass

        feeder = asyncio.create_task(_feed_segments())
        try:
            assert proc.stdout is not None
            while True:
                chunk = await asyncio.to_thread(proc.stdout.read, 32768)
                if not chunk:
                    break
                yield chunk
        finally:
            if not feeder.done():
                feeder.cancel()
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    proc.kill()


def _ffmpeg_transcode_stream(url: str, headers: dict[str, str], service: str = "youtube"):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise ProviderError(_t("Для HLS-потока требуется ffmpeg, но он не найден в PATH.", "HLS streaming requires ffmpeg, which was not found in PATH."), 500)
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error"]
    http_proxy = proxy_manager.get_http_proxy_for_ffmpeg(service)
    if http_proxy:
        cmd += ["-http_proxy", http_proxy]
    if headers:
        hdr_str = "".join(f"{k}: {v}\r\n" for k, v in headers.items() if k.lower() != "host")
        if hdr_str:
            cmd += ["-headers", hdr_str]
    cmd += ["-i", url, "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3", "pipe:1"]

    proc = subprocess.Popen(cmd, **_ffmpeg_popen_kwargs(stdin_pipe=False))
    try:
        assert proc.stdout is not None
        while True:
            chunk = proc.stdout.read(32768)
            if not chunk:
                break
            yield chunk
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                proc.kill()


_STREAM_CLIENTS: dict[tuple[str, Optional[str]], httpx.AsyncClient] = {}
_SPOTIFY_MATCH_CACHE: dict[str, tuple[float, str, str]] = {}  # track_id -> (ts, matched_prov_id, resolve_id)
_STREAM_INFLIGHT: dict[str, asyncio.Future[tuple[MusicProvider, Any, dict[str, str]]]] = {}


def _get_stream_client(service: str) -> httpx.AsyncClient:
    proxy = proxy_manager.get_for(service)
    key = (service, proxy)
    client = _STREAM_CLIENTS.get(key)
    if client is None or client.is_closed:
        kwargs: dict[str, Any] = {
            "follow_redirects": True,
            "timeout": httpx.Timeout(30.0, connect=8.0),
            "limits": httpx.Limits(
                max_connections=32,
                max_keepalive_connections=16,
                keepalive_expiry=60.0,
            ),
        }
        if proxy:
            kwargs["proxy"] = proxy
        client = httpx.AsyncClient(**kwargs)
        _STREAM_CLIENTS[key] = client
    return client


async def _reset_stream_clients() -> None:
    clients = list(_STREAM_CLIENTS.values())
    _STREAM_CLIENTS.clear()
    for c in clients:
        try:
            await c.aclose()
        except Exception:
            pass


async def _resolve_stream_target(
    provider_id: str,
    track_id: str,
    quality: str = "high",
    source_url: Optional[str] = None,
) -> tuple[MusicProvider, Any, dict[str, str]]:
    """Resolve and deduplicate concurrent stream URL lookups (including Spotify auto-matching)."""
    dedup_key = f"{provider_id}:{track_id}:{quality}:{source_url or ''}"
    existing = _STREAM_INFLIGHT.get(dedup_key)
    if existing is not None and not existing.done():
        return await existing

    loop = asyncio.get_running_loop()
    fut: asyncio.Future[tuple[MusicProvider, Any, dict[str, str]]] = loop.create_future()
    _STREAM_INFLIGHT[dedup_key] = fut

    try:
        prov = PROVIDERS.get(provider_id)
        if not prov:
            raise HTTPException(status_code=404, detail=_t("Провайдер не найден.", "Provider not found."))

        extra_headers: dict[str, str] = {}
        if provider_id == "spotify":
            cached_match = _SPOTIFY_MATCH_CACHE.get(track_id)
            if cached_match and (time.time() - cached_match[0]) < 600:
                matched_prov = PROVIDERS.get(cached_match[1])
                resolve_id = cached_match[2]
                if matched_prov:
                    prov = matched_prov
                    extra_headers["X-Unison-Matched-From"] = "spotify"
                    extra_headers["X-Unison-Matched-Via"] = matched_prov.id
                else:
                    cached_match = None
            if not cached_match:
                sp_track = await spotify_provider.get_track(track_id)
                if not sp_track:
                    raise HTTPException(status_code=404, detail=_t("Трек Spotify не найден для сопоставления.", "Spotify track not found for matching."))
                candidates_order = (
                    ["yandex", "youtube", "soundcloud"]
                    if yandex_provider.is_connected()
                    else ["youtube", "yandex", "soundcloud"]
                )
                matched_prov_opt: Optional[MusicProvider] = None
                matched_track: Optional[Track] = None
                for cand_id in candidates_order:
                    cand_prov = PROVIDERS[cand_id]
                    m = await match_track_on_provider(sp_track, cand_prov, min_score=52.0)
                    if m.matched:
                        matched_prov_opt = cand_prov
                        matched_track = m.matched
                        break
                if not matched_prov_opt or not matched_track:
                    raise HTTPException(
                        status_code=404,
                        detail=_t(
                            "Не удалось автоматически подобрать аудио для этого трека Spotify на Яндекс/YouTube/SoundCloud.",
                            "Could not automatically match audio for this Spotify track on Yandex/YouTube/SoundCloud.",
                        ),
                    )
                prov = matched_prov_opt
                resolve_id = str(matched_track.extra.get("source_url") or matched_track.track_id)
                _SPOTIFY_MATCH_CACHE[track_id] = (time.time(), matched_prov_opt.id, resolve_id)
                extra_headers["X-Unison-Matched-From"] = "spotify"
                extra_headers["X-Unison-Matched-Via"] = matched_prov_opt.id
        else:
            resolve_id = source_url if (source_url and provider_id in ("soundcloud", "youtube")) else track_id

        info = await prov.get_stream_info(resolve_id, quality=quality)
        result = (prov, info, extra_headers)
        if not fut.done():
            fut.set_result(result)
        return result
    except Exception as exc:
        if not fut.done():
            fut.set_exception(exc)
        raise
    finally:
        _STREAM_INFLIGHT.pop(dedup_key, None)


_RUST_PROXY_PORT = os.environ.get("UNISON_PROXY_PORT", "").strip()
_RUST_PROXY_TOKEN = os.environ.get("UNISON_PROXY_TOKEN", "").strip()
_RUST_PROXY_CLIENT: Optional[httpx.AsyncClient] = None


def _rust_proxy_enabled() -> bool:
    return bool(_RUST_PROXY_PORT and _RUST_PROXY_TOKEN)


def _get_rust_proxy_client() -> httpx.AsyncClient:
    global _RUST_PROXY_CLIENT
    if _RUST_PROXY_CLIENT is None:
        _RUST_PROXY_CLIENT = httpx.AsyncClient(timeout=2.5, trust_env=False)
    return _RUST_PROXY_CLIENT


async def _rust_proxy_register(
    url: str,
    headers: dict[str, str],
    cache_key: str,
    proxy_url: Optional[str],
    mime_type: str,
    extra_headers: dict[str, str],
    warm: bool = False,
) -> Optional[str]:
    if not _rust_proxy_enabled():
        return None
    endpoint = "/internal/warm" if warm else "/internal/register"
    payload = {
        "url": url,
        "headers": headers,
        "cache_key": cache_key,
        "proxy_url": proxy_url,
        "mime_type": mime_type,
        "extra_headers": extra_headers,
    }
    try:
        r = await _get_rust_proxy_client().post(
            f"http://127.0.0.1:{_RUST_PROXY_PORT}{endpoint}",
            json=payload,
            headers={"X-Unison-Proxy-Token": _RUST_PROXY_TOKEN},
        )
        if r.status_code == 200:
            data = r.json()
            return data.get("stream_url") or data.get("id")
    except Exception:
        return None
    return None


async def _rust_proxy_clear_cache() -> None:
    if not _rust_proxy_enabled():
        return
    try:
        await _get_rust_proxy_client().delete(
            f"http://127.0.0.1:{_RUST_PROXY_PORT}/internal/cache",
            headers={"X-Unison-Proxy-Token": _RUST_PROXY_TOKEN},
        )
    except Exception:
        pass


@app.post("/api/stream/prefetch")
async def prefetch_stream(
    provider: str = Query(...),
    track_id: str = Query(...),
    quality: str = Query("high"),
    source_url: Optional[str] = Query(None),
) -> dict[str, bool]:
    """Warm up stream URL cache (and Rust disk cache when running under Tauri shell)."""
    try:
        prov, info, extra_headers = await _resolve_stream_target(
            provider, track_id, quality=quality, source_url=source_url
        )
        if not info.is_hls and _rust_proxy_enabled():
            await _rust_proxy_register(
                url=info.url,
                headers=info.headers,
                cache_key=f"{prov.id}:{track_id}:{quality}",
                proxy_url=proxy_manager.get_for(prov.id),
                mime_type=info.mime_type,
                extra_headers=extra_headers,
                warm=True,
            )
        return {"ok": True}
    except Exception:
        return {"ok": False}


@app.get("/api/stream/{provider_id}/{track_id}")
async def stream_audio(
    provider_id: str,
    track_id: str,
    request: Request,
    quality: str = Query("high"),
    source_url: Optional[str] = Query(None),
) -> Response:
    prov, info, extra_headers = await _resolve_stream_target(
        provider_id, track_id, quality=quality, source_url=source_url
    )

    if info.is_preview:
        extra_headers["X-Unison-Preview"] = "true"
    if info.bitrate_kbps:
        extra_headers["X-Unison-Bitrate"] = str(info.bitrate_kbps)

    if info.is_hls:
        raw_proxy = proxy_manager.get_for(prov.id)
        if raw_proxy and raw_proxy.lower().startswith(("socks5://", "socks5h://", "socks4://")):
            return StreamingResponse(
                _stream_hls_via_socks_proxy(info.url, info.headers, service=prov.id),
                media_type="audio/mpeg",
                headers=extra_headers,
            )
        return StreamingResponse(
            _ffmpeg_transcode_stream(info.url, info.headers, service=prov.id),
            media_type="audio/mpeg",
            headers=extra_headers,
        )

    # Delegate direct audio streaming & LRU disk caching to native Rust proxy when active
    if _rust_proxy_enabled():
        rust_url = await _rust_proxy_register(
            url=info.url,
            headers=info.headers,
            cache_key=f"{prov.id}:{track_id}:{quality}",
            proxy_url=proxy_manager.get_for(prov.id),
            mime_type=info.mime_type,
            extra_headers=extra_headers,
            warm=False,
        )
        if rust_url and rust_url.startswith("http://127.0.0.1:"):
            return RedirectResponse(url=rust_url, status_code=307, headers=extra_headers)

    req_headers: dict[str, str] = {
        k: v for k, v in info.headers.items() if k.lower() not in ("host", "content-length", "accept-encoding")
    }
    if "range" in request.headers:
        req_headers["Range"] = request.headers["range"]

    client = _get_stream_client(prov.id)
    upstream_req = client.build_request("GET", info.url, headers=req_headers)
    try:
        upstream_resp = await client.send(upstream_req, stream=True)
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502,
            detail=_t(
                f"Не удалось подключиться к аудиопотоку {prov.name}: {exc.__class__.__name__}. Проверьте сеть/VPN или попробуйте другой источник.",
                f"Failed to connect to {prov.name} audio stream: {exc.__class__.__name__}. Check network/VPN or try another source.",
            ),
        ) from exc

    if upstream_resp.status_code >= 400:
        await upstream_resp.aclose()
        raise HTTPException(
            status_code=upstream_resp.status_code,
            detail=_t(f"Источник аудио вернул HTTP {upstream_resp.status_code}", f"Audio source returned HTTP {upstream_resp.status_code}"),
        )

    out_headers = {**extra_headers, "Accept-Ranges": "bytes"}
    for h in ("content-length", "content-range", "content-type"):
        if h in upstream_resp.headers:
            out_headers[h.title()] = upstream_resp.headers[h]

    media_type = upstream_resp.headers.get("content-type") or info.mime_type

    async def _iter_bytes():
        try:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await upstream_resp.aclose()

    return StreamingResponse(
        _iter_bytes(),
        status_code=upstream_resp.status_code,
        media_type=media_type,
        headers=out_headers,
    )


# ---- Settings & EQ Presets ----
@app.get("/api/eq-presets")
async def eq_presets() -> dict[str, Any]:
    return {"frequencies": EQ_FREQUENCIES, "presets": EQ_PRESETS}


@app.get("/api/settings", response_model=SettingsPayload)
async def get_settings() -> SettingsPayload:
    return db.get_settings()


@app.put("/api/settings", response_model=SettingsPayload)
@app.post("/api/settings", response_model=SettingsPayload)
async def save_settings(payload: SettingsPayload) -> SettingsPayload:
    if len(payload.eq_gains) != 10:
        payload.eq_gains = (payload.eq_gains + [0.0] * 10)[:10]
    payload.eq_gains = [max(-12.0, min(12.0, float(g))) for g in payload.eq_gains]
    payload.preamp_db = max(-12.0, min(12.0, float(payload.preamp_db)))
    payload.balance = max(-1.0, min(1.0, float(payload.balance)))
    payload.volume = max(0.0, min(1.0, float(payload.volume)))
    try:
        payload.proxy_url = validate_proxy_url(payload.proxy_url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    prev = db.get_settings()
    proxy_changed = (
        prev.proxy_enabled != payload.proxy_enabled
        or prev.proxy_url != payload.proxy_url
        or prev.proxy_scope != payload.proxy_scope
    )
    payload.ui_scale_mul = max(0.8, min(1.3, float(payload.ui_scale_mul)))
    payload.bh_kick_intensity = max(0.0, min(2.0, float(payload.bh_kick_intensity)))
    payload.bh_bass_tremor = max(0.0, min(2.0, float(payload.bh_bass_tremor)))
    payload.lyrics_font_scale = max(0.8, min(1.3, float(payload.lyrics_font_scale)))
    payload.crossfade_sec = max(0, min(10, int(payload.crossfade_sec)))
    saved = db.save_settings(payload)
    i18n_set_language(saved.language)
    if proxy_changed:
        proxy_manager.configure(saved.proxy_enabled, saved.proxy_url, saved.proxy_scope)
        yandex_provider.reset_clients()
        await _reset_stream_clients()
    return saved


@app.post("/api/cache/clear")
async def clear_cache(payload: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    scope = str((payload or {}).get("scope") or "all").lower()
    cleared_lyrics = 0
    if scope in ("lyrics", "all"):
        cleared_lyrics = db.clear_lyrics_cache()
    if scope in ("streams", "all"):
        _SPOTIFY_MATCH_CACHE.clear()
        for prov in PROVIDERS.values():
            cache = getattr(prov, "_stream_cache", None)
            if isinstance(cache, dict):
                cache.clear()
        await _reset_stream_clients()
        await _rust_proxy_clear_cache()
    return {"ok": True, "scope": scope, "cleared_lyrics": cleared_lyrics}


@app.get("/api/state", response_model=UiStatePayload)
async def get_ui_state() -> UiStatePayload:
    raw = db.get_ui_state()
    if not raw:
        return UiStatePayload()
    try:
        return UiStatePayload.model_validate(raw)
    except Exception:
        return UiStatePayload()


@app.put("/api/state", response_model=UiStatePayload)
@app.post("/api/state", response_model=UiStatePayload)
async def save_ui_state(payload: UiStatePayload) -> UiStatePayload:
    # Cap persisted queue size to keep SQLite state crisp and fast
    payload.queue = payload.queue[:200]
    if payload.current_index >= len(payload.queue):
        payload.current_index = len(payload.queue) - 1
    if payload.current_index < -1:
        payload.current_index = -1
    payload.current_time_ms = max(0, int(payload.current_time_ms))
    db.save_ui_state(payload.model_dump())
    return payload


@app.patch("/api/state/position")
async def save_ui_position(payload: dict[str, Any]) -> dict[str, bool]:
    idx = int(payload.get("current_index", -1))
    pos = max(0, int(payload.get("current_time_ms", 0)))
    db.patch_ui_position(idx, pos)
    return {"ok": True}


@app.post("/api/settings/proxy/test")
async def test_proxy_api(payload: ProxyTestRequest) -> dict[str, Any]:
    try:
        return await test_proxy_connection(payload.proxy_url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ---- Recommendations / Waves ----
_WAVE_LABELS: dict[str, str] = {
    "mix": "Микс Unison",
    "yandex": "Моя волна",
    "spotify": "Spotify",
    "vk": "VK Микс",
    "youtube": "YouTube",
    "soundcloud": "SoundCloud",
}
_WAVE_LABELS_EN: dict[str, str] = {
    "mix": "Unison Mix",
    "yandex": "My Wave",
    "spotify": "Spotify",
    "vk": "VK Mix",
    "youtube": "YouTube",
    "soundcloud": "SoundCloud",
}


@app.get("/api/recommendations", response_model=RecommendationsResponse)
async def get_recommendations_api(
    source: str = Query("yandex"),
    limit: int = Query(18, ge=4, le=40),
    last_track_id: Optional[str] = Query(None),
) -> RecommendationsResponse:
    src = source.strip().lower()
    hist = db.list_history(limit=5)
    seed_query = None
    if hist:
        first = hist[0]
        seed_query = f"{first.artists[0]}" if first.artists else first.title

    if src == "mix":
        candidates = ["yandex", "youtube", "soundcloud"]
        if spotify_provider.is_connected():
            candidates.append("spotify")
        if vk_provider.is_connected():
            candidates.append("vk")

        per_limit = max(6, limit // max(1, len(candidates)) + 2)
        tasks = [
            asyncio.wait_for(
                PROVIDERS[pid].get_recommendations(
                    limit=per_limit,
                    last_track_id=last_track_id if pid == "yandex" else None,
                    seed_query=seed_query,
                ),
                timeout=10.0,
            )
            for pid in candidates
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)
        buckets: list[list[Track]] = []
        batch_id: Optional[str] = None
        warnings: list[str] = []
        for pid, r in zip(candidates, results):
            if isinstance(r, Exception):
                warnings.append(f"{pid}: {getattr(r, 'message', str(r))}")
                continue
            items, bid = r
            if pid == "yandex" and bid:
                batch_id = bid
            if items:
                buckets.append(items)

        merged: list[Track] = []
        seen: set[str] = set()
        max_len = max((len(b) for b in buckets), default=0)
        for i in range(max_len):
            for b in buckets:
                if i < len(b):
                    t = b[i]
                    uid = f"{t.provider}:{t.track_id}"
                    if uid not in seen:
                        seen.add(uid)
                        merged.append(t)
        return RecommendationsResponse(
            source="mix",
            label=(_WAVE_LABELS_EN if _is_en() else _WAVE_LABELS)["mix"],
            tracks=merged[:limit],
            batch_id=batch_id,
            warnings=warnings,
        )

    if src not in PROVIDERS:
        raise HTTPException(status_code=404, detail=_t("Источник рекомендаций не найден.", "Recommendation source not found."))

    prov = PROVIDERS[src]
    items, batch_id = await asyncio.wait_for(
        prov.get_recommendations(limit=limit, last_track_id=last_track_id, seed_query=seed_query),
        timeout=12.0,
    )
    return RecommendationsResponse(
        source=src,
        label=(_WAVE_LABELS_EN if _is_en() else _WAVE_LABELS).get(src, prov.name),
        tracks=items[:limit],
        batch_id=batch_id,
    )


@app.post("/api/recommendations/feedback")
async def wave_feedback_api(payload: WaveFeedbackRequest) -> dict[str, bool]:
    if payload.provider == "yandex":
        ok = await yandex_provider.send_wave_feedback(
            track_id=payload.track_id,
            event=payload.event,
            batch_id=payload.batch_id,
            played_seconds=payload.played_seconds,
        )
        return {"ok": ok}
    return {"ok": False}


_APP_VERSION = "0.2.2"
_GITHUB_REPO = os.environ.get("UNISON_GITHUB_REPO", "trytof1y/unison").strip() or "trytof1y/unison"
_UPDATE_CACHE: tuple[float, dict[str, Any]] | None = None


def _parse_semver(raw: str) -> tuple[int, ...]:
    cleaned = (raw or "").strip().lstrip("vV").split("-", 1)[0].split("+", 1)[0]
    parts: list[int] = []
    for p in cleaned.split("."):
        digits = "".join(ch for ch in p if ch.isdigit())
        if not digits:
            break
        parts.append(int(digits))
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts[:3])


def _extract_sha256_for_asset(text: str, asset_name: str) -> Optional[str]:
    target = asset_name.lower()
    for line in (text or "").splitlines():
        s = line.strip()
        if not s:
            continue
        parts = s.split()
        if len(parts) == 1 and len(parts[0]) == 64 and all(c in "0123456789abcdefABCDEF" for c in parts[0]):
            return parts[0].lower()
        if len(parts) >= 2 and len(parts[0]) == 64 and all(c in "0123456789abcdefABCDEF" for c in parts[0]):
            fname = parts[-1].lstrip("*").lower()
            if fname == target or fname.endswith(f"/{target}") or fname.endswith(f"\\{target}"):
                return parts[0].lower()
    return None


@app.get("/api/update/check")
async def check_for_update(force: bool = Query(False)) -> dict[str, Any]:
    """Check GitHub Releases for a newer Unison desktop installer (cached 10m)."""
    global _UPDATE_CACHE
    now = time.time()
    if not force and _UPDATE_CACHE and (now - _UPDATE_CACHE[0]) < 600.0:
        return _UPDATE_CACHE[1]

    base: dict[str, Any] = {
        "current_version": _APP_VERSION,
        "latest_version": _APP_VERSION,
        "has_update": False,
        "release_name": None,
        "release_notes": None,
        "release_url": f"https://github.com/{_GITHUB_REPO}/releases",
        "download_url": None,
        "asset_name": None,
        "asset_size": None,
        "sha256": None,
        "error": None,
    }
    try:
        async with httpx.AsyncClient(
            timeout=6.0,
            follow_redirects=True,
            headers={"User-Agent": f"Unison-Player/{_APP_VERSION}", "Accept": "application/vnd.github+json"},
        ) as client:
            resp = await client.get(f"https://api.github.com/repos/{_GITHUB_REPO}/releases/latest")
            if resp.status_code == 404:
                _UPDATE_CACHE = (now, base)
                return base
            if resp.status_code >= 400:
                return {**base, "error": f"GitHub API HTTP {resp.status_code}"}
            data = resp.json()
            tag = str(data.get("tag_name") or "").strip()
            latest_ver = tag.lstrip("vV") or _APP_VERSION
            has_upd = _parse_semver(latest_ver) > _parse_semver(_APP_VERSION)

            assets = data.get("assets") or []
            setup_asset = next(
                (
                    a for a in assets
                    if isinstance(a, dict)
                    and str(a.get("name", "")).lower().endswith(".exe")
                    and ("setup" in str(a.get("name", "")).lower() or "unison" in str(a.get("name", "")).lower())
                ),
                None,
            )
            dl_url = setup_asset.get("browser_download_url") if setup_asset else None
            asset_name = setup_asset.get("name") if setup_asset else None
            asset_size = setup_asset.get("size") if setup_asset else None

            expected_sha: Optional[str] = None
            if has_upd and asset_name:
                sha_asset = next(
                    (
                        a for a in assets
                        if isinstance(a, dict)
                        and str(a.get("name", "")).lower() in ("sha256sums.txt", f"{asset_name.lower()}.sha256")
                    ),
                    None,
                )
                if sha_asset and sha_asset.get("browser_download_url"):
                    try:
                        sr = await client.get(str(sha_asset["browser_download_url"]))
                        if sr.status_code == 200:
                            expected_sha = _extract_sha256_for_asset(sr.text, str(asset_name))
                    except Exception:
                        pass

            result = {
                "current_version": _APP_VERSION,
                "latest_version": latest_ver,
                "has_update": bool(has_upd),
                "release_name": str(data.get("name") or f"Unison {latest_ver}"),
                "release_notes": str(data.get("body") or "").strip()[:1800] or None,
                "release_url": str(data.get("html_url") or base["release_url"]),
                "download_url": dl_url,
                "asset_name": asset_name,
                "asset_size": int(asset_size) if asset_size else None,
                "sha256": expected_sha,
                "error": None,
            }
            _UPDATE_CACHE = (now, result)
            return result
    except Exception as exc:
        return {**base, "error": f"{type(exc).__name__}"}


# ---- Serve Built Frontend (Desktop Mode) ----
if DIST_DIR.exists():
    assets_dir = DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str) -> Response:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        target = DIST_DIR / full_path
        if full_path and target.is_file():
            return FileResponse(str(target))
        index_file = DIST_DIR / "index.html"
        if index_file.exists():
            try:
                html = index_file.read_text(encoding="utf-8")
                ui_state = db.get_ui_state()
                saved_theme = ui_state.get("theme") if isinstance(ui_state, dict) else None
                if saved_theme == "dark":
                    html = html.replace(
                        '<html lang="ru">',
                        '<html lang="ru" data-theme="dark" style="background-color:#0a0a0c">',
                        1,
                    )
                else:
                    html = html.replace(
                        '<html lang="ru">',
                        '<html lang="ru" style="background-color:#f7f6f3">',
                        1,
                    )
                return HTMLResponse(
                    content=html,
                    headers={"Cache-Control": "no-store"},
                )
            except Exception:
                return FileResponse(str(index_file))
        raise HTTPException(status_code=404, detail="Frontend build not found")
