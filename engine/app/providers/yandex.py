from __future__ import annotations

import asyncio
import re
import time
from typing import Any, Optional
from urllib.parse import parse_qs, urlparse

from yandex_music import Client
from yandex_music.exceptions import UnauthorizedError, YandexMusicError
from yandex_music.utils.request import Request as YandexRequest

from ..i18n import tr
from ..models import (
    AccountProfile,
    AlbumDetail,
    AlbumSummary,
    ArtistDetail,
    ArtistSummary,
    LyricLine,
    LyricsResult,
    PlaylistDetail,
    PlaylistSummary,
    PlaylistTrack,
    StreamInfo,
    Track,
)
from ..proxy_config import proxy_manager
from .base import MusicProvider, ProviderError

YANDEX_OAUTH_CLIENT_ID = "23cabbbdc6cd418abb4b39c32c41195d"
YANDEX_OAUTH_URL = (
    f"https://oauth.yandex.ru/authorize?response_type=token&client_id={YANDEX_OAUTH_CLIENT_ID}"
)


def extract_yandex_token(raw: str) -> str:
    """Accepts either a raw OAuth token or the full redirect URL containing #access_token=..."""
    cleaned = raw.strip()
    if "access_token=" in cleaned:
        parsed = urlparse(cleaned)
        for source in (parsed.fragment, parsed.query):
            params = parse_qs(source)
            if "access_token" in params and params["access_token"]:
                return params["access_token"][0].strip()
        m = re.search(r"access_token=([^&\s]+)", cleaned)
        if m:
            return m.group(1).strip()
    return cleaned


def _format_cover(uri: Optional[str], size: str = "400x400") -> Optional[str]:
    if not uri:
        return None
    if uri.startswith("http"):
        return uri.replace("%%", size)
    return f"https://{uri.replace('%%', size)}"


def _extract_playlist_cover(pl: Any) -> Optional[str]:
    cover = getattr(pl, "cover", None)
    if cover is None:
        return None
    uri = getattr(cover, "uri", None)
    if uri:
        return _format_cover(uri)
    items_uri = getattr(cover, "items_uri", None)
    if items_uri:
        return _format_cover(items_uri[0])
    return None


def _parse_lrc(lrc_text: str) -> list[LyricLine]:
    pattern = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")
    lines: list[LyricLine] = []
    for raw_line in lrc_text.splitlines():
        matches = list(pattern.finditer(raw_line))
        if not matches:
            continue
        text = pattern.sub("", raw_line).strip()
        if not text:
            continue
        for m in matches:
            mins = int(m.group(1))
            secs = int(m.group(2))
            frac = m.group(3) or "0"
            ms = int(frac.ljust(3, "0")[:3])
            lines.append(LyricLine(time_ms=(mins * 60 + secs) * 1000 + ms, text=text))
    lines.sort(key=lambda l: l.time_ms)
    return lines


def _map_track(t: Any) -> Track:
    artists = [a.name for a in (getattr(t, "artists", None) or []) if getattr(a, "name", None)]
    albums = getattr(t, "albums", None) or []
    album_title = albums[0].title if albums and getattr(albums[0], "title", None) else None
    cover_uri = getattr(t, "cover_uri", None)
    if not cover_uri and albums:
        cover_uri = getattr(albums[0], "cover_uri", None)
    track_id = str(getattr(t, "id", ""))
    album_id = str(albums[0].id) if albums and getattr(albums[0], "id", None) else None
    ext_url = (
        f"https://music.yandex.ru/album/{album_id}/track/{track_id}"
        if album_id and track_id
        else f"https://music.yandex.ru/track/{track_id}"
    )
    extra: dict[str, Any] = {}
    if album_id:
        extra["album_id"] = album_id
    version = getattr(t, "version", None)
    if version:
        extra["version"] = str(version)
    has_lyrics: Optional[bool] = None
    has_sync_lyrics: Optional[bool] = None
    li = getattr(t, "lyrics_info", None)
    if li is not None:
        sync_flag = bool(getattr(li, "has_available_sync_lyrics", False))
        text_flag = bool(getattr(li, "has_available_text_lyrics", False))
        has_sync_lyrics = sync_flag
        has_lyrics = sync_flag or text_flag
    return Track(
        provider="yandex",
        track_id=track_id,
        title=getattr(t, "title", None) or tr("Без названия", "Untitled"),
        artists=artists,
        album=album_title,
        duration_ms=int(getattr(t, "duration_ms", 0) or 0),
        artwork_url=_format_cover(cover_uri),
        external_url=ext_url,
        explicit=(getattr(t, "content_warning", None) == "explicit"),
        available=bool(getattr(t, "available", True)),
        has_lyrics=has_lyrics,
        has_sync_lyrics=has_sync_lyrics,
        extra=extra,
    )


def _map_artist_summary(a: Any) -> ArtistSummary:
    cover = getattr(a, "cover", None)
    cover_uri = getattr(cover, "uri", None) if cover else getattr(a, "og_image", None)
    counts = getattr(a, "counts", None)
    likes = getattr(counts, "likes", None) if counts else getattr(a, "likes_count", None)
    return ArtistSummary(
        provider="yandex",
        artist_id=str(getattr(a, "id", "")),
        name=getattr(a, "name", None) or tr("Без имени", "Unknown artist"),
        avatar_url=_format_cover(cover_uri, "400x400"),
        genres=list(getattr(a, "genres", None) or []),
        likes_count=int(likes) if likes is not None else None,
    )


def _map_album_summary(al: Any) -> AlbumSummary:
    cover_uri = getattr(al, "cover_uri", None) or getattr(al, "og_image", None)
    return AlbumSummary(
        provider="yandex",
        album_id=str(getattr(al, "id", "")),
        title=getattr(al, "title", None) or tr("Без названия", "Untitled"),
        year=getattr(al, "year", None),
        cover_url=_format_cover(cover_uri, "400x400"),
        track_count=int(getattr(al, "track_count", 0) or 0),
        album_type=getattr(al, "type", None),
    )


