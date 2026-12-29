from __future__ import annotations

import base64
import hashlib
import json
import re
import secrets
import time
from typing import Any, Optional
from urllib.parse import parse_qs, urlencode, urlparse

import httpx

from ..i18n import tr
from ..models import (
    AccountProfile,
    AlbumDetail,
    AlbumSummary,
    ArtistDetail,
    ArtistSummary,
    PlaylistDetail,
    PlaylistSummary,
    PlaylistTrack,
    StreamInfo,
    Track,
)
from ..proxy_config import proxy_manager
from .base import MusicProvider, ProviderError

SPOTIFY_API_BASE = "https://api.spotify.com/v1"
SPOTIFY_AUTH_URL = "https://accounts.spotify.com/authorize"
SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token"
SPOTIFY_SCOPES = (
    "user-read-private user-read-email user-library-read "
    "playlist-read-private playlist-read-collaborative"
)


def _extract_bearer(raw: str) -> str:
    cleaned = raw.strip()
    if "access_token=" in cleaned:
        parsed = urlparse(cleaned)
        for src in (parsed.fragment, parsed.query):
            params = parse_qs(src)
            if "access_token" in params and params["access_token"]:
                return params["access_token"][0].strip()
    return cleaned


def _map_spotify_track(t: dict[str, Any]) -> Optional[Track]:
    if not t or not t.get("id"):
        return None
    artists = [str(a["name"]) for a in (t.get("artists") or []) if a and a.get("name")]
    album = t.get("album") or {}
    images = album.get("images") or []
    artwork = images[0].get("url") if images else None
    ext_ids = t.get("external_ids") or {}
    ext_urls = t.get("external_urls") or {}
    extra: dict[str, Any] = {}
    if album.get("id"):
        extra["album_id"] = str(album["id"])
    return Track(
        provider="spotify",
        track_id=str(t["id"]),
        title=str(t.get("name") or tr("Без названия", "Untitled")),
        artists=artists,
        album=album.get("name"),
        duration_ms=int(t.get("duration_ms") or 0),
        artwork_url=artwork,
        isrc=ext_ids.get("isrc"),
        external_url=ext_urls.get("spotify"),
        explicit=bool(t.get("explicit")),
        available=True,
        extra=extra,
    )


