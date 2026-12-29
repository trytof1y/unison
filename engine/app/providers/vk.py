from __future__ import annotations

import json
import re
import time
from typing import Any, Optional
from urllib.parse import parse_qs, urlparse

import httpx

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

VK_API_BASE = "https://api.vk.com/method"
VK_API_VERSION = "5.131"
# Standard mobile audio-compatible User-Agent used by open-source VK audio clients
DEFAULT_VK_UA = "KateMobileAndroid/56 lite-460 (Android 4.4.2; SDK 19; x86; unknown Android SDK built for x86; en)"
VK_OAUTH_URL = (
    "https://oauth.vk.com/authorize?client_id=2685278&scope=audio,offline&"
    "redirect_uri=https://oauth.vk.com/blank.html&display=page&response_type=token&v=5.131"
)


def extract_vk_token(raw: str) -> str:
    cleaned = raw.strip()
    if "access_token=" in cleaned:
        parsed = urlparse(cleaned)
        for src in (parsed.fragment, parsed.query):
            params = parse_qs(src)
            if "access_token" in params and params["access_token"]:
                return params["access_token"][0].strip()
        m = re.search(r"access_token=([^&\s]+)", cleaned)
        if m:
            return m.group(1).strip()
    return cleaned


def _extract_vk_cover(item: dict[str, Any]) -> Optional[str]:
    album = item.get("album") or {}
    thumb = album.get("thumb") or item.get("thumb") or {}
    for key in ("photo_600", "photo_300", "photo_270", "photo_135", "photo_68"):
        if thumb.get(key):
            return str(thumb[key])
    return None


def _map_vk_track(item: dict[str, Any]) -> Optional[Track]:
    if not item or item.get("id") is None or item.get("owner_id") is None:
        return None
    owner_id = item["owner_id"]
    aid = item["id"]
    access_key = item.get("access_key") or ""
    track_id = f"{owner_id}_{aid}" + (f"_{access_key}" if access_key else "")
    artist = str(item.get("artist") or "").strip()
    artists = [a.strip() for a in artist.split(",") if a.strip()] if artist else []
    extra: dict[str, Any] = {}
    if item.get("url"):
        extra["direct_url"] = str(item["url"])
    return Track(
        provider="vk",
        track_id=track_id,
        title=str(item.get("title") or tr("Без названия", "Untitled")),
        artists=artists,
        album=(item.get("album") or {}).get("title"),
        duration_ms=int(item.get("duration") or 0) * 1000,
        artwork_url=_extract_vk_cover(item),
        external_url=f"https://vk.com/audio{owner_id}_{aid}",
        explicit=bool(item.get("is_explicit")),
        available=bool(item.get("url") or not item.get("content_restricted")),
        extra=extra,
    )


