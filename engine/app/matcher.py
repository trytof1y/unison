from __future__ import annotations

import re
from typing import Optional

from rapidfuzz import fuzz

from .models import MatchedTrackResult, Track
from .providers.base import MusicProvider


def _normalize(text: str) -> str:
    s = text.lower()
    s = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", s)
    s = re.sub(r"[^a-zа-яё0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def score_match(source: Track, candidate: Track) -> float:
    src_title = _normalize(source.title)
    cand_title = _normalize(candidate.title)
    src_artist = _normalize(" ".join(source.artists))
    cand_artist = _normalize(" ".join(candidate.artists))

    title_score = fuzz.token_sort_ratio(src_title, cand_title)
    artist_score = fuzz.token_set_ratio(src_artist, cand_artist) if src_artist and cand_artist else 70.0

    # Combined score when YouTube titles include "Artist - Title"
    full_src = _normalize(f"{' '.join(source.artists)} {source.title}")
    full_cand = _normalize(f"{' '.join(candidate.artists)} {candidate.title}")
    combined = fuzz.token_set_ratio(full_src, full_cand)

    base = max(title_score * 0.6 + artist_score * 0.4, combined * 0.95)

    # Duration tolerance bonus/penalty
    if source.duration_ms > 0 and candidate.duration_ms > 0:
        diff_s = abs(source.duration_ms - candidate.duration_ms) / 1000.0
        if diff_s <= 3:
            base += 6
        elif diff_s <= 8:
            base += 2
        elif diff_s > 25:
            base -= 22
        elif diff_s > 12:
            base -= 10

    if source.isrc and candidate.isrc and source.isrc == candidate.isrc:
        base = 100.0

    return round(max(0.0, min(100.0, base)), 1)


async def match_track_on_provider(
    source: Track, target_provider: MusicProvider, min_score: float = 60.0
) -> MatchedTrackResult:
    if source.provider == target_provider.id:
        return MatchedTrackResult(source=source, matched=source, score=100.0, status="kept_original")

    query = f"{source.artists[0] if source.artists else ''} {source.title}".strip()
    try:
        candidates = await target_provider.search(query, limit=6)
    except Exception:
        return MatchedTrackResult(source=source, matched=None, score=0.0, status="unmatched")

    best: Optional[Track] = None
    best_score = 0.0
    for cand in candidates:
        s = score_match(source, cand)
        if s > best_score:
            best_score = s
            best = cand

    if best and best_score >= min_score:
        return MatchedTrackResult(source=source, matched=best, score=best_score, status="matched")
    return MatchedTrackResult(source=source, matched=None, score=best_score, status="unmatched")
