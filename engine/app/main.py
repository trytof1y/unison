from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any, Optional

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .db import Database
from .lyrics import fetch_lyrics
from .matcher import match_track_on_provider
from .models import (
    AccountProfile,
    AddTrackRequest,
    ConnectYandexRequest,
    CreatePlaylistRequest,
    ImportPlaylistRequest,
    ImportPlaylistResponse,
    MatchedTrackResult,
    PlaylistDetail,
    PlaylistSummary,
    ProviderInfo,
    RenamePlaylistRequest,
    ReorderTracksRequest,
    SearchProviderResult,
    SearchResponse,
    SettingsPayload,
    Track,
)
from .providers.base import MusicProvider, ProviderError
from .providers.yandex import YANDEX_OAUTH_URL, YandexMusicProvider
from .providers.ytdlp_provider import SoundCloudProvider, YouTubeProvider

ENGINE_ROOT = Path(__file__).resolve().parent.parent
PROJECT_ROOT = ENGINE_ROOT.parent
DATA_DIR = Path(os.environ.get("UNISON_DATA_DIR", str(ENGINE_ROOT / "data")))
DIST_DIR = PROJECT_ROOT / "dist"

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
yandex_provider = YandexMusicProvider(token=db.get_account_token("yandex"))
youtube_provider = YouTubeProvider()
soundcloud_provider = SoundCloudProvider()

PROVIDERS: dict[str, MusicProvider] = {
    "yandex": yandex_provider,
    "youtube": youtube_provider,
    "soundcloud": soundcloud_provider,
}

app = FastAPI(title="Unison Engine", version="0.1.0")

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
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length", "X-Unison-Preview", "X-Unison-Bitrate"],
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
    ya_profile = await yandex_provider.get_account_profile()
    return [
        ProviderInfo(
            id="yandex",
            name="Яндекс Музыка",
            status="ready" if (ya_profile and ya_profile.connected) else "needs_auth",
            supports_auth=True,
            supports_playlists=True,
            supports_import=True,
            supports_lyrics=True,
            description="Аккаунт, «Мне нравится», ваши плейлисты, прямой поток (до 320 kbps) и тексты LRC.",
            account=ya_profile,
        ),
        ProviderInfo(
            id="youtube",
            name="YouTube / YT Music",
            status="ready",
            supports_auth=False,
            supports_playlists=False,
            supports_import=True,
            supports_lyrics=False,
            description="Единый поиск, воспроизведение и импорт плейлистов по ссылке без ключа (yt-dlp).",
        ),
        ProviderInfo(
            id="soundcloud",
            name="SoundCloud",
            status="ready",
            supports_auth=False,
            supports_playlists=False,
            supports_import=True,
            supports_lyrics=False,
            description="Поиск ремиксов, инди и сетов, воспроизведение и импорт /sets/ (yt-dlp).",
        ),
        ProviderInfo(
            id="spotify",
            name="Spotify",
            status="planned",
            supports_auth=True,
            supports_playlists=True,
            supports_import=True,
            supports_lyrics=False,
            description="Следующий этап: OAuth Web API, импорт плейлистов + Web Playback SDK или матчинг.",
        ),
        ProviderInfo(
            id="vk",
            name="VK Музыка",
            status="planned",
            supports_auth=True,
            supports_playlists=True,
            supports_import=False,
            supports_lyrics=False,
            description="Следующий этап: изолированный плагин для аккаунта, аудиозаписей и плейлистов VK.",
        ),
    ]