class VkMusicProvider(MusicProvider):
    id = "vk"
    name = "VK Музыка"
    supports_auth = True
    supports_playlists = True
    supports_import = False
    supports_lyrics = False
    description = "Изолированный плагин: токен VK (scope audio), «Моя музыка», плейлисты и HLS/MP3 потоки."

    def __init__(self, credentials_json: Optional[str] = None) -> None:
        self._token: Optional[str] = None
        self._user_agent: str = DEFAULT_VK_UA
        self._profile: Optional[AccountProfile] = None
        self._stream_cache: dict[str, tuple[float, StreamInfo]] = {}
        if credentials_json:
            self.load_credentials(credentials_json)

    def load_credentials(self, raw: str) -> None:
        try:
            data = json.loads(raw)
            if isinstance(data, dict):
                self._token = data.get("token")
                self._user_agent = data.get("user_agent") or DEFAULT_VK_UA
                self._profile = None
                return
        except Exception:
            pass
        self._token = raw.strip() or None
        self._profile = None

    def dump_credentials(self) -> str:
        return json.dumps({"token": self._token, "user_agent": self._user_agent}, ensure_ascii=False)

    def clear(self) -> None:
        self._token = None
        self._profile = None

    def is_connected(self) -> bool:
        return bool(self._token)

    async def _call(self, method: str, params: dict[str, Any]) -> Any:
        if not self._token:
            raise ProviderError(tr("Аккаунт VK Музыки не подключён.", "VK Music account is not connected."), 401)
        payload = {**params, "access_token": self._token, "v": VK_API_VERSION}
        headers = {"User-Agent": self._user_agent}
        try:
            async with proxy_manager.async_client("vk", timeout=15.0, headers=headers) as client:
                resp = await client.post(f"{VK_API_BASE}/{method}", data=payload)
        except httpx.RequestError as exc:
            raise ProviderError(tr(f"Нет связи с VK API: {exc.__class__.__name__}", f"Cannot reach VK API: {exc.__class__.__name__}"), 502) from exc

        data = resp.json()
        if "error" in data:
            err = data["error"]
            code = err.get("error_code")
            msg = err.get("error_msg", tr("Ошибка VK API", "VK API error"))
            if code == 5:
                raise ProviderError(tr("Токен VK недействителен или истёк.", "VK token is invalid or expired."), 401)
            if code == 9:
                raise ProviderError(
                    tr("Лимит запросов VK (код 9: слишком много попыток). Подождите позже или проверьте, не идёт ли VK через общий прокси/VPN.", "VK rate limit (code 9: too many requests). Try again later or check if VK is routed through a shared proxy/VPN."),
                    429,
                )
            if code == 14:
                raise ProviderError(tr("VK запросил капчу — повторите попытку чуть позже.", "VK requested a captcha — try again later."), 429)
            if code == 2222:
                raise ProviderError(
                    tr("Исчерпана квота VK API (код 2222) для публичного приложения Kate Mobile. Это ограничение на стороне VK (или текущего VPN/прокси IP) — попробуйте позже или отключите прокси для VK.", "VK API quota exceeded (code 2222) for Kate Mobile public app. This is a VK-side limit (or proxy/VPN IP) — try later or disable proxy for VK."),
                    429,
                )
            if code in (15, 201, 203):
                raise ProviderError(
                    tr("У этого токена нет доступа к аудио VK (нужен токен со scope audio).", "This token has no VK audio access (needs audio scope)."), 403
                )
            if code == 25:
                raise ProviderError(tr("VK отклонил аудио-метод для этого типа токена.", "VK rejected the audio method for this token type."), 403)
            raise ProviderError(f"VK API ({code}): {msg}", 502)
        return data.get("response")

    async def verify_and_connect(
        self, raw_token: str, user_agent: Optional[str] = None
    ) -> tuple[str, AccountProfile]:
        token = extract_vk_token(raw_token)
        if len(token) < 20:
            raise ProviderError(tr("Токен VK слишком короткий. Вставьте ссылку редиректа или токен.", "VK token is too short. Paste the redirect URL or token."), 400)
        self._token = token
        self._user_agent = (user_agent or "").strip() or DEFAULT_VK_UA
        users = await self._call("users.get", {"fields": "photo_200,screen_name"})
        if not users:
            raise ProviderError(tr("VK не вернул профиль пользователя.", "VK did not return a user profile."), 502)
        u = users[0]
        full_name = f"{u.get('first_name', '')} {u.get('last_name', '')}".strip() or "VK User"

        # Quick check whether audio scope actually works
        audio_label = tr("Доступ к аудио активен", "Audio access active")
        has_audio = True
        try:
            cnt = await self._call("audio.getCount", {"owner_id": u["id"]})
            audio_label = tr(f"Аудио доступно ({cnt} треков)", f"Audio available ({cnt} tracks)")
        except ProviderError as exc:
            has_audio = False
            audio_label = exc.message

        profile = AccountProfile(
            provider="vk",
            connected=True,
            user_id=str(u["id"]),
            username=u.get("screen_name") or f"id{u['id']}",
            display_name=full_name,
            avatar_url=u.get("photo_200"),
            has_subscription=has_audio,
            subscription_label=audio_label,
        )
        self._profile = profile
        return self.dump_credentials(), profile

    async def get_account_profile(self) -> Optional[AccountProfile]:
        if not self._token:
            return AccountProfile(provider="vk", connected=False)
        if self._profile is not None:
            return self._profile
        try:
            _, prof = await self.verify_and_connect(self._token, self._user_agent)
            return prof
        except ProviderError as exc:
            return AccountProfile(provider="vk", connected=False, error=exc.message)

    async def search(self, query: str, limit: int = 20, offset: int = 0) -> list[Track]:
        if not self._token:
            raise ProviderError(tr("Подключите аккаунт VK Музыки для поиска.", "Connect your VK Music account to search."), 401)
        res = await self._call(
            "audio.search",
            {"q": query, "count": min(limit, 50), "offset": offset, "sort": 2},
        )
        items = (res or {}).get("items") or []
        return [t for raw in items if (t := _map_vk_track(raw)) is not None]

    async def get_user_playlists(self) -> list[PlaylistSummary]:
        prof = await self.get_account_profile()
        owner_id = prof.user_id if prof else None
        if not owner_id:
            raise ProviderError(tr("Не удалось определить ID пользователя VK.", "Could not determine VK user ID."), 401)
        summaries: list[PlaylistSummary] = []
        try:
            cnt = await self._call("audio.getCount", {"owner_id": owner_id})
            summaries.append(
                PlaylistSummary(
                    id="my_music",
                    name=tr("Моя музыка", "My Music"),
                    description=tr("Аудиозаписи из вашего профиля VK", "Audio tracks from your VK profile"),
                    track_count=int(cnt or 0),
                    provider="vk",
                    source_playlist_id="my_music",
                    is_virtual=True,
                )
            )
        except ProviderError:
            pass

        try:
            res = await self._call("audio.getPlaylists", {"owner_id": owner_id, "count": 50})
            for pl in (res or {}).get("items") or []:
                pid = f"{pl['owner_id']}_{pl['id']}"
                if pl.get("access_key"):
                    pid += f"_{pl['access_key']}"
                photo = pl.get("photo") or {}
                cover = photo.get("photo_600") or photo.get("photo_300") or photo.get("photo_270")
                summaries.append(
                    PlaylistSummary(
                        id=pid,
                        name=str(pl.get("title") or tr("Плейлист VK", "VK Playlist")),
                        description=pl.get("description"),
                        cover_url=cover,
                        track_count=int(pl.get("count") or 0),
                        provider="vk",
                        source_playlist_id=pid,
                    )
                )
        except ProviderError:
            pass
        return summaries

    async def get_playlist_detail(self, playlist_id: str) -> PlaylistDetail:
        prof = await self.get_account_profile()
        owner_id = prof.user_id if prof else None
        if playlist_id == "my_music":
            res = await self._call("audio.get", {"owner_id": owner_id, "count": 200})
            items = (res or {}).get("items") or []
            tracks = [
                PlaylistTrack(**t.model_dump(), position=i)
                for i, raw in enumerate(items)
                if (t := _map_vk_track(raw)) is not None
            ]
            return PlaylistDetail(
                id="my_music",
                name=tr("Моя музыка", "My Music"),
                description=tr("Аудиозаписи VK", "VK Audio"),
                cover_url=tracks[0].artwork_url if tracks else None,
                track_count=len(tracks),
                provider="vk",
                source_playlist_id="my_music",
                is_virtual=True,
                tracks=tracks,
            )

        parts = playlist_id.split("_")
        pl_owner = parts[0]
        pl_id = parts[1] if len(parts) > 1 else ""
        access_key = parts[2] if len(parts) > 2 else ""
        params: dict[str, Any] = {"owner_id": pl_owner, "album_id": pl_id, "count": 200}
        if access_key:
            params["access_key"] = access_key
        res = await self._call("audio.get", params)
        items = (res or {}).get("items") or []
        tracks = [
            PlaylistTrack(**t.model_dump(), position=i)
            for i, raw in enumerate(items)
            if (t := _map_vk_track(raw)) is not None
        ]
        return PlaylistDetail(
            id=playlist_id,
            name=tr(f"Плейлист VK #{pl_id}", f"VK Playlist #{pl_id}"),
            cover_url=tracks[0].artwork_url if tracks else None,
            track_count=len(tracks),
            provider="vk",
            source_playlist_id=playlist_id,
            tracks=tracks,
        )

    async def get_stream_info(self, track_id: str, quality: str = "high") -> StreamInfo:
        cache_key = f"{track_id}:{quality}"
        cached = self._stream_cache.get(cache_key)
        if cached and (time.time() - cached[0]) < 300:
            return cached[1]
        parts = track_id.split("_")
        if len(parts) < 2:
            raise ProviderError(tr("Неверный идентификатор трека VK.", "Invalid VK track ID."), 400)
        audios_param = track_id
        res = await self._call("audio.getById", {"audios": audios_param})
        if not res:
            raise ProviderError(tr("VK не вернул ссылку на аудиофайл.", "VK did not return an audio URL."), 404)
        url = str(res[0].get("url") or "")
        if not url:
            raise ProviderError(tr("Этот трек VK ограничен или недоступен для воспроизведения.", "This VK track is restricted or unavailable for playback."), 403)
        is_hls = ".m3u8" in url
        info = StreamInfo(
            url=url,
            headers={"User-Agent": self._user_agent},
            mime_type="audio/mpeg",
            is_hls=is_hls,
            duration_ms=int(res[0].get("duration") or 0) * 1000 or None,
        )
        self._stream_cache[cache_key] = (time.time(), info)
        return info

    async def get_recommendations(
        self,
        limit: int = 20,
        last_track_id: Optional[str] = None,
        seed_query: Optional[str] = None,
    ) -> tuple[list[Track], Optional[str]]:
        if not self._token:
            raise ProviderError(tr("Подключите аккаунт VK Музыки для VK Микса.", "Connect your VK Music account for VK Mix."), 401)
        params: dict[str, Any] = {"count": min(max(limit, 10), 50), "shuffle": 1}
        if last_track_id and "_" in last_track_id:
            params["target_audio"] = last_track_id
        res = await self._call("audio.getRecommendations", params)
        items = (res or {}).get("items") or []
        tracks = [t for raw in items if (t := _map_vk_track(raw)) is not None]
        if not tracks:
            raise ProviderError(tr("VK не вернул рекомендации для этого аккаунта.", "VK did not return recommendations for this account."), 404)
        return tracks[:limit], None