class SpotifyProvider(MusicProvider):
    id = "spotify"
    name = "Spotify"
    supports_auth = True
    supports_playlists = True
    supports_import = True
    supports_lyrics = False
    description = (
        tr(
            "OAuth PKCE / токен: Liked Songs, плейлисты и ISRC-метаданные. "
            "Воспроизведение идёт через авто-матчинг в Яндекс/YouTube (работает наш EQ).",
            "OAuth PKCE / token: Liked Songs, playlists & ISRC metadata. "
            "Playback matches automatically via Yandex/YouTube (with our EQ).",
        )
    )

    def __init__(self, credentials_json: Optional[str] = None, on_credentials_update=None) -> None:
        self._creds: dict[str, Any] = {}
        self._on_update = on_credentials_update
        self._profile: Optional[AccountProfile] = None
        self._pkce_sessions: dict[str, dict[str, Any]] = {}
        if credentials_json:
            self.load_credentials(credentials_json)

    def load_credentials(self, raw: str) -> None:
        try:
            data = json.loads(raw)
            if isinstance(data, dict):
                self._creds = data
                self._profile = None
                return
        except Exception:
            pass
        self._creds = {"access_token": raw.strip()}
        self._profile = None

    def dump_credentials(self) -> str:
        return json.dumps(self._creds, ensure_ascii=False)

    def clear(self) -> None:
        self._creds = {}
        self._profile = None

    def is_connected(self) -> bool:
        return bool(self._creds.get("access_token") or self._creds.get("refresh_token"))

    def start_pkce_flow(self, client_id: str, redirect_uri: str) -> dict[str, str]:
        cid = client_id.strip()
        if len(cid) < 16:
            raise ProviderError(tr("Укажите корректный Spotify Client ID из Developer Dashboard.", "Enter a valid Spotify Client ID from Developer Dashboard."), 400)
        verifier = base64.urlsafe_b64encode(secrets.token_bytes(48)).decode("ascii").rstrip("=")
        challenge = (
            base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest())
            .decode("ascii")
            .rstrip("=")
        )
        state = secrets.token_urlsafe(16)
        self._pkce_sessions[state] = {
            "client_id": cid,
            "code_verifier": verifier,
            "redirect_uri": redirect_uri,
            "created_at": time.time(),
        }
        # Clean old pending states
        now = time.time()
        self._pkce_sessions = {k: v for k, v in self._pkce_sessions.items() if now - v["created_at"] < 900}

        params = {
            "client_id": cid,
            "response_type": "code",
            "redirect_uri": redirect_uri,
            "code_challenge_method": "S256",
            "code_challenge": challenge,
            "state": state,
            "scope": SPOTIFY_SCOPES,
            "show_dialog": "true",
        }
        return {"auth_url": f"{SPOTIFY_AUTH_URL}?{urlencode(params)}", "redirect_uri": redirect_uri, "state": state}

    async def complete_pkce_callback(self, code: str, state: str) -> tuple[str, AccountProfile]:
        session = self._pkce_sessions.pop(state, None)
        if not session:
            raise ProviderError(tr("Сессия входа Spotify устарела или не найдена. Начните подключение заново.", "Spotify sign-in session expired or missing. Please start again."), 400)
        data = {
            "client_id": session["client_id"],
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": session["redirect_uri"],
            "code_verifier": session["code_verifier"],
        }
        async with proxy_manager.async_client("spotify", timeout=15.0) as client:
            resp = await client.post(SPOTIFY_TOKEN_URL, data=data)
        if resp.status_code >= 400:
            raise ProviderError(tr(f"Spotify отклонил обмен кода ({resp.status_code}): {resp.text[:200]}", f"Spotify rejected code exchange ({resp.status_code}): {resp.text[:200]}"), 400)
        tok = resp.json()
        self._creds = {
            "client_id": session["client_id"],
            "access_token": tok["access_token"],
            "refresh_token": tok.get("refresh_token"),
            "expires_at": time.time() + int(tok.get("expires_in", 3600)) - 60,
        }
        self._profile = None
        profile = await self._fetch_profile()
        return self.dump_credentials(), profile

    async def connect_manual_token(self, raw_token: str, client_id: Optional[str] = None) -> tuple[str, AccountProfile]:
        token = _extract_bearer(raw_token)
        if len(token) < 16:
            raise ProviderError(tr("Токен Spotify слишком короткий.", "Spotify token is too short."), 400)
        self._creds = {
            "access_token": token,
            "client_id": (client_id or "").strip() or None,
            "expires_at": time.time() + 3300,
        }
        self._profile = None
        profile = await self._fetch_profile()
        return self.dump_credentials(), profile

    async def _ensure_access_token(self) -> str:
        token = self._creds.get("access_token")
        expires_at = float(self._creds.get("expires_at") or 0)
        refresh = self._creds.get("refresh_token")
        client_id = self._creds.get("client_id")

        if token and (not expires_at or time.time() < expires_at):
            return str(token)

        if refresh and client_id:
            async with proxy_manager.async_client("spotify", timeout=15.0) as client:
                resp = await client.post(
                    SPOTIFY_TOKEN_URL,
                    data={
                        "client_id": client_id,
                        "grant_type": "refresh_token",
                        "refresh_token": refresh,
                    },
                )
            if resp.status_code == 200:
                tok = resp.json()
                self._creds["access_token"] = tok["access_token"]
                if tok.get("refresh_token"):
                    self._creds["refresh_token"] = tok["refresh_token"]
                self._creds["expires_at"] = time.time() + int(tok.get("expires_in", 3600)) - 60
                if self._on_update:
                    self._on_update(self.dump_credentials(), self._profile)
                return str(tok["access_token"])

        if token:
            return str(token)
        raise ProviderError(tr("Аккаунт Spotify не подключён.", "Spotify account is not connected."), 401)

    async def _api_get(self, path_or_url: str, params: Optional[dict[str, Any]] = None) -> dict[str, Any]:
        token = await self._ensure_access_token()
        url = path_or_url if path_or_url.startswith("http") else f"{SPOTIFY_API_BASE}{path_or_url}"
        try:
            async with proxy_manager.async_client("spotify", timeout=15.0) as client:
                resp = await client.get(url, params=params, headers={"Authorization": f"Bearer {token}"})
        except httpx.RequestError as exc:
            raise ProviderError(tr(f"Нет связи со Spotify API: {exc.__class__.__name__}", f"Cannot reach Spotify API: {exc.__class__.__name__}"), 502) from exc

        if resp.status_code == 401:
            raise ProviderError(tr("Токен Spotify истёк или отклонён. Переподключите аккаунт.", "Spotify token expired or rejected. Please reconnect."), 401)
        if resp.status_code == 403:
            raise ProviderError(tr("Недостаточно прав Spotify (проверьте scope/аккаунт в Developer App).", "Insufficient Spotify permissions (check scope/account in Developer App)."), 403)
        if resp.status_code >= 400:
            raise ProviderError(tr(f"Ошибка Spotify API ({resp.status_code}).", f"Spotify API error ({resp.status_code})."), 502)
        return resp.json()

    async def _fetch_profile(self) -> AccountProfile:
        me = await self._api_get("/me")
        images = me.get("images") or []
        product = (me.get("product") or "").lower()
        is_premium = product == "premium"
        profile = AccountProfile(
            provider="spotify",
            connected=True,
            user_id=str(me.get("id") or ""),
            username=me.get("id"),
            display_name=me.get("display_name") or me.get("id") or "Spotify User",
            avatar_url=images[0].get("url") if images else None,
            has_subscription=is_premium,
            subscription_label=tr("Spotify Premium (матчинг в Unison EQ)", "Spotify Premium (matched in Unison EQ)") if is_premium else tr("Spotify Free (матчинг в Unison EQ)", "Spotify Free (matched in Unison EQ)"),
        )
        self._profile = profile
        return profile

    async def get_account_profile(self) -> Optional[AccountProfile]:
        if not self.is_connected():
            return AccountProfile(provider="spotify", connected=False)
        if self._profile is not None:
            return self._profile
        try:
            return await self._fetch_profile()
        except ProviderError as exc:
            return AccountProfile(provider="spotify", connected=False, error=exc.message)

    async def search(self, query: str, limit: int = 20, offset: int = 0) -> list[Track]:
        tracks, _ = await self.search_full(query, limit=limit, offset=offset)
        return tracks

    async def search_full(
        self, query: str, limit: int = 20, offset: int = 0
    ) -> tuple[list[Track], list[ArtistSummary]]:
        if not self.is_connected():
            raise ProviderError(tr("Подключите аккаунт Spotify для поиска в его каталоге.", "Connect your Spotify account to search its catalog."), 401)
        search_type = "track,artist" if offset == 0 else "track"
        data = await self._api_get(
            "/search",
            params={"q": query, "type": search_type, "limit": min(limit, 50), "offset": offset},
        )
        track_items = ((data.get("tracks") or {}).get("items")) or []
        artist_items = (((data.get("artists") or {}).get("items")) or []) if offset == 0 else []
        tracks = [t for raw in track_items if (t := _map_spotify_track(raw)) is not None]
        artists = [
            ArtistSummary(
                provider="spotify",
                artist_id=str(a["id"]),
                name=str(a.get("name") or ""),
                avatar_url=(a.get("images") or [{}])[0].get("url") if a.get("images") else None,
                genres=list(a.get("genres") or [])[:5],
                likes_count=((a.get("followers") or {}).get("total")),
            )
            for a in artist_items[:6]
            if a and a.get("id")
        ]
        return tracks, artists

    async def get_artist_detail(self, artist_id: str) -> ArtistDetail:
        if not self.is_connected():
            raise ProviderError(tr("Подключите Spotify для просмотра карточки артиста.", "Connect Spotify to view artist profiles."), 401)
        import asyncio as _asyncio

        art, top, alb = await _asyncio.gather(
            self._api_get(f"/artists/{artist_id}"),
            self._api_get(f"/artists/{artist_id}/top-tracks"),
            self._api_get(f"/artists/{artist_id}/albums", params={"include_groups": "album,single", "limit": 20}),
        )
        images = art.get("images") or []
        popular = [t for raw in (top.get("tracks") or []) if (t := _map_spotify_track(raw)) is not None]
        raw_albums = sorted(
            [a for a in (alb.get("items") or []) if a and a.get("id")],
            key=lambda a: str(a.get("release_date") or ""),
            reverse=True,
        )
        albums = [
            AlbumSummary(
                provider="spotify",
                album_id=str(a["id"]),
                title=str(a.get("name") or ""),
                year=int(str(a.get("release_date", ""))[:4]) if str(a.get("release_date", ""))[:4].isdigit() else None,
                cover_url=(a.get("images") or [{}])[0].get("url") if a.get("images") else None,
                track_count=int(a.get("total_tracks") or 0),
                album_type=a.get("album_type"),
            )
            for a in raw_albums
        ]

        # Build recent tracks from the newest releases
        recent: list[Track] = []
        seen_recent: set[str] = set()
        if raw_albums:
            chosen_albums = raw_albums[:4]
            top_album_details = await _asyncio.gather(
                *[self.get_album_detail(str(a["id"])) for a in chosen_albums],
                return_exceptions=True,
            )
            for al_raw, det in zip(chosen_albums, top_album_details):
                if isinstance(det, Exception) or not det:
                    continue
                rel_date = str(al_raw.get("release_date") or "")[:10]
                for tr in det.tracks:
                    if tr.track_id not in seen_recent:
                        if rel_date:
                            tr.extra["release_date"] = rel_date
                        seen_recent.add(tr.track_id)
                        recent.append(tr)
                    if len(recent) >= 25:
                        break
                if len(recent) >= 25:
                    break

        return ArtistDetail(
            provider="spotify",
            artist_id=str(art["id"]),
            name=str(art.get("name") or ""),
            avatar_url=images[0].get("url") if images else None,
            genres=list(art.get("genres") or []),
            likes_count=((art.get("followers") or {}).get("total")),
            popular_tracks=popular,
            recent_tracks=recent,
            albums=albums,
        )

    async def get_artist_tracks(
        self, artist_id: str, kind: str = "popular", offset: int = 0, limit: int = 30
    ) -> dict[str, Any]:
        if not self.is_connected():
            raise ProviderError(tr("Подключите Spotify для просмотра треков артиста.", "Connect Spotify to view artist tracks."), 401)
        import asyncio as _asyncio

        tracks: list[Track] = []
        seen: set[str] = set()
        if kind == "popular" and offset == 0:
            top = await self._api_get(f"/artists/{artist_id}/top-tracks")
            for raw in top.get("tracks") or []:
                mt = _map_spotify_track(raw)
                if mt and mt.track_id not in seen:
                    seen.add(mt.track_id)
                    tracks.append(mt)

        album_page_size = 10
        alb = await self._api_get(
            f"/artists/{artist_id}/albums",
            params={"include_groups": "album,single", "limit": album_page_size, "offset": offset},
        )
        raw_albums = sorted(
            [a for a in (alb.get("items") or []) if a and a.get("id")],
            key=lambda a: str(a.get("release_date") or ""),
            reverse=True,
        )
        total_albums = int(alb.get("total") or 0)
        batch = raw_albums[:5]
        details = await _asyncio.gather(
            *[self.get_album_detail(str(a["id"])) for a in batch],
            return_exceptions=True,
        )
        for al_raw, det in zip(batch, details):
            if isinstance(det, Exception) or not det:
                continue
            rel_date = str(al_raw.get("release_date") or "")[:10]
            for tr in det.tracks:
                if tr.track_id not in seen:
                    if rel_date:
                        tr.extra["release_date"] = rel_date
                    seen.add(tr.track_id)
                    tracks.append(tr)

        next_offset = offset + len(batch)
        has_more = next_offset < total_albums and len(batch) > 0
        return {
            "tracks": tracks,
            "offset": offset,
            "next_offset": next_offset,
            "has_more": has_more,
            "total": None,
        }

    async def get_album_detail(self, album_id: str) -> AlbumDetail:
        if not self.is_connected():
            raise ProviderError(tr("Подключите Spotify для просмотра альбома.", "Connect Spotify to view albums."), 401)
        data = await self._api_get(f"/albums/{album_id}")
        images = data.get("images") or []
        cover = images[0].get("url") if images else None
        artists = [str(a.get("name")) for a in (data.get("artists") or []) if a.get("name")]
        tracks: list[Track] = []
        for raw in ((data.get("tracks") or {}).get("items")) or []:
            if not raw or not raw.get("id"):
                continue
            tracks.append(
                Track(
                    provider="spotify",
                    track_id=str(raw["id"]),
                    title=str(raw.get("name") or ""),
                    artists=[str(a.get("name")) for a in (raw.get("artists") or []) if a.get("name")],
                    album=data.get("name"),
                    duration_ms=int(raw.get("duration_ms") or 0),
                    artwork_url=cover,
                    explicit=bool(raw.get("explicit")),
                    extra={"album_id": str(data["id"])},
                )
            )
        rd = str(data.get("release_date") or "")
        return AlbumDetail(
            provider="spotify",
            album_id=str(data["id"]),
            title=str(data.get("name") or ""),
            year=int(rd[:4]) if rd[:4].isdigit() else None,
            cover_url=cover,
            track_count=len(tracks),
            album_type=data.get("album_type"),
            artists=artists,
            tracks=tracks,
        )

    async def get_track(self, track_id: str) -> Optional[Track]:
        if not self.is_connected():
            return None
        try:
            data = await self._api_get(f"/tracks/{track_id}")
            return _map_spotify_track(data)
        except ProviderError:
            return None

    async def get_stream_info(self, track_id: str, quality: str = "high") -> StreamInfo:
        raise ProviderError(tr("Spotify использует DRM — воспроизведение идёт через авто-матчинг прокси.", "Spotify uses DRM — playback routes through the auto-matching proxy."), 400)

    async def get_user_playlists(self) -> list[PlaylistSummary]:
        summaries: list[PlaylistSummary] = []
        try:
            liked = await self._api_get("/me/tracks", params={"limit": 1})
            summaries.append(
                PlaylistSummary(
                    id="liked",
                    name="Liked Songs",
                    description=tr("Любимые треки из вашего аккаунта Spotify", "Liked songs from your Spotify account"),
                    track_count=int(liked.get("total") or 0),
                    provider="spotify",
                    source_playlist_id="liked",
                    is_virtual=True,
                )
            )
        except ProviderError:
            pass

        url: Optional[str] = "/me/playlists?limit=50"
        while url and len(summaries) < 100:
            data = await self._api_get(url)
            for pl in data.get("items") or []:
                if not pl or not pl.get("id"):
                    continue
                images = pl.get("images") or []
                owner = (pl.get("owner") or {}).get("display_name") or (pl.get("owner") or {}).get("id")
                summaries.append(
                    PlaylistSummary(
                        id=str(pl["id"]),
                        name=str(pl.get("name") or tr("Плейлист Spotify", "Spotify Playlist")),
                        description=pl.get("description"),
                        cover_url=images[0].get("url") if images else None,
                        track_count=int(((pl.get("tracks") or {}).get("total")) or 0),
                        provider="spotify",
                        source_playlist_id=str(pl["id"]),
                        owner=owner,
                    )
                )
            url = data.get("next")
        return summaries

    async def get_playlist_detail(self, playlist_id: str) -> PlaylistDetail:
        tracks: list[PlaylistTrack] = []
        if playlist_id == "liked":
            url: Optional[str] = "/me/tracks?limit=50"
            while url and len(tracks) < 200:
                data = await self._api_get(url)
                for item in data.get("items") or []:
                    t = _map_spotify_track((item or {}).get("track"))
                    if t:
                        tracks.append(PlaylistTrack(**t.model_dump(), position=len(tracks)))
                url = data.get("next")
            return PlaylistDetail(
                id="liked",
                name="Liked Songs",
                description=tr("Любимые треки Spotify", "Spotify Liked Songs"),
                cover_url=tracks[0].artwork_url if tracks else None,
                track_count=len(tracks),
                provider="spotify",
                source_playlist_id="liked",
                is_virtual=True,
                tracks=tracks,
            )

        pl = await self._api_get(f"/playlists/{playlist_id}")
        url = f"/playlists/{playlist_id}/tracks?limit=100"
        while url and len(tracks) < 250:
            data = await self._api_get(url)
            for item in data.get("items") or []:
                t = _map_spotify_track((item or {}).get("track"))
                if t:
                    tracks.append(PlaylistTrack(**t.model_dump(), position=len(tracks)))
            url = data.get("next")
        images = pl.get("images") or []
        return PlaylistDetail(
            id=playlist_id,
            name=str(pl.get("name") or tr("Плейлист Spotify", "Spotify Playlist")),
            description=pl.get("description"),
            cover_url=(images[0].get("url") if images else None) or (tracks[0].artwork_url if tracks else None),
            track_count=len(tracks),
            provider="spotify",
            source_playlist_id=playlist_id,
            owner=(pl.get("owner") or {}).get("display_name"),
            tracks=tracks,
        )

    def matches_playlist_url(self, url: str) -> bool:
        return "open.spotify.com/playlist/" in url

    async def import_playlist_from_url(self, url: str) -> PlaylistDetail:
        m = re.search(r"open\.spotify\.com/playlist/([A-Za-z0-9]+)", url)
        if not m:
            raise ProviderError(tr("Не удалось распознать ссылку на плейлист Spotify.", "Could not recognize Spotify playlist link."), 400)
        return await self.get_playlist_detail(m.group(1))

    async def get_recommendations(
        self,
        limit: int = 20,
        last_track_id: Optional[str] = None,
        seed_query: Optional[str] = None,
    ) -> tuple[list[Track], Optional[str]]:
        if not self.is_connected():
            raise ProviderError(tr("Подключите аккаунт Spotify для рекомендаций.", "Connect your Spotify account for recommendations."), 401)
        import random

        tracks: list[Track] = []
        seen: set[str] = set()

        # 1) Prefer personalized editorial/algorithmic playlists in user's library (Discover Weekly / Release Radar / Daily Mix)
        try:
            pls = await self.get_user_playlists()
            fav_pl = next(
                (
                    p
                    for p in pls
                    if not p.is_virtual
                    and any(
                        k in p.name.lower()
                        for k in ("discover weekly", "release radar", "daily mix", "открытия недели", "радар новинок", "микс дня")
                    )
                ),
                None,
            )
            if fav_pl:
                det = await self.get_playlist_detail(fav_pl.id)
                for pt in det.tracks:
                    if pt.track_id not in seen:
                        seen.add(pt.track_id)
                        tracks.append(Track(**pt.model_dump()))
        except Exception:
            pass

        # 2) Top tracks (works reliably across Spotify apps)
        if len(tracks) < limit:
            try:
                data = await self._api_get("/me/top/tracks", params={"limit": min(max(limit, 10), 50), "time_range": "short_term"})
                for raw in data.get("items") or []:
                    mt = _map_spotify_track(raw)
                    if mt and mt.track_id not in seen:
                        seen.add(mt.track_id)
                        tracks.append(mt)
            except Exception:
                pass

        # 3) Fallback to saved tracks shuffled gently
        if not tracks:
            liked = await self.get_playlist_detail("liked")
            for pt in liked.tracks[:50]:
                if pt.track_id not in seen:
                    seen.add(pt.track_id)
                    tracks.append(Track(**pt.model_dump()))

        if not tracks:
            raise ProviderError(tr("В аккаунте Spotify пока недостаточно данных для рекомендаций.", "Not enough data in your Spotify account for recommendations yet."), 404)

        random.shuffle(tracks)
        return tracks[:limit], None
