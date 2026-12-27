from __future__ import annotations

import asyncio
import time
from typing import Any, Optional

import yt_dlp

from ..models import PlaylistDetail, PlaylistTrack, StreamInfo, Track
from .base import MusicProvider, ProviderError


def _clean_artists(entry: dict[str, Any]) -> list[str]:
    artist = entry.get("artist") or entry.get("uploader") or entry.get("channel")
    if not artist:
        return []
    if isinstance(artist, list):
        return [str(a) for a in artist if a]
    return [str(artist).replace(" - Topic", "").strip()]


def _best_thumb(entry: dict[str, Any]) -> Optional[str]:
    if entry.get("thumbnail"):
        return str(entry["thumbnail"])
    thumbs = entry.get("thumbnails") or []
    if thumbs:
        return str(thumbs[-1].get("url"))
    return None


def _base_ydl_opts() -> dict[str, Any]:
    return {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "ignoreerrors": True,
        "nocheckcertificate": True,
        "extract_flat": False,
        "socket_timeout": 15,
    }


def _select_audio_format(info: dict[str, Any], quality: str = "high") -> StreamInfo:
    formats = info.get("formats") or []
    audio_formats = [
        f
        for f in formats
        if f.get("url")
        and f.get("acodec") not in (None, "none")
        and f.get("vcodec") in (None, "none")
    ]
    if not audio_formats:
        # Fallback to any format with audio
        audio_formats = [f for f in formats if f.get("url") and f.get("acodec") not in (None, "none")]
    if not audio_formats and info.get("url"):
        return StreamInfo(
            url=info["url"],
            headers=info.get("http_headers") or {},
            mime_type="audio/mpeg",
            is_hls=".m3u8" in info["url"],
            duration_ms=int((info.get("duration") or 0) * 1000) or None,
        )
    if not audio_formats:
        raise ProviderError("Не найден аудиопоток для этого трека.", 404)

    def _score(f: dict[str, Any]) -> tuple[int, float]:
        proto = (f.get("protocol") or "").lower()
        ext = (f.get("ext") or "").lower()
        abr = float(f.get("abr") or f.get("tbr") or 0.0)
        is_direct = 1 if "m3u8" not in proto and "dash" not in proto else 0
        # Prefer direct progressive MP3/M4A/WEBM for clean browser Range seeking
        ext_bonus = 3 if ext == "mp3" else 2 if ext == "m4a" else 1 if ext in ("webm", "opus") else 0
        if quality == "low":
            return (is_direct, -abs(abr - 96) + ext_bonus)
        if quality == "medium":
            return (is_direct, -abs(abr - 160) + ext_bonus)
        return (is_direct, abr + ext_bonus * 10)

    best = max(audio_formats, key=_score)
    ext = (best.get("ext") or "mp3").lower()
    proto = (best.get("protocol") or "").lower()
    is_hls = "m3u8" in proto or ".m3u8" in (best.get("url") or "")
    mime = {
        "mp3": "audio/mpeg",
        "m4a": "audio/mp4",
        "mp4": "audio/mp4",
        "webm": "audio/webm",
        "opus": "audio/ogg",
        "ogg": "audio/ogg",
    }.get(ext, "audio/mpeg")
    return StreamInfo(
        url=best["url"],
        headers=best.get("http_headers") or info.get("http_headers") or {},
        mime_type=mime,
        is_hls=is_hls,
        bitrate_kbps=int(best.get("abr") or 0) or None,
        codec=best.get("acodec"),
        duration_ms=int((info.get("duration") or 0) * 1000) or None,
    )


