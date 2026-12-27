from __future__ import annotations

import re
from typing import Optional

import httpx

from .db import Database
from .models import LyricLine, LyricsResult
from .providers.base import MusicProvider
from .proxy_config import proxy_manager

_LRC_LINE_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")


def parse_lrc(lrc_text: str) -> list[LyricLine]:
    lines: list[LyricLine] = []
    for raw_line in lrc_text.splitlines():
        matches = list(_LRC_LINE_RE.finditer(raw_line))
        if not matches:
            continue
        text = _LRC_LINE_RE.sub("", raw_line).strip()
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


def _clean_title_for_search(title: str) -> str:
    # Strip common YouTube noise like (Official Video), [Lyrics], etc.
    cleaned = re.sub(
        r"\s*[\(\[](official\s*(music\s*)?(video|audio|lyric|visualizer)|lyrics?|hd|4k|hq|mv|prod\.?[^\)\]]*)[\)\]]",
        "",
        title,
        flags=re.IGNORECASE,
    )
    return cleaned.strip() or title


async def fetch_lyrics(
    db: Database,
    providers: dict[str, MusicProvider],
    provider_id: str,
    track_id: str,
    title: str,
    artist: str,
    duration_ms: int = 0,
) -> LyricsResult:
    cache_key = f"{provider_id}:{track_id}:{title.lower()}:{artist.lower()}"
    cached = db.get_cached_lyrics(cache_key)
    if cached:
        return LyricsResult.model_validate(cached)

    # 1. Native provider lyrics (e.g. Yandex Music LRC)
    prov = providers.get(provider_id)
    if prov and prov.supports_lyrics:
        native = await prov.get_lyrics(track_id)
        if native and native.found and native.synced:
            db.set_cached_lyrics(cache_key, native.model_dump())
            return native

    # 2. LRCLIB exact match & search fallback
    clean_title = _clean_title_for_search(title)
    clean_artist = artist.split(",")[0].strip()
    duration_s = round(duration_ms / 1000) if duration_ms > 0 else None

    result: Optional[LyricsResult] = None
    try:
        async with proxy_manager.async_client(
            "lrclib", timeout=8.0, headers={"User-Agent": "UnisonPlayer/0.1"}
        ) as client:
            params = {"track_name": clean_title, "artist_name": clean_artist}
            if duration_s:
                params["duration"] = str(duration_s)
            resp = await client.get("https://lrclib.net/api/get", params=params)
            if resp.status_code == 200:
                data = resp.json()
                result = _lrclib_to_result(data)

            if not result or not result.found:
                q = f"{clean_artist} {clean_title}".strip()
                sresp = await client.get("https://lrclib.net/api/search", params={"q": q})
                if sresp.status_code == 200:
                    items = sresp.json() or []
                    # Prefer synced lyrics matching closest duration
                    synced = [i for i in items if i.get("syncedLyrics")]
                    pool = synced if synced else items
                    if pool:
                        if duration_s:
                            pool.sort(key=lambda i: abs((i.get("duration") or duration_s) - duration_s))
                        result = _lrclib_to_result(pool[0])
    except Exception:
        pass

    if result and result.found:
        db.set_cached_lyrics(cache_key, result.model_dump())
        return result

    # 3. Fallback to plain lyrics from native provider if available
    if prov and prov.supports_lyrics:
        native = await prov.get_lyrics(track_id)
        if native and native.found:
            db.set_cached_lyrics(cache_key, native.model_dump())
            return native

    return LyricsResult(found=False)


def _lrclib_to_result(data: dict) -> LyricsResult:
    synced = data.get("syncedLyrics")
    plain = data.get("plainLyrics")
    if synced:
        lines = parse_lrc(synced)
        if lines:
            return LyricsResult(
                found=True,
                synced=True,
                source="LRCLIB",
                plain_lyrics=plain or "\n".join(l.text for l in lines),
                lines=lines,
            )
    if plain:
        return LyricsResult(
            found=True,
            synced=False,
            source="LRCLIB",
            plain_lyrics=plain,
            lines=[],
        )
    return LyricsResult(found=False)
