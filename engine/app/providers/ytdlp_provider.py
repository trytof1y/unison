from __future__ import annotations

import asyncio
import json
import os
import re
import tempfile
import time
from typing import Any, Optional

import yt_dlp

from ..i18n import tr
from ..models import (
    AccountProfile,
    PlaylistDetail,
    PlaylistSummary,
    PlaylistTrack,
    StreamInfo,
    Track,
)
from ..proxy_config import proxy_manager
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
        raise ProviderError(tr("Не найден аудиопоток для этого трека.", "No audio stream found for this track."), 404)

    def _score(f: dict[str, Any]) -> tuple[int, float]:
        proto = (f.get("protocol") or "").lower()
        ext = (f.get("ext") or "").lower()
        abr = float(f.get("abr") or f.get("tbr") or 0.0)
        is_direct = 1 if "m3u8" not in proto and "dash" not in proto else 0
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


def _with_temp_cookiefile(cookies_txt: Optional[str]):
    """Context manager writing Netscape cookies temporarily so secrets aren't left on disk."""

    class _Ctx:
        def __init__(self) -> None:
            self.path: Optional[str] = None

        def __enter__(self) -> Optional[str]:
            if cookies_txt and cookies_txt.strip():
                fd, path = tempfile.mkstemp(prefix="unison_ck_", suffix=".txt")
                try:
                    os.write(fd, cookies_txt.encode("utf-8"))
                finally:
                    os.close(fd)
                self.path = path
            return self.path

        def __exit__(self, *_: Any) -> None:
            if self.path and os.path.exists(self.path):
                try:
                    os.remove(self.path)
                except OSError:
                    pass

    return _Ctx()


