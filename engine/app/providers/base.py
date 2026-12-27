from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Optional

from ..models import (
    AccountProfile,
    AlbumDetail,
    ArtistDetail,
    ArtistSummary,
    LyricsResult,
    PlaylistDetail,
    PlaylistSummary,
    ProviderId,
    StreamInfo,
    Track,
)


class ProviderError(Exception):
    """Raised when a provider operation fails with a user-facing message."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


class MusicProvider(ABC):
    id: ProviderId
    name: str
    supports_auth: bool = False
    supports_playlists: bool = False
    supports_playlist_write: bool = False
    supports_import: bool = False
    supports_lyrics: bool = False
    description: str = ""

    @abstractmethod
    async def search(self, query: str, limit: int = 20, offset: int = 0) -> list[Track]:
        ...

    @abstractmethod
    async def get_stream_info(self, track_id: str, quality: str = "high") -> StreamInfo:
        ...

    async def get_track(self, track_id: str) -> Optional[Track]:
        return None

    async def get_account_profile(self) -> Optional[AccountProfile]:
        return None

    async def get_user_playlists(self) -> list[PlaylistSummary]:
        raise ProviderError(f"{self.name} пока не поддерживает загрузку плейлистов аккаунта", 400)

    async def get_playlist_detail(self, playlist_id: str) -> PlaylistDetail:
        raise ProviderError(f"{self.name} пока не поддерживает загрузку плейлиста", 400)

    async def create_playlist(self, title: str) -> PlaylistSummary:
        raise ProviderError(f"{self.name} не поддерживает создание плейлистов через плеер.", 400)

    async def rename_playlist(self, playlist_id: str, new_name: str) -> PlaylistDetail:
        raise ProviderError(f"{self.name} не поддерживает переименование плейлистов.", 400)

    async def delete_playlist(self, playlist_id: str) -> bool:
        raise ProviderError(f"{self.name} не поддерживает удаление плейлистов.", 400)

    async def add_track_to_playlist(self, playlist_id: str, track: Track) -> PlaylistDetail:
        raise ProviderError(f"{self.name} не поддерживает добавление треков в плейлист.", 400)

    async def remove_track_from_playlist(
        self, playlist_id: str, track_id: str, position: Optional[int] = None
    ) -> PlaylistDetail:
        raise ProviderError(f"{self.name} не поддерживает удаление треков из плейлиста.", 400)

    async def get_recommendations(
        self,
        limit: int = 20,
        last_track_id: Optional[str] = None,
        seed_query: Optional[str] = None,
    ) -> tuple[list[Track], Optional[str]]:
        raise ProviderError(f"{self.name} пока не поддерживает рекомендации.", 400)

    async def get_lyrics(self, track_id: str) -> Optional[LyricsResult]:
        return None

    async def search_full(
        self, query: str, limit: int = 20, offset: int = 0
    ) -> tuple[list[Track], list[ArtistSummary]]:
        tracks = await self.search(query, limit=limit, offset=offset)
        return tracks, []

    async def get_artist_detail(self, artist_id: str) -> ArtistDetail:
        raise ProviderError(f"{self.name} не поддерживает карточку артиста.", 404)

    async def get_artist_tracks(
        self, artist_id: str, kind: str = "popular", offset: int = 0, limit: int = 30
    ) -> dict:
        raise ProviderError(f"{self.name} не поддерживает полный список треков артиста.", 404)

    async def get_album_detail(self, album_id: str) -> AlbumDetail:
        raise ProviderError(f"{self.name} не поддерживает просмотр альбома.", 404)

    def matches_playlist_url(self, url: str) -> bool:
        return False

    async def import_playlist_from_url(self, url: str) -> PlaylistDetail:
        raise ProviderError(f"{self.name} не поддерживает импорт по этой ссылке", 400)