class _BaseYtDlpProvider(MusicProvider):
    search_prefix: str = "ytsearch"
    supports_auth = False
    supports_playlists = False
    supports_import = True
    supports_lyrics = False

    def __init__(self) -> None:
        self._stream_cache: dict[str, tuple[float, StreamInfo]] = {}

    def _entry_to_track(self, entry: dict[str, Any]) -> Track:
        tid = str(entry.get("id") or "")
        return Track(
            provider=self.id,
            track_id=tid,
            title=str(entry.get("title") or "Без названия"),
            artists=_clean_artists(entry),
            album=entry.get("album"),
            duration_ms=int((entry.get("duration") or 0) * 1000),
            artwork_url=_best_thumb(entry),
            external_url=entry.get("webpage_url") or entry.get("url"),
        )

    def _build_watch_url(self, track_id: str) -> str:
        return track_id

    async def search(self, query: str, limit: int = 12) -> list[Track]:
        def _run() -> list[Track]:
            opts = {**_base_ydl_opts(), "extract_flat": "in_playlist"}
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    info = ydl.extract_info(f"{self.search_prefix}{limit}:{query}", download=False)
                entries = (info or {}).get("entries") or []
                results: list[Track] = []
                for entry in entries:
                    if not entry or not entry.get("id"):
                        continue
                    # For SoundCloud flat entries keep webpage URL as extra fallback
                    t = self._entry_to_track(entry)
                    if entry.get("url") and str(entry["url"]).startswith("http"):
                        t.extra["source_url"] = str(entry["url"])
                        if not t.external_url:
                            t.external_url = str(entry["url"])
                    results.append(t)
                    if len(results) >= limit:
                        break
                return results
            except Exception as exc:
                raise ProviderError(f"Ошибка поиска в {self.name}: {exc}", 502) from exc

        return await asyncio.to_thread(_run)

    async def get_stream_info(self, track_id: str, quality: str = "high") -> StreamInfo:
        cache_key = f"{track_id}:{quality}"
        cached = self._stream_cache.get(cache_key)
        if cached and (time.time() - cached[0]) < 180:
            return cached[1]

        url = self._build_watch_url(track_id)

        def _run() -> StreamInfo:
            opts = {**_base_ydl_opts(), "format": "bestaudio/best"}
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    info = ydl.extract_info(url, download=False)
                if not info:
                    raise ProviderError(f"{self.name}: трек не найден.", 404)
                return _select_audio_format(info, quality=quality)
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(f"Не удалось получить поток из {self.name}: {exc}", 502) from exc

        stream = await asyncio.to_thread(_run)
        self._stream_cache[cache_key] = (time.time(), stream)
        return stream

    async def import_playlist_from_url(self, url: str) -> PlaylistDetail:
        def _run() -> PlaylistDetail:
            opts = {**_base_ydl_opts(), "extract_flat": "in_playlist"}
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    info = ydl.extract_info(url, download=False)
                if not info:
                    raise ProviderError("Не удалось прочитать плейлист по ссылке.", 404)
                entries = [e for e in (info.get("entries") or []) if e and e.get("id")]
                tracks: list[PlaylistTrack] = []
                for idx, entry in enumerate(entries[:200]):
                    t = self._entry_to_track(entry)
                    if entry.get("url") and str(entry["url"]).startswith("http"):
                        t.extra["source_url"] = str(entry["url"])
                    tracks.append(PlaylistTrack(**t.model_dump(), position=idx))
                return PlaylistDetail(
                    id=str(info.get("id") or "imported"),
                    name=str(info.get("title") or f"Импорт из {self.name}"),
                    description=info.get("description"),
                    cover_url=_best_thumb(info) or (tracks[0].artwork_url if tracks else None),
                    track_count=len(tracks),
                    provider=self.id,
                    source_playlist_id=url,
                    tracks=tracks,
                )
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(f"Ошибка импорта плейлиста из {self.name}: {exc}", 502) from exc

        return await asyncio.to_thread(_run)


class YouTubeProvider(_BaseYtDlpProvider):
    id = "youtube"
    name = "YouTube / YT Music"
    search_prefix = "ytsearch"
    description = "Открытый поиск и прямые аудиопотоки через yt-dlp без ключа."

    def _build_watch_url(self, track_id: str) -> str:
        if track_id.startswith("http"):
            return track_id
        return f"https://www.youtube.com/watch?v={track_id}"

    def matches_playlist_url(self, url: str) -> bool:
        return ("youtube.com" in url or "youtu.be" in url) and "list=" in url


class SoundCloudProvider(_BaseYtDlpProvider):
    id = "soundcloud"
    name = "SoundCloud"
    search_prefix = "scsearch"
    description = "Открытый поиск, инди/электроника и импорт сетов через yt-dlp."

    def _entry_to_track(self, entry: dict[str, Any]) -> Track:
        t = super()._entry_to_track(entry)
        # Keep stable numeric id if possible, and store canonical url for resolving later
        url = entry.get("webpage_url") or entry.get("url")
        if url and str(url).startswith("http"):
            t.extra["source_url"] = str(url)
            t.external_url = str(url)
        return t

    def _build_watch_url(self, track_id: str) -> str:
        if track_id.startswith("http"):
            return track_id
        return f"https://api.soundcloud.com/tracks/{track_id}"

    def matches_playlist_url(self, url: str) -> bool:
        return "soundcloud.com/" in url and "/sets/" in url