class YandexMusicProvider(MusicProvider):
    id = "yandex"
    name = "Яндекс Музыка"
    supports_auth = True
    supports_playlists = True
    supports_playlist_write = True
    supports_import = True
    supports_lyrics = True
    description = "Аккаунт, «Мне нравится», плейлисты, прямой поток (до 320 kbps) и тексты LRC."

    def __init__(self, token: Optional[str] = None) -> None:
        self._token: Optional[str] = token
        self._client: Optional[Client] = None
        self._anon_client: Optional[Client] = None
        self._profile: Optional[AccountProfile] = None
        self._stream_cache: dict[str, tuple[float, StreamInfo]] = {}

    def set_token(self, token: Optional[str]) -> None:
        self._token = token
        self._client = None
        self._profile = None
        self._stream_cache.clear()

    def is_connected(self) -> bool:
        return bool(self._token)

    def _build_client(self, token: Optional[str] = None) -> Client:
        proxy = proxy_manager.get_for("yandex")
        req = YandexRequest(proxy_url=proxy) if proxy else None
        return Client(token, request=req).init() if token else Client(request=req).init()

    def reset_clients(self) -> None:
        self._client = None
        self._anon_client = None
        self._stream_cache.clear()

    def _get_auth_client_sync(self) -> Client:
        if not self._token:
            raise ProviderError(
                tr("Аккаунт Яндекс Музыки не подключён. Подключите токен во вкладке «Аккаунты».", "Yandex Music account is not connected. Add a token in Accounts."), 401
            )
        if self._client is None:
            try:
                client = self._build_client(self._token)
            except UnauthorizedError as exc:
                raise ProviderError(tr("Токен Яндекс Музыки недействителен или истёк.", "Yandex Music token is invalid or expired."), 401) from exc
            except YandexMusicError as exc:
                raise ProviderError(tr(f"Ошибка подключения к Яндекс Музыке: {exc}", f"Yandex Music connection error: {exc}"), 502) from exc
            self._client = client
        return self._client

    def _get_read_client_sync(self) -> Client:
        if self._token:
            return self._get_auth_client_sync()
        if self._anon_client is None:
            self._anon_client = self._build_client()
        return self._anon_client

    async def verify_and_connect(self, raw_token: str) -> tuple[str, AccountProfile]:
        token = extract_yandex_token(raw_token)
        if len(token) < 10:
            raise ProviderError(tr("Токен слишком короткий. Вставьте OAuth-токен или ссылку редиректа.", "Token is too short. Paste an OAuth token or redirect URL."), 400)

        def _verify() -> AccountProfile:
            try:
                client = Client(token).init()
            except UnauthorizedError as exc:
                raise ProviderError(tr("Яндекс отклонил токен: неверный или устаревший.", "Yandex rejected the token: invalid or expired."), 401) from exc
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось связаться с Яндекс Музыкой: {exc}", f"Could not reach Yandex Music: {exc}"), 502) from exc

            me = client.me
            account = getattr(me, "account", None)
            plus = getattr(me, "plus", None)
            has_plus = bool(getattr(plus, "has_plus", False)) if plus else False
            avatar_url = None
            if hasattr(me, "account") and account:
                login = getattr(account, "login", None) or ""
                full_name = getattr(account, "full_name", None) or getattr(account, "display_name", None) or login
                uid = str(getattr(account, "uid", ""))
            else:
                login = ""
                full_name = tr("Пользователь Яндекса", "Yandex User")
                uid = ""
            self._token = token
            self._client = client
            self._profile = AccountProfile(
                provider="yandex",
                connected=True,
                user_id=uid,
                username=login,
                display_name=full_name,
                avatar_url=avatar_url,
                has_subscription=has_plus,
                subscription_label=tr("Яндекс Плюс активен", "Yandex Plus active") if has_plus else tr("Без Плюса (возможны превью 30с)", "No Plus (30s previews possible)"),
            )
            return self._profile

        profile = await asyncio.to_thread(_verify)
        return token, profile

    async def get_account_profile(self) -> Optional[AccountProfile]:
        if not self._token:
            return AccountProfile(provider="yandex", connected=False)
        if self._profile is not None:
            return self._profile
        try:
            _, profile = await self.verify_and_connect(self._token)
            return profile
        except ProviderError as exc:
            return AccountProfile(provider="yandex", connected=False, error=exc.message)

    async def search(self, query: str, limit: int = 20, offset: int = 0) -> list[Track]:
        tracks, _ = await self.search_full(query, limit=limit, offset=offset)
        return tracks

    async def search_full(
        self, query: str, limit: int = 20, offset: int = 0
    ) -> tuple[list[Track], list[ArtistSummary]]:
        def _run() -> tuple[list[Track], list[ArtistSummary]]:
            try:
                client = self._get_read_client_sync()
                per_page = 20
                page = max(0, offset // per_page)
                skip = offset % per_page
                search_type = "all" if page == 0 else "track"
                res = client.search(query, type_=search_type, page=page)
                if not res:
                    return [], []
                raw_tracks = getattr(getattr(res, "tracks", None), "results", None) or []
                tracks_items = raw_tracks[skip : skip + limit]
                artists_items = (
                    (getattr(getattr(res, "artists", None), "results", None) or [])[:6]
                    if page == 0
                    else []
                )
                return [_map_track(t) for t in tracks_items], [_map_artist_summary(a) for a in artists_items]
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(tr(f"Ошибка поиска в Яндекс Музыке: {exc}", f"Yandex Music search error: {exc}"), 502) from exc

        return await asyncio.to_thread(_run)

    async def suggest(self, part: str) -> dict[str, Any]:
        def _run() -> dict[str, Any]:
            try:
                client = self._get_read_client_sync()
                sg = client.search_suggest(part)
                if not sg:
                    return {"suggestions": [], "artists": [], "best_track": None}
                suggestions = [str(s) for s in (getattr(sg, "suggestions", None) or []) if s][:8]
                artists: list[ArtistSummary] = []
                best_track: Optional[Track] = None
                best = getattr(sg, "best", None)
                if best:
                    btype = getattr(best, "type", None)
                    bres = getattr(best, "result", None)
                    if btype == "artist" and bres:
                        artists.append(_map_artist_summary(bres))
                    elif btype == "track" and bres:
                        best_track = _map_track(bres)
                return {"suggestions": suggestions, "artists": artists, "best_track": best_track}
            except Exception:
                return {"suggestions": [], "artists": [], "best_track": None}

        return await asyncio.to_thread(_run)

    async def get_artist_detail(self, artist_id: str) -> ArtistDetail:
        def _run() -> ArtistDetail:
            try:
                client = self._get_read_client_sync()
                info = client.artists_brief_info(artist_id)
                if not info or not getattr(info, "artist", None):
                    raise ProviderError(tr("Артист не найден в Яндекс Музыке.", "Artist not found on Yandex Music."), 404)
                base = _map_artist_summary(info.artist)
                popular = [_map_track(t) for t in (getattr(info, "popular_tracks", None) or [])[:60]]
                albums = [_map_album_summary(a) for a in (getattr(info, "albums", None) or [])[:24]]
                # Include singles/also_albums if main albums few
                if len(albums) < 12:
                    seen_ids = {al.album_id for al in albums}
                    for a in (getattr(info, "also_albums", None) or [])[:12]:
                        mapped = _map_album_summary(a)
                        if mapped.album_id not in seen_ids:
                            albums.append(mapped)

                # Build chronological recent tracks from the artist's newest releases
                recent: list[Track] = []
                seen_recent: set[str] = set()
                candidate_releases = list(getattr(info, "last_releases", None) or [])
                if not candidate_releases:
                    candidate_releases = list(getattr(info, "albums", None) or [])
                candidate_releases.sort(
                    key=lambda al: (
                        str(getattr(al, "release_date", None) or ""),
                        int(getattr(al, "year", None) or 0),
                    ),
                    reverse=True,
                )
                for rel in candidate_releases[:5]:
                    rel_id = getattr(rel, "id", None)
                    if not rel_id:
                        continue
                    rel_date_raw = str(getattr(rel, "release_date", None) or "")[:10]
                    rel_year = getattr(rel, "year", None)
                    rel_date = rel_date_raw if rel_date_raw else (str(rel_year) if rel_year else "")
                    try:
                        full_al = client.albums_with_tracks(rel_id)
                        if not rel_date:
                            fa_date = str(getattr(full_al, "release_date", None) or "")[:10]
                            fa_year = getattr(full_al, "year", None)
                            rel_date = fa_date if fa_date else (str(fa_year) if fa_year else "")
                        for vol in getattr(full_al, "volumes", None) or []:
                            for t in vol or []:
                                mt = _map_track(t)
                                if mt.track_id not in seen_recent:
                                    if rel_date:
                                        mt.extra["release_date"] = rel_date
                                    seen_recent.add(mt.track_id)
                                    recent.append(mt)
                                if len(recent) >= 25:
                                    break
                            if len(recent) >= 25:
                                break
                    except Exception:
                        continue
                    if len(recent) >= 25:
                        break
                if not recent:
                    try:
                        at = client.artists_tracks(artist_id, page=0, page_size=25)
                        for t in (getattr(at, "tracks", None) or [])[:25]:
                            mt = _map_track(t)
                            if mt.track_id not in seen_recent:
                                seen_recent.add(mt.track_id)
                                recent.append(mt)
                    except Exception:
                        pass

                similar = [_map_artist_summary(a) for a in (getattr(info, "similar_artists", None) or [])[:10]]
                desc = None
                bio = getattr(info.artist, "description", None)
                if bio:
                    desc = getattr(bio, "text", None) if hasattr(bio, "text") else str(bio)
                return ArtistDetail(
                    **base.model_dump(),
                    description=desc,
                    popular_tracks=popular,
                    recent_tracks=recent,
                    albums=albums,
                    similar_artists=similar,
                )
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось загрузить карточку артиста: {exc}", f"Could not load artist profile: {exc}"), 502) from exc

        return await asyncio.to_thread(_run)

    async def get_artist_tracks(
        self, artist_id: str, kind: str = "popular", offset: int = 0, limit: int = 30
    ) -> dict[str, Any]:
        def _run() -> dict[str, Any]:
            try:
                client = self._get_read_client_sync()
                if kind == "recent":
                    album_page_size = 20
                    album_page = offset // album_page_size
                    in_page_idx = offset % album_page_size
                    al_res = client.artists_direct_albums(
                        artist_id, page=album_page, page_size=album_page_size, sort_by="year"
                    )
                    all_al = list(getattr(al_res, "albums", None) or [])
                    pager = getattr(al_res, "pager", None)
                    total_albums = int(getattr(pager, "total", 0) or 0) if pager else len(all_al)

                    # Sort albums within page by release_date/year descending
                    all_al.sort(
                        key=lambda al: (
                            str(getattr(al, "release_date", None) or ""),
                            int(getattr(al, "year", None) or 0),
                        ),
                        reverse=True,
                    )

                    slice_al = all_al[in_page_idx:]
                    tracks: list[Track] = []
                    seen: set[str] = set()
                    consumed = 0
                    for rel in slice_al:
                        consumed += 1
                        rel_id = getattr(rel, "id", None)
                        if not rel_id:
                            continue
                        rel_date_raw = str(getattr(rel, "release_date", None) or "")[:10]
                        rel_year = getattr(rel, "year", None)
                        rel_date = rel_date_raw if rel_date_raw else (str(rel_year) if rel_year else "")
                        try:
                            full_al = client.albums_with_tracks(rel_id)
                            if not rel_date:
                                fa_date = str(getattr(full_al, "release_date", None) or "")[:10]
                                fa_year = getattr(full_al, "year", None)
                                rel_date = fa_date if fa_date else (str(fa_year) if fa_year else "")
                            for vol in getattr(full_al, "volumes", None) or []:
                                for t in vol or []:
                                    mt = _map_track(t)
                                    if mt.track_id not in seen:
                                        if rel_date:
                                            mt.extra["release_date"] = rel_date
                                        seen.add(mt.track_id)
                                        tracks.append(mt)
                        except Exception:
                            continue
                        if len(tracks) >= limit or consumed >= 6:
                            break

                    next_offset = offset + consumed
                    has_more = next_offset < total_albums and consumed > 0
                    return {
                        "tracks": tracks,
                        "offset": offset,
                        "next_offset": next_offset,
                        "has_more": has_more,
                        "total": None,
                    }

                # Popular / full catalog ordered with brief_info.popular_tracks on top
                page_size = max(10, min(limit, 50))
                page = offset // page_size
                tracks = []
                seen: set[str] = set()
                if offset == 0:
                    try:
                        info = client.artists_brief_info(artist_id)
                        for t in getattr(info, "popular_tracks", None) or []:
                            mt = _map_track(t)
                            if mt.track_id not in seen:
                                seen.add(mt.track_id)
                                tracks.append(mt)
                    except Exception:
                        pass

                at = client.artists_tracks(artist_id, page=page, page_size=page_size)
                raw_items = list(getattr(at, "tracks", None) or [])
                pager = getattr(at, "pager", None)
                total = int(getattr(pager, "total", 0) or 0) if pager else None
                for t in raw_items:
                    mt = _map_track(t)
                    if mt.track_id not in seen:
                        seen.add(mt.track_id)
                        tracks.append(mt)

                next_offset = offset + page_size
                has_more = (
                    next_offset < total
                    if total is not None
                    else len(raw_items) >= page_size
                )
                return {
                    "tracks": tracks,
                    "offset": offset,
                    "next_offset": next_offset,
                    "has_more": has_more,
                    "total": total,
                }
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось загрузить треки артиста: {exc}", f"Could not load artist tracks: {exc}"), 502) from exc

        return await asyncio.to_thread(_run)

    async def get_album_detail(self, album_id: str) -> AlbumDetail:
        def _run() -> AlbumDetail:
            try:
                client = self._get_read_client_sync()
                al = client.albums_with_tracks(album_id)
                if not al:
                    raise ProviderError(tr("Альбом не найден.", "Album not found."), 404)
                base = _map_album_summary(al)
                artists = [a.name for a in (getattr(al, "artists", None) or []) if getattr(a, "name", None)]
                tracks: list[Track] = []
                for vol in getattr(al, "volumes", None) or []:
                    for t in vol or []:
                        tracks.append(_map_track(t))
                return AlbumDetail(**base.model_dump(), artists=artists, tracks=tracks)
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось загрузить альбом: {exc}", f"Could not load album: {exc}"), 502) from exc

        return await asyncio.to_thread(_run)

    async def get_track(self, track_id: str) -> Optional[Track]:
        def _run() -> Optional[Track]:
            client = self._get_read_client_sync()
            res = client.tracks([track_id])
            return _map_track(res[0]) if res else None

        return await asyncio.to_thread(_run)

    async def get_stream_info(self, track_id: str, quality: str = "high") -> StreamInfo:
        cache_key = f"{track_id}:{quality}"
        cached = self._stream_cache.get(cache_key)
        if cached and (time.time() - cached[0]) < 480:
            return cached[1]

        def _run() -> StreamInfo:
            client = self._get_read_client_sync()
            # Fast path: skip extra client.tracks([id]) call and fetch direct link ONLY for the chosen bitrate
            try:
                infos = client.tracks_download_info(track_id, get_direct_links=False)
            except UnauthorizedError as exc:
                raise ProviderError(
                    tr("Для воспроизведения этого трека нужен подключённый аккаунт Яндекс Музыки.", "Playing this track requires a connected Yandex Music account."), 401
                ) from exc
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось получить аудиопоток Яндекса: {exc}", f"Could not get Yandex audio stream: {exc}"), 502) from exc

            valid = [i for i in (infos or []) if getattr(i, "download_info_url", None) or getattr(i, "direct_link", None)]
            if not valid:
                raise ProviderError(
                    tr("Яндекс не вернул ссылку на аудио (возможно, трек недоступен в регионе или нужен Плюс).", "Yandex did not return an audio URL (track may be unavailable in your region or require Plus)."),
                    403,
                )

            def _score(info: Any) -> tuple[int, int]:
                codec = (getattr(info, "codec", "") or "").lower()
                bitrate = int(getattr(info, "bitrate_in_kbps", 0) or 0)
                is_preview = 1 if getattr(info, "preview", False) else 0
                if quality == "low":
                    return (-is_preview, -abs(bitrate - 128))
                if quality == "medium":
                    return (-is_preview, -abs(bitrate - 192))
                # Prefer non-preview highest bitrate mp3/aac
                codec_bonus = 1 if codec in ("mp3", "aac", "mp4") else 0
                return (-is_preview, bitrate * 10 + codec_bonus)

            best = max(valid, key=_score)
            direct_url = getattr(best, "direct_link", None)
            if not direct_url:
                try:
                    direct_url = best.get_direct_link()
                except Exception as exc:
                    raise ProviderError(tr(f"Не удалось получить прямую ссылку Яндекса: {exc}", f"Could not get direct Yandex link: {exc}"), 502) from exc
            if not direct_url:
                raise ProviderError(
                    tr("Яндекс не вернул прямую ссылку на аудио (возможно, трек недоступен в регионе или нужен Плюс).", "Yandex did not return a direct audio URL (track may be unavailable in your region or require Plus)."),
                    403,
                )

            codec = (getattr(best, "codec", "mp3") or "mp3").lower()
            mime = "audio/mpeg" if "mp3" in codec else "audio/mp4" if codec in ("aac", "mp4", "m4a") else "audio/mpeg"
            return StreamInfo(
                url=direct_url,
                mime_type=mime,
                is_hls=False,
                bitrate_kbps=int(getattr(best, "bitrate_in_kbps", 0) or 0) or None,
                codec=codec,
                duration_ms=None,
                is_preview=bool(getattr(best, "preview", False)),
            )

        info = await asyncio.to_thread(_run)
        self._stream_cache[cache_key] = (time.time(), info)
        return info

    async def get_user_playlists(self) -> list[PlaylistSummary]:
        def _run() -> list[PlaylistSummary]:
            client = self._get_auth_client_sync()
            summaries: list[PlaylistSummary] = []

            # Virtual "Мне нравится"
            try:
                likes = client.users_likes_tracks()
                like_count = len(getattr(likes, "tracks", None) or []) if likes else 0
                summaries.append(
                    PlaylistSummary(
                        id="liked",
                        name=tr("Мне нравится", "Liked Tracks"),
                        description=tr("Любимые треки из вашего аккаунта Яндекс Музыки", "Liked tracks from your Yandex Music account"),
                        track_count=like_count,
                        provider="yandex",
                        source_playlist_id="liked",
                        is_virtual=True,
                        owner=getattr(getattr(client.me, "account", None), "login", None),
                    )
                )
            except Exception:
                pass

            # User created playlists
            user_playlists = client.users_playlists_list() or []
            for pl in user_playlists:
                owner = getattr(pl, "owner", None)
                owner_login = getattr(owner, "login", None) if owner else None
                owner_uid = getattr(owner, "uid", None) if owner else None
                kind = str(getattr(pl, "kind", ""))
                pid = f"{owner_uid}:{kind}" if owner_uid else kind
                summaries.append(
                    PlaylistSummary(
                        id=pid,
                        name=getattr(pl, "title", None) or tr(f"Плейлист {kind}", f"Playlist {kind}"),
                        description=getattr(pl, "description", None),
                        cover_url=_extract_playlist_cover(pl),
                        track_count=int(getattr(pl, "track_count", 0) or 0),
                        provider="yandex",
                        source_playlist_id=pid,
                        owner=owner_login,
                    )
                )
            return summaries

        return await asyncio.to_thread(_run)

    async def get_playlist_detail(self, playlist_id: str) -> PlaylistDetail:
        def _run() -> PlaylistDetail:
            client = self._get_auth_client_sync()

            if playlist_id == "liked":
                likes = client.users_likes_tracks()
                short_tracks = (getattr(likes, "tracks", None) or []) if likes else []
                # Fetch up to 200 tracks in chunks for fast UI response
                ids = [str(st.id) for st in short_tracks[:200] if getattr(st, "id", None)]
                full_tracks = client.tracks(ids) if ids else []
                mapped = [
                    PlaylistTrack(**_map_track(t).model_dump(), position=i)
                    for i, t in enumerate(full_tracks)
                ]
                return PlaylistDetail(
                    id="liked",
                    name=tr("Мне нравится", "Liked Tracks"),
                    description=tr("Любимые треки Яндекс Музыки", "Yandex Music Liked Tracks"),
                    cover_url=mapped[0].artwork_url if mapped else None,
                    track_count=len(mapped),
                    provider="yandex",
                    source_playlist_id="liked",
                    is_virtual=True,
                    tracks=mapped,
                )

            if ":" in playlist_id:
                user_id, kind = playlist_id.split(":", 1)
            else:
                user_id, kind = None, playlist_id

            pl = client.users_playlists(kind, user_id=user_id)
            if isinstance(pl, list):
                pl = pl[0] if pl else None
            if not pl:
                raise ProviderError(tr("Плейлист не найден в Яндекс Музыке.", "Playlist not found on Yandex Music."), 404)

            short_tracks = pl.fetch_tracks() or []
            tracks_list: list[PlaylistTrack] = []
            # Some items already have .track populated; otherwise fetch by id in batch
            need_fetch: list[str] = []
            for st in short_tracks[:300]:
                inner = getattr(st, "track", None)
                if inner is None and getattr(st, "id", None):
                    need_fetch.append(str(st.id))

            fetched_map: dict[str, Any] = {}
            for start in range(0, len(need_fetch), 100):
                chunk = need_fetch[start : start + 100]
                for ft in client.tracks(chunk) or []:
                    fetched_map[str(ft.id)] = ft

            for i, st in enumerate(short_tracks[:300]):
                inner = getattr(st, "track", None) or fetched_map.get(str(getattr(st, "id", "")))
                if inner is None:
                    continue
                tracks_list.append(PlaylistTrack(**_map_track(inner).model_dump(), position=i))

            cover = _extract_playlist_cover(pl) or (tracks_list[0].artwork_url if tracks_list else None)
            return PlaylistDetail(
                id=playlist_id,
                name=getattr(pl, "title", None) or tr(f"Плейлист {kind}", f"Playlist {kind}"),
                description=getattr(pl, "description", None),
                cover_url=cover,
                track_count=len(tracks_list),
                provider="yandex",
                source_playlist_id=playlist_id,
                owner=getattr(getattr(pl, "owner", None), "login", None),
                tracks=tracks_list,
            )

        return await asyncio.to_thread(_run)

    def _parse_owned_playlist_id(self, client: Client, playlist_id: str) -> tuple[Optional[str], str]:
        if ":" in playlist_id:
            uid, kind = playlist_id.split(":", 1)
        else:
            uid, kind = None, playlist_id
        me_uid = str(getattr(getattr(client.me, "account", None), "uid", "") or "")
        if uid and me_uid and uid != me_uid:
            raise ProviderError(tr("Можно редактировать только собственные плейлисты Яндекс Музыки.", "You can only edit your own Yandex Music playlists."), 403)
        return (uid or me_uid or None), kind

    async def create_playlist(self, title: str) -> PlaylistSummary:
        clean = title.strip()
        if not clean:
            raise ProviderError(tr("Введите название плейлиста.", "Enter a playlist name."), 400)

        def _run() -> PlaylistSummary:
            client = self._get_auth_client_sync()
            try:
                pl = client.users_playlists_create(clean, visibility="private")
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось создать плейлист в Яндекс Музыке: {exc}", f"Could not create Yandex Music playlist: {exc}"), 502) from exc
            if not pl:
                raise ProviderError(tr("Яндекс Музыка не вернула созданный плейлист.", "Yandex Music did not return the created playlist."), 502)
            me_uid = str(getattr(getattr(client.me, "account", None), "uid", "") or "")
            uid = str(getattr(getattr(pl, "owner", None), "uid", None) or me_uid)
            kind = str(getattr(pl, "kind", ""))
            full_id = f"{uid}:{kind}" if uid else kind
            return PlaylistSummary(
                id=full_id,
                name=getattr(pl, "title", None) or clean,
                description=getattr(pl, "description", None),
                cover_url=_extract_playlist_cover(pl),
                track_count=int(getattr(pl, "track_count", 0) or 0),
                provider="yandex",
                source_playlist_id=full_id,
                owner=getattr(getattr(client.me, "account", None), "login", None),
            )

        return await asyncio.to_thread(_run)

    async def rename_playlist(self, playlist_id: str, new_name: str) -> PlaylistDetail:
        clean = new_name.strip()
        if not clean:
            raise ProviderError(tr("Название плейлиста не может быть пустым.", "Playlist name cannot be empty."), 400)
        if playlist_id == "liked":
            raise ProviderError(tr("Нельзя переименовать плейлист «Мне нравится».", "Cannot rename the Liked Tracks playlist."), 400)

        def _run() -> None:
            client = self._get_auth_client_sync()
            uid, kind = self._parse_owned_playlist_id(client, playlist_id)
            try:
                client.users_playlists_name(kind, clean, user_id=uid)
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось переименовать плейлист в Яндекс Музыке: {exc}", f"Could not rename Yandex Music playlist: {exc}"), 502) from exc

        await asyncio.to_thread(_run)
        return await self.get_playlist_detail(playlist_id)

    async def delete_playlist(self, playlist_id: str) -> bool:
        if playlist_id == "liked":
            raise ProviderError(tr("Нельзя удалить системный плейлист «Мне нравится».", "Cannot delete the system Liked Tracks playlist."), 400)

        def _run() -> bool:
            client = self._get_auth_client_sync()
            uid, kind = self._parse_owned_playlist_id(client, playlist_id)
            try:
                return bool(client.users_playlists_delete(kind, user_id=uid))
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось удалить плейлист в Яндекс Музыке: {exc}", f"Could not delete Yandex Music playlist: {exc}"), 502) from exc

        return await asyncio.to_thread(_run)

    async def add_track_to_playlist(self, playlist_id: str, track: Track) -> PlaylistDetail:
        def _run() -> None:
            client = self._get_auth_client_sync()
            tid = str(track.track_id).strip()
            if not tid:
                raise ProviderError(tr("Некорректный ID трека.", "Invalid track ID."), 400)

            if playlist_id == "liked":
                try:
                    client.users_likes_tracks_add([tid])
                except Exception as exc:
                    raise ProviderError(tr(f"Не удалось добавить трек в «Мне нравится»: {exc}", f"Could not add track to Liked Tracks: {exc}"), 502) from exc
                return

            uid, kind = self._parse_owned_playlist_id(client, playlist_id)
            album_id = str(track.extra.get("album_id") or "").strip() if track.extra else ""
            if not album_id:
                try:
                    fetched = client.tracks([tid])
                    if fetched and getattr(fetched[0], "albums", None):
                        album_id = str(getattr(fetched[0].albums[0], "id", "") or "")
                except Exception:
                    pass
            if not album_id:
                raise ProviderError(tr("Не удалось определить album_id трека для Яндекс Музыки.", "Could not determine album_id for Yandex Music track."), 400)

            pl = client.users_playlists(kind, user_id=uid)
            if isinstance(pl, list):
                pl = pl[0] if pl else None
            if not pl:
                raise ProviderError(tr("Плейлист не найден в Яндекс Музыке.", "Playlist not found on Yandex Music."), 404)
            rev = int(getattr(pl, "revision", 1) or 1)
            try:
                client.users_playlists_insert_track(
                    kind, track_id=tid, album_id=album_id, at=0, revision=rev, user_id=uid
                )
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось добавить трек в плейлист Яндекса: {exc}", f"Could not add track to Yandex playlist: {exc}"), 502) from exc

        await asyncio.to_thread(_run)
        return await self.get_playlist_detail(playlist_id)

    async def remove_track_from_playlist(
        self, playlist_id: str, track_id: str, position: Optional[int] = None
    ) -> PlaylistDetail:
        def _run() -> None:
            client = self._get_auth_client_sync()
            tid = str(track_id).strip()
            if playlist_id == "liked":
                try:
                    client.users_likes_tracks_remove([tid])
                except Exception as exc:
                    raise ProviderError(tr(f"Не удалось убрать трек из «Мне нравится»: {exc}", f"Could not remove track from Liked Tracks: {exc}"), 502) from exc
                return

            uid, kind = self._parse_owned_playlist_id(client, playlist_id)
            pl = client.users_playlists(kind, user_id=uid)
            if isinstance(pl, list):
                pl = pl[0] if pl else None
            if not pl:
                raise ProviderError(tr("Плейлист не найден в Яндекс Музыке.", "Playlist not found on Yandex Music."), 404)

            short_tracks = list(getattr(pl, "tracks", None) or [])
            idx: Optional[int] = None
            if position is not None and 0 <= position < len(short_tracks):
                if str(getattr(short_tracks[position], "id", "")) == tid:
                    idx = position
            if idx is None:
                for i, st in enumerate(short_tracks):
                    if str(getattr(st, "id", "")) == tid:
                        idx = i
                        break
            if idx is None:
                raise ProviderError(tr("Трек не найден в этом плейлисте Яндекс Музыки.", "Track not found in this Yandex Music playlist."), 404)

            rev = int(getattr(pl, "revision", 1) or 1)
            try:
                client.users_playlists_delete_track(
                    kind, from_=idx, to=idx + 1, revision=rev, user_id=uid
                )
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось удалить трек из плейлиста Яндекса: {exc}", f"Could not remove track from Yandex playlist: {exc}"), 502) from exc

        await asyncio.to_thread(_run)
        return await self.get_playlist_detail(playlist_id)

    async def get_lyrics(self, track_id: str) -> Optional[LyricsResult]:
        def _run() -> Optional[LyricsResult]:
            try:
                client = self._get_read_client_sync()
                tracks = client.tracks([track_id])
                if not tracks:
                    return None
                track = tracks[0]
                try:
                    tl = track.get_lyrics(format="LRC")
                    if tl:
                        text = tl.fetch_lyrics()
                        if text:
                            lines = _parse_lrc(text)
                            if lines:
                                return LyricsResult(
                                    found=True,
                                    synced=True,
                                    source=tr("Яндекс Музыка", "Yandex Music"),
                                    source_id="yandex",
                                    plain_lyrics="\n".join(l.text for l in lines),
                                    lines=lines,
                                )
                except Exception:
                    pass

                # Fallback to supplement plain lyrics
                try:
                    supp = track.get_supplement()
                    if supp and getattr(supp, "lyrics", None) and supp.lyrics.full_lyrics:
                        plain = supp.lyrics.full_lyrics
                        return LyricsResult(
                            found=True,
                            synced=False,
                            source=tr("Яндекс Музыка", "Yandex Music"),
                            source_id="yandex",
                            plain_lyrics=plain,
                            lines=[],
                        )
                except Exception:
                    pass
                return None
            except Exception:
                return None

        return await asyncio.to_thread(_run)

    async def search_track_id_for_lyrics(
        self,
        title: str,
        artist: str,
        duration_ms: int = 0,
    ) -> Optional[str]:
        """Find best matching Yandex track_id for cross-platform lyrics lookup."""
        query = f"{artist} {title}".strip()
        if not query:
            return None

        def _norm(s: str) -> set[str]:
            import re
            return set(re.findall(r"[a-zа-яё0-9]+", (s or "").lower()))

        diff_words = {
            "ii", "iii", "iv", "v", "vi", "pt", "part", "remix", "rmx", "vip",
            "slowed", "reverb", "sped", "acoustic", "live", "instrumental",
            "karaoke", "demo", "edit", "rework", "cover", "version", "ver",
        }

        def _sensitive(tokens: set[str]) -> set[str]:
            return {t for t in tokens if t.isdigit() or t in diff_words}

        target_t = _norm(title)
        target_t_sens = _sensitive(target_t)
        target_a = _norm(artist)

        def _run() -> Optional[str]:
            try:
                client = self._get_read_client_sync()
                res = client.search(query, type_="track")
                tracks_obj = getattr(res, "tracks", None)
                items = getattr(tracks_obj, "results", None) or []
                best_id: Optional[str] = None
                best_score = -1.0
                for item in items[:10]:
                    cand_title = getattr(item, "title", "") or ""
                    cand_artists = " ".join(
                        getattr(a, "name", "") or "" for a in (getattr(item, "artists", None) or [])
                    )
                    ct = _norm(cand_title)
                    ca = _norm(cand_artists)
                    if not target_t or not ct:
                        continue
                    if _sensitive(ct) != target_t_sens:
                        continue
                    t_overlap = len(target_t & ct) / max(1, len(target_t))
                    t_precision = len(target_t & ct) / max(1, len(ct))
                    if t_overlap < 0.8 or t_precision < 0.75:
                        continue
                    a_overlap = len(target_a & ca) / max(1, len(target_a)) if target_a else 0.0
                    dur = getattr(item, "duration_ms", 0) or 0
                    dur_diff = abs(dur - duration_ms) if (duration_ms > 0 and dur > 0) else 0
                    if dur_diff > 12000:
                        continue
                    dur_close = duration_ms > 0 and dur > 0 and dur_diff <= 6000
                    if target_a and a_overlap == 0 and not (t_overlap >= 1.0 and t_precision >= 1.0 and dur_close):
                        continue
                    score = t_overlap * 2.2 + t_precision * 1.4 + a_overlap * 1.8
                    if duration_ms > 0 and dur > 0:
                        diff_s = dur_diff / 1000.0
                        score += max(0.0, 1.2 - diff_s / 10.0)
                    if score > best_score:
                        best_score = score
                        tid = getattr(item, "id", None)
                        if tid is not None:
                            best_id = str(tid)
                return best_id
            except Exception:
                return None

        return await asyncio.to_thread(_run)

    async def batch_check_lyrics_availability(self, track_ids: list[str]) -> dict[str, dict[str, bool]]:
        """Batch-query Yandex lyrics_info for up to 50 track IDs in a single API call."""
        ids = [str(tid) for tid in track_ids if tid][:50]
        if not ids:
            return {}

        def _run() -> dict[str, dict[str, bool]]:
            out: dict[str, dict[str, bool]] = {}
            try:
                client = self._get_read_client_sync()
                tracks = client.tracks(ids)
                for t in tracks or []:
                    tid = str(getattr(t, "id", "") or "")
                    if not tid:
                        continue
                    li = getattr(t, "lyrics_info", None)
                    if li is None:
                        continue
                    sync_flag = bool(getattr(li, "has_available_sync_lyrics", False))
                    text_flag = bool(getattr(li, "has_available_text_lyrics", False))
                    out[tid] = {
                        "has_lyrics": sync_flag or text_flag,
                        "has_sync_lyrics": sync_flag,
                    }
            except Exception:
                pass
            return out

        return await asyncio.to_thread(_run)

    def matches_playlist_url(self, url: str) -> bool:
        return "music.yandex." in url and "/playlists/" in url

    async def import_playlist_from_url(self, url: str) -> PlaylistDetail:
        # Format: https://music.yandex.ru/users/<login>/playlists/<kind>
        m = re.search(r"music\.yandex\.[^/]+/users/([^/]+)/playlists/(\d+)", url)
        if m:
            owner, kind = m.group(1), m.group(2)
            return await self.get_playlist_detail(f"{owner}:{kind}")
        # New UUID format: https://music.yandex.ru/playlists/<uuid>
        m_uuid = re.search(r"music\.yandex\.[^/]+/playlists/([A-Za-z0-9._-]+)", url)
        if m_uuid:
            uuid_str = m_uuid.group(1)

            def _fetch_by_uuid() -> PlaylistDetail:
                client = self._get_read_client_sync()
                pl = client.playlists_by_ids([uuid_str]) if hasattr(client, "playlists_by_ids") else None
                if pl:
                    obj = pl[0]
                    owner_uid = getattr(getattr(obj, "owner", None), "uid", None)
                    kind = getattr(obj, "kind", None)
                    if owner_uid and kind:
                        return obj
                raise ProviderError(
                    tr("Импорт по новой UUID-ссылке Яндекс Музыки пока требует ссылку формата /users/<login>/playlists/<kind>.", "Importing from a new Yandex Music UUID link requires /users/<login>/playlists/<kind> format for now."),
                    400,
                )

            obj = await asyncio.to_thread(_fetch_by_uuid)
            owner_uid = getattr(getattr(obj, "owner", None), "uid", None)
            kind = getattr(obj, "kind", None)
            return await self.get_playlist_detail(f"{owner_uid}:{kind}")

        raise ProviderError(tr("Не удалось распознать ссылку на плейлист Яндекс Музыки.", "Could not recognize Yandex Music playlist link."), 400)

    async def get_recommendations(
        self,
        limit: int = 20,
        last_track_id: Optional[str] = None,
        seed_query: Optional[str] = None,
    ) -> tuple[list[Track], Optional[str]]:
        def _run() -> tuple[list[Track], Optional[str]]:
            if self._token:
                client = self._get_auth_client_sync()
                tracks: list[Track] = []
                batch_id: Optional[str] = None
                seen: set[str] = set()
                cursor_id = last_track_id
                # Rotor returns ~5 tracks per call, so fetch up to 2–3 batches for a full stream
                for _ in range(3):
                    try:
                        res = client.rotor_station_tracks("user:onyourwave", queue=cursor_id)
                    except Exception as exc:
                        if tracks:
                            break
                        raise ProviderError(tr(f"Не удалось запустить «Мою волну»: {exc}", f"Could not start My Wave: {exc}"), 502) from exc
                    if not res:
                        break
                    if getattr(res, "batch_id", None):
                        batch_id = str(res.batch_id)
                    seq = getattr(res, "sequence", None) or []
                    if not seq:
                        break
                    for item in seq:
                        tr = getattr(item, "track", None)
                        if not tr:
                            continue
                        mt = _map_track(tr)
                        if mt.track_id not in seen:
                            seen.add(mt.track_id)
                            tracks.append(mt)
                            cursor_id = mt.track_id
                    if len(tracks) >= limit:
                        break
                if tracks:
                    return tracks[:limit], batch_id

            # Anonymous fallback: Yandex Music chart
            try:
                client = self._get_read_client_sync()
                ch = client.chart("russia")
                chart_obj = getattr(ch, "chart", None)
                items = getattr(chart_obj, "tracks", None) or []
                mapped = [_map_track(it.track) for it in items[:limit] if getattr(it, "track", None)]
                return mapped, None
            except Exception as exc:
                raise ProviderError(tr(f"Не удалось загрузить рекомендации Яндекс Музыки: {exc}", f"Could not load Yandex Music recommendations: {exc}"), 502) from exc

        return await asyncio.to_thread(_run)

    async def send_wave_feedback(
        self,
        track_id: str,
        event: str,
        batch_id: Optional[str] = None,
        played_seconds: float = 0.0,
    ) -> bool:
        if not self._token or not track_id:
            return False

        def _run() -> bool:
            try:
                client = self._get_auth_client_sync()
                if event == "started":
                    return bool(
                        client.rotor_station_feedback_track_started(
                            "user:onyourwave", track_id, batch_id=batch_id
                        )
                    )
                if event == "skip":
                    return bool(
                        client.rotor_station_feedback_skip(
                            "user:onyourwave",
                            track_id,
                            total_played_seconds=max(0.0, played_seconds),
                            batch_id=batch_id,
                        )
                    )
                if event == "finished":
                    return bool(
                        client.rotor_station_feedback_track_finished(
                            "user:onyourwave",
                            track_id,
                            total_played_seconds=max(0.0, played_seconds),
                            batch_id=batch_id,
                        )
                    )
            except Exception:
                return False
            return False

        return await asyncio.to_thread(_run)