# ---- Account Connection ----
@app.get("/api/accounts/yandex/oauth-info")
async def yandex_oauth_info() -> dict[str, Any]:
    return {
        "oauth_url": YANDEX_OAUTH_URL,
        "instructions": [
            "Нажмите «Открыть вход в Яндекс» (войдите в свой аккаунт в браузере).",
            "Подтвердите доступ — браузер перенаправит вас на страницу music.yandex.ru с #access_token=... в адресной строке.",
            "Скопируйте всю ссылку из адресной строки (или только токен после access_token=) и вставьте ниже.",
            "Токен шифруется локально (Windows DPAPI) и никогда не покидает ваш компьютер.",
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


# ---- Account Playlists & Sync ----
@app.get("/api/account/{provider_id}/playlists", response_model=list[PlaylistSummary])
async def get_account_playlists(provider_id: str) -> list[PlaylistSummary]:
    prov = PROVIDERS.get(provider_id)
    if not prov or not prov.supports_playlists:
        raise HTTPException(status_code=400, detail="Провайдер не поддерживает плейлисты аккаунта.")
    return await prov.get_user_playlists()


@app.get("/api/account/{provider_id}/playlists/{playlist_id}", response_model=PlaylistDetail)
async def get_account_playlist_detail(provider_id: str, playlist_id: str) -> PlaylistDetail:
    prov = PROVIDERS.get(provider_id)
    if not prov or not prov.supports_playlists:
        raise HTTPException(status_code=400, detail="Провайдер не поддерживает плейлисты аккаунта.")
    return await prov.get_playlist_detail(playlist_id)


@app.post("/api/account/{provider_id}/sync/{playlist_id}", response_model=PlaylistDetail)
async def sync_account_playlist_to_library(provider_id: str, playlist_id: str) -> PlaylistDetail:
    prov = PROVIDERS.get(provider_id)
    if not prov or not prov.supports_playlists:
        raise HTTPException(status_code=400, detail="Провайдер не поддерживает синхронизацию.")
    remote = await prov.get_playlist_detail(playlist_id)
    local = db.create_playlist(
        name=remote.name,
        description=remote.description or f"Синхронизировано из {prov.name}",
        cover_url=remote.cover_url,
        source_provider=provider_id,
        source_playlist_id=playlist_id,
    )
    updated = db.replace_playlist_tracks(local.id, [Track(**t.model_dump()) for t in remote.tracks])
    assert updated is not None
    return updated


# ---- Unified Search ----
@app.get("/api/search", response_model=SearchResponse)
async def unified_search(
    q: str = Query(..., min_length=1),
    providers: str = Query("yandex,youtube,soundcloud"),
    limit: int = Query(10, ge=1, le=25),
) -> SearchResponse:
    requested = [p.strip() for p in providers.split(",") if p.strip() in PROVIDERS]
    if not requested:
        requested = ["yandex", "youtube", "soundcloud"]

    async def _search_one(pid: str) -> SearchProviderResult:
        prov = PROVIDERS[pid]
        t0 = time.perf_counter()
        try:
            items = await asyncio.wait_for(prov.search(q, limit=limit), timeout=18.0)
            elapsed = int((time.perf_counter() - t0) * 1000)
            return SearchProviderResult(provider=pid, tracks=items, elapsed_ms=elapsed)
        except asyncio.TimeoutError:
            elapsed = int((time.perf_counter() - t0) * 1000)
            return SearchProviderResult(
                provider=pid, tracks=[], error="Превышено время ожидания ответа", elapsed_ms=elapsed
            )
        except ProviderError as exc:
            elapsed = int((time.perf_counter() - t0) * 1000)
            return SearchProviderResult(provider=pid, tracks=[], error=exc.message, elapsed_ms=elapsed)
        except Exception as exc:
            elapsed = int((time.perf_counter() - t0) * 1000)
            return SearchProviderResult(provider=pid, tracks=[], error=str(exc), elapsed_ms=elapsed)

    results = await asyncio.gather(*[_search_one(pid) for pid in requested])

    # Interleave results round-robin so top hits from every platform appear immediately
    merged: list[Track] = []
    max_len = max((len(r.tracks) for r in results), default=0)
    for i in range(max_len):
        for r in results:
            if i < len(r.tracks):
                merged.append(r.tracks[i])

    return SearchResponse(query=q, tracks=merged, by_provider=list(results))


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
        raise HTTPException(status_code=404, detail="Плейлист не найден.")
    return detail


@app.patch("/api/playlists/{playlist_id}", response_model=PlaylistDetail)
async def rename_playlist(playlist_id: str, payload: RenamePlaylistRequest) -> PlaylistDetail:
    updated = db.update_playlist(playlist_id, payload.name.strip(), payload.description)
    if not updated:
        raise HTTPException(status_code=404, detail="Плейлист не найден.")
    return updated


@app.delete("/api/playlists/{playlist_id}")
async def delete_playlist(playlist_id: str) -> dict[str, bool]:
    ok = db.delete_playlist(playlist_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Плейлист не найден.")
    return {"deleted": True}


@app.post("/api/playlists/{playlist_id}/tracks", response_model=PlaylistDetail)
async def add_playlist_track(playlist_id: str, payload: AddTrackRequest) -> PlaylistDetail:
    updated = db.add_track_to_playlist(playlist_id, payload.track)
    if not updated:
        raise HTTPException(status_code=404, detail="Плейлист не найден.")
    return updated


@app.delete("/api/playlists/{playlist_id}/tracks/{provider}/{track_id}", response_model=PlaylistDetail)
async def remove_playlist_track(playlist_id: str, provider: str, track_id: str) -> PlaylistDetail:
    updated = db.remove_track_from_playlist(playlist_id, provider, track_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Плейлист не найден.")
    return updated


@app.put("/api/playlists/{playlist_id}/reorder", response_model=PlaylistDetail)
async def reorder_playlist(playlist_id: str, payload: ReorderTracksRequest) -> PlaylistDetail:
    updated = db.reorder_playlist_tracks(playlist_id, payload.ordered_uids)
    if not updated:
        raise HTTPException(status_code=404, detail="Плейлист не найден.")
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
            detail="Не удалось распознать ссылку. Поддерживаются плейлисты Яндекс Музыки, YouTube и SoundCloud (/sets/).",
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
    desc = f"Импорт из {source_prov.name}"
    if target_prov and target_prov.id != source_prov.id:
        desc += f" → матчинг в {target_prov.name} ({matched_count}/{len(items)})"

    created = db.create_playlist(
        name=name,
        description=desc,
        cover_url=remote.cover_url,
        source_provider="local",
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
):
    return await fetch_lyrics(db, PROVIDERS, provider, track_id, title, artist, duration_ms)


# ---- Audio Proxy with HTTP Range + HLS ffmpeg fallback ----
def _ffmpeg_transcode_stream(url: str, headers: dict[str, str]):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise ProviderError("Для HLS-потока требуется ffmpeg, но он не найден в PATH.", 500)
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error"]
    if headers:
        hdr_str = "".join(f"{k}: {v}\r\n" for k, v in headers.items() if k.lower() != "host")
        if hdr_str:
            cmd += ["-headers", hdr_str]
    cmd += ["-i", url, "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3", "pipe:1"]

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=65536)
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


@app.get("/api/stream/{provider_id}/{track_id}")
async def stream_audio(
    provider_id: str,
    track_id: str,
    request: Request,
    quality: str = Query("high"),
    source_url: Optional[str] = Query(None),
) -> Response:
    prov = PROVIDERS.get(provider_id)
    if not prov:
        raise HTTPException(status_code=404, detail="Провайдер не найден.")

    resolve_id = source_url if (source_url and provider_id in ("soundcloud", "youtube")) else track_id
    info = await prov.get_stream_info(resolve_id, quality=quality)

    extra_headers: dict[str, str] = {}
    if info.is_preview:
        extra_headers["X-Unison-Preview"] = "true"
    if info.bitrate_kbps:
        extra_headers["X-Unison-Bitrate"] = str(info.bitrate_kbps)

    if info.is_hls:
        return StreamingResponse(
            _ffmpeg_transcode_stream(info.url, info.headers),
            media_type="audio/mpeg",
            headers=extra_headers,
        )

    req_headers: dict[str, str] = {
        k: v for k, v in info.headers.items() if k.lower() not in ("host", "content-length", "accept-encoding")
    }
    if "range" in request.headers:
        req_headers["Range"] = request.headers["range"]

    client = httpx.AsyncClient(follow_redirects=True, timeout=httpx.Timeout(30.0, connect=10.0))
    upstream_req = client.build_request("GET", info.url, headers=req_headers)
    try:
        upstream_resp = await client.send(upstream_req, stream=True)
    except httpx.RequestError as exc:
        await client.aclose()
        raise HTTPException(
            status_code=502,
            detail=f"Не удалось подключиться к аудиопотоку {prov.name}: {exc.__class__.__name__}. Проверьте сеть/VPN или попробуйте другой источник.",
        ) from exc

    if upstream_resp.status_code >= 400:
        await upstream_resp.aclose()
        await client.aclose()
        raise HTTPException(
            status_code=upstream_resp.status_code,
            detail=f"Источник аудио вернул HTTP {upstream_resp.status_code}",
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
            await client.aclose()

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
async def save_settings(payload: SettingsPayload) -> SettingsPayload:
    if len(payload.eq_gains) != 10:
        payload.eq_gains = (payload.eq_gains + [0.0] * 10)[:10]
    payload.eq_gains = [max(-12.0, min(12.0, float(g))) for g in payload.eq_gains]
    payload.preamp_db = max(-12.0, min(12.0, float(payload.preamp_db)))
    payload.balance = max(-1.0, min(1.0, float(payload.balance)))
    payload.volume = max(0.0, min(1.0, float(payload.volume)))
    return db.save_settings(payload)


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
            return FileResponse(str(index_file))
        raise HTTPException(status_code=404, detail="Frontend build not found")