class _BaseYtDlpProvider(MusicProvider):
    search_prefix: str = "ytsearch"
    supports_auth = True
    supports_playlists = True
    supports_import = True
    supports_lyrics = False

    def __init__(self) -> None:
        self._stream_cache: dict[str, tuple[float, StreamInfo]] = {}
        self._cookies_txt: Optional[str] = None
        self._extra_headers: dict[str, str] = {}

    def _ydl_opts(self, extra: Optional[dict[str, Any]] = None, cookiefile: Optional[str] = None) -> dict[str, Any]:
        opts = _base_ydl_opts()
        proxy = proxy_manager.get_for(self.id)
        if proxy:
            opts["proxy"] = proxy
        if self._extra_headers:
            opts["http_headers"] = dict(self._extra_headers)
        if cookiefile:
            opts["cookiefile"] = cookiefile
        if extra:
            opts.update(extra)
        return opts

    def _entry_to_track(self, entry: dict[str, Any]) -> Track:
        tid = str(entry.get("id") or "")
        return Track(
            provider=self.id,
            track_id=tid,
            title=str(entry.get("title") or tr("Без названия", "Untitled")),
            artists=_clean_artists(entry),
            album=entry.get("album"),
            duration_ms=int((entry.get("duration") or 0) * 1000),
            artwork_url=_best_thumb(entry),
            external_url=entry.get("webpage_url") or entry.get("url"),
        )

    def _build_watch_url(self, track_id: str) -> str:
        return track_id

    async def search(self, query: str, limit: int = 20, offset: int = 0) -> list[Track]:
        def _run() -> list[Track]:
            try:
                fetch_total = min(offset + limit, 100)
                if offset >= fetch_total:
                    return []
                with _with_temp_cookiefile(self._cookies_txt) as ck:
                    opts = self._ydl_opts({"extract_flat": "in_playlist"}, cookiefile=ck)
                    with yt_dlp.YoutubeDL(opts) as ydl:
                        info = ydl.extract_info(f"{self.search_prefix}{fetch_total}:{query}", download=False)
                entries = (info or {}).get("entries") or []
                results: list[Track] = []
                for entry in entries[offset : offset + limit]:
                    if not entry or not entry.get("id"):
                        continue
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
                raise ProviderError(tr(f"Ошибка поиска в {self.name}: {exc}", f"Search error on {self.name}: {exc}"), 502) from exc

        return await asyncio.to_thread(_run)

    async def get_stream_info(self, track_id: str, quality: str = "high") -> StreamInfo:
        cache_key = f"{track_id}:{quality}"
        cached = self._stream_cache.get(cache_key)
        if cached and (time.time() - cached[0]) < 600:
            return cached[1]

        url = self._build_watch_url(track_id)

        def _run() -> StreamInfo:
            try:
                with _with_temp_cookiefile(self._cookies_txt) as ck:
                    opts = self._ydl_opts({"format": "bestaudio/best", "ignoreerrors": False}, cookiefile=ck)
                    with yt_dlp.YoutubeDL(opts) as ydl:
                        info = ydl.extract_info(url, download=False)
                if not info:
                    raise ProviderError(tr(f"{self.name}: трек не найден.", f"{self.name}: track not found."), 404)
                return _select_audio_format(info, quality=quality)
            except ProviderError:
                raise
            except Exception as exc:
                msg = str(exc)
                if "sign in to confirm" in msg.lower() or "not a bot" in msg.lower():
                    raise ProviderError(
                        tr(
                            "YouTube отклонил запрос с текущего прокси (проверка на бота). "
                            "Если YouTube работает через Zapret, выберите в «Настройки → Сеть и прокси» режим «Только SC».",
                            "YouTube rejected the request from this proxy (bot check). "
                            "If YouTube works via Zapret, choose \"SC only\" in Settings → Network & Proxy.",
                        ),
                        502,
                    ) from exc
                raise ProviderError(tr(f"Не удалось получить поток из {self.name}: {exc}", f"Could not get stream from {self.name}: {exc}"), 502) from exc

        stream = await asyncio.to_thread(_run)
        self._stream_cache[cache_key] = (time.time(), stream)
        return stream

    async def import_playlist_from_url(self, url: str) -> PlaylistDetail:
        def _run() -> PlaylistDetail:
            try:
                with _with_temp_cookiefile(self._cookies_txt) as ck:
                    opts = self._ydl_opts({"extract_flat": "in_playlist"}, cookiefile=ck)
                    with yt_dlp.YoutubeDL(opts) as ydl:
                        info = ydl.extract_info(url, download=False)
                if not info:
                    raise ProviderError(tr("Не удалось прочитать плейлист по ссылке.", "Could not read playlist from URL."), 404)
                entries = [e for e in (info.get("entries") or []) if e and e.get("id")]
                tracks: list[PlaylistTrack] = []
                for idx, entry in enumerate(entries[:200]):
                    t = self._entry_to_track(entry)
                    if entry.get("url") and str(entry["url"]).startswith("http"):
                        t.extra["source_url"] = str(entry["url"])
                    tracks.append(PlaylistTrack(**t.model_dump(), position=idx))
                return PlaylistDetail(
                    id=str(info.get("id") or "imported"),
                    name=str(info.get("title") or tr(f"Импорт из {self.name}", f"Imported from {self.name}")),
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
                raise ProviderError(tr(f"Ошибка импорта плейлиста из {self.name}: {exc}", f"Playlist import error from {self.name}: {exc}"), 502) from exc

        return await asyncio.to_thread(_run)


class YouTubeProvider(_BaseYtDlpProvider):
    id = "youtube"
    name = "YouTube / YT Music"
    search_prefix = "ytsearch"
    description = "Открытый поиск без ключа. Можно прикрепить свои плейлисты и cookies.txt для приватных списков."

    def __init__(self, credentials_json: Optional[str] = None) -> None:
        super().__init__()
        self._playlist_urls: list[str] = []
        self._display_name: Optional[str] = None
        if credentials_json:
            self.load_credentials(credentials_json)

    def load_credentials(self, raw: str) -> None:
        try:
            data = json.loads(raw)
            if isinstance(data, dict):
                self._playlist_urls = [str(u).strip() for u in (data.get("playlist_urls") or []) if str(u).strip()]
                self._cookies_txt = data.get("cookies_txt") or None
                self._display_name = data.get("display_name") or None
                self._stream_cache.clear()
        except Exception:
            pass

    def dump_credentials(self) -> str:
        return json.dumps(
            {
                "playlist_urls": self._playlist_urls,
                "cookies_txt": self._cookies_txt,
                "display_name": self._display_name,
            },
            ensure_ascii=False,
        )

    def clear(self) -> None:
        self._playlist_urls = []
        self._cookies_txt = None
        self._display_name = None
        self._stream_cache.clear()

    def is_connected(self) -> bool:
        return bool(self._playlist_urls or self._cookies_txt)

    def connect(
        self, playlist_urls: list[str], cookies_txt: Optional[str], display_name: Optional[str]
    ) -> tuple[str, AccountProfile]:
        cleaned_urls = [u.strip() for u in playlist_urls if u.strip() and ("youtube.com" in u or "youtu.be" in u)]
        cleaned_cookies = cookies_txt.strip() if cookies_txt and cookies_txt.strip() else None
        if not cleaned_urls and not cleaned_cookies:
            raise ProviderError(tr("Добавьте хотя бы одну ссылку на плейлист YouTube/YT Music или cookies.txt.", "Add at least one YouTube/YT Music playlist URL or cookies.txt."), 400)
        self._playlist_urls = cleaned_urls
        self._cookies_txt = cleaned_cookies
        self._display_name = (display_name or "").strip() or tr("Мой YouTube", "My YouTube")
        self._stream_cache.clear()
        label_parts = []
        if cleaned_urls:
            label_parts.append(tr(f"{len(cleaned_urls)} плейлист(ов)", f"{len(cleaned_urls)} playlist(s)"))
        if cleaned_cookies:
            label_parts.append(tr("cookies подключены", "cookies connected"))
        profile = AccountProfile(
            provider="youtube",
            connected=True,
            display_name=self._display_name,
            subscription_label=" • ".join(label_parts),
            has_subscription=bool(cleaned_cookies),
        )
        return self.dump_credentials(), profile

    async def get_account_profile(self) -> Optional[AccountProfile]:
        if not self.is_connected():
            return AccountProfile(provider="youtube", connected=False)
        parts = []
        if self._playlist_urls:
            parts.append(tr(f"{len(self._playlist_urls)} плейлист(ов)", f"{len(self._playlist_urls)} playlist(s)"))
        if self._cookies_txt:
            parts.append(tr("cookies подключены", "cookies connected"))
        return AccountProfile(
            provider="youtube",
            connected=True,
            display_name=self._display_name or tr("Мой YouTube", "My YouTube"),
            subscription_label=" • ".join(parts),
            has_subscription=bool(self._cookies_txt),
        )

    async def get_user_playlists(self) -> list[PlaylistSummary]:
        if not self._playlist_urls:
            return []
        items: list[PlaylistSummary] = []
        for idx, url in enumerate(self._playlist_urls):
            m = re.search(r"list=([A-Za-z0-9_-]+)", url)
            pid = f"url_{idx}"
            label = tr(f"Плейлист YouTube {m.group(1)[:12]}", f"YouTube Playlist {m.group(1)[:12]}") if m else tr(f"Плейлист YouTube #{idx + 1}", f"YouTube Playlist #{idx + 1}")
            items.append(
                PlaylistSummary(
                    id=pid,
                    name=label,
                    description=url,
                    track_count=0,
                    provider="youtube",
                    source_playlist_id=url,
                )
            )
        return items

    async def get_playlist_detail(self, playlist_id: str) -> PlaylistDetail:
        if playlist_id.startswith("url_"):
            idx = int(playlist_id.split("_", 1)[1])
            if 0 <= idx < len(self._playlist_urls):
                detail = await self.import_playlist_from_url(self._playlist_urls[idx])
                detail.id = playlist_id
                return detail
        raise ProviderError(tr("Плейлист YouTube не найден в настройках аккаунта.", "YouTube playlist not found in account settings."), 404)

    def _build_watch_url(self, track_id: str) -> str:
        if track_id.startswith("http"):
            return track_id
        return f"https://www.youtube.com/watch?v={track_id}"

    def matches_playlist_url(self, url: str) -> bool:
        return ("youtube.com" in url or "youtu.be" in url) and "list=" in url

    async def get_recommendations(
        self,
        limit: int = 20,
        last_track_id: Optional[str] = None,
        seed_query: Optional[str] = None,
    ) -> tuple[list[Track], Optional[str]]:
        import random
        q = (seed_query or "popular music hits 2025").strip()
        tracks = await self.search(f"{q} audio", limit=min(limit, 20), offset=0)
        if not tracks:
            tracks = await self.search(q, limit=min(limit, 20), offset=0)
        random.shuffle(tracks)
        return tracks[:limit], None


class SoundCloudProvider(_BaseYtDlpProvider):
    id = "soundcloud"
    name = "SoundCloud"
    search_prefix = "scsearch"
    description = "Открытый поиск без ключа. Можно подключить профиль (ник/ссылку) и/или OAuth-токен для лайков и сетов."

    def __init__(self, credentials_json: Optional[str] = None) -> None:
        super().__init__()
        self._profile_url: Optional[str] = None
        self._oauth_token: Optional[str] = None
        if credentials_json:
            self.load_credentials(credentials_json)

    def load_credentials(self, raw: str) -> None:
        try:
            data = json.loads(raw)
            if isinstance(data, dict):
                self._profile_url = data.get("profile_url") or None
                self._oauth_token = data.get("oauth_token") or None
                self._extra_headers = (
                    {"Authorization": f"OAuth {self._oauth_token}"} if self._oauth_token else {}
                )
                return
        except Exception:
            pass

    def dump_credentials(self) -> str:
        return json.dumps(
            {"profile_url": self._profile_url, "oauth_token": self._oauth_token}, ensure_ascii=False
        )

    def clear(self) -> None:
        self._profile_url = None
        self._oauth_token = None
        self._extra_headers = {}

    def is_connected(self) -> bool:
        return bool(self._profile_url or self._oauth_token)

    def connect(
        self, profile_url: Optional[str], oauth_token: Optional[str]
    ) -> tuple[str, AccountProfile]:
        raw_profile = (profile_url or "").strip()
        if raw_profile and not raw_profile.startswith("http"):
            slug = raw_profile.lstrip("@").strip("/")
            raw_profile = f"https://soundcloud.com/{slug}"
        token = (oauth_token or "").strip() or None
        if not raw_profile and not token:
            raise ProviderError(tr("Укажите ссылку/ник профиля SoundCloud или oauth_token.", "Provide a SoundCloud profile URL/handle or oauth_token."), 400)
        self._profile_url = raw_profile.rstrip("/") if raw_profile else None
        self._oauth_token = token
        self._extra_headers = {"Authorization": f"OAuth {token}"} if token else {}
        username = self._profile_url.split("/")[-1] if self._profile_url else "OAuth"
        profile = AccountProfile(
            provider="soundcloud",
            connected=True,
            username=username,
            display_name=username,
            has_subscription=bool(token),
            subscription_label=tr("Профиль + OAuth", "Profile + OAuth") if token else tr("Публичный профиль (лайки и сеты)", "Public profile (likes & sets)"),
        )
        return self.dump_credentials(), profile

    async def get_account_profile(self) -> Optional[AccountProfile]:
        if not self.is_connected():
            return AccountProfile(provider="soundcloud", connected=False)
        username = self._profile_url.split("/")[-1] if self._profile_url else "OAuth"
        return AccountProfile(
            provider="soundcloud",
            connected=True,
            username=username,
            display_name=username,
            has_subscription=bool(self._oauth_token),
            subscription_label=tr("Профиль + OAuth", "Profile + OAuth") if self._oauth_token else tr("Публичный профиль (лайки и сеты)", "Public profile (likes & sets)"),
        )

    async def get_user_playlists(self) -> list[PlaylistSummary]:
        if not self._profile_url:
            return []
        return [
            PlaylistSummary(
                id="likes",
                name=tr("Лайки SoundCloud", "SoundCloud Likes"),
                description=f"{self._profile_url}/likes",
                track_count=0,
                provider="soundcloud",
                source_playlist_id="likes",
                is_virtual=True,
            ),
            PlaylistSummary(
                id="tracks",
                name=tr("Треки профиля", "Profile Tracks"),
                description=f"{self._profile_url}/tracks",
                track_count=0,
                provider="soundcloud",
                source_playlist_id="tracks",
            ),
        ]

    async def get_playlist_detail(self, playlist_id: str) -> PlaylistDetail:
        if not self._profile_url:
            raise ProviderError(tr("Укажите профиль SoundCloud во вкладке «Аккаунты».", "Set your SoundCloud profile in Accounts."), 400)
        suffix = "likes" if playlist_id == "likes" else "tracks"
        detail = await self.import_playlist_from_url(f"{self._profile_url}/{suffix}")
        detail.id = playlist_id
        detail.name = tr("Лайки SoundCloud", "SoundCloud Likes") if suffix == "likes" else tr("Треки профиля", "Profile Tracks")
        detail.is_virtual = suffix == "likes"
        return detail

    def _entry_to_track(self, entry: dict[str, Any]) -> Track:
        t = super()._entry_to_track(entry)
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
        return "soundcloud.com/" in url and ("/sets/" in url or "/likes" in url)

    async def get_recommendations(
        self,
        limit: int = 20,
        last_track_id: Optional[str] = None,
        seed_query: Optional[str] = None,
    ) -> tuple[list[Track], Optional[str]]:
        import random
        q = (seed_query or "trending music mix").strip()
        tracks = await self.search(f"{q} remix", limit=min(limit, 20), offset=0)
        if not tracks:
            tracks = await self.search(q, limit=min(limit, 20), offset=0)
        random.shuffle(tracks)
        return tracks[:limit], None
