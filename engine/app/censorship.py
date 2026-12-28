from __future__ import annotations

import asyncio
import re
from typing import Any, Optional

from .matcher import (
    has_sequel_mismatch,
    has_unwanted_modifiers,
    is_official_candidate,
    primary_artist_overlap,
    score_match,
)
from .models import Track
from .providers.base import MusicProvider

_CLEAN_RE = re.compile(
    r"(\bclean(\s+version|\s+edit|\s+ver)?\b|"
    r"\bcensored\b|\bedited(\s+version)?\b|"
    r"\bradio\s+(edit|version|mix)\b|"
    r"\bбез\s+мата\b|\bцензур\w*\b|\bclean\s+ver\.?\b)",
    re.IGNORECASE,
)

_STRIP_CLEAN_TAG_RE = re.compile(
    r"\s*[\(\[](clean(\s+version|\s+edit|\s+ver)?|censored|edited(\s+version)?|radio\s+(edit|version|mix)|без\s+мата|цензур\w*)[\)\]]",
    re.IGNORECASE,
)

_UNCENSORED_BONUS_RE = re.compile(
    r"\b(explicit|uncensored|dirty|raw|original\s+version|без\s+цензуры|original\s+mix)\b",
    re.IGNORECASE,
)

_MAX_DURATION_DIFF_MS = 18_000


def _track_version_text(track: Track) -> str:
    parts = [track.title, track.album or ""]
    ver = track.extra.get("version") if track.extra else None
    if ver:
        parts.append(str(ver))
    return " ".join(parts)


def detect_censorship(track: Track) -> tuple[bool, Optional[str]]:
    """Returns (is_censored_or_restricted, human_reason_ru)."""
    if not track.available:
        return True, "Недоступен / ограничен"
    if track.extra and track.extra.get("is_censored"):
        return True, "Отмечен как цензурированный"
    text = _track_version_text(track)
    m = _CLEAN_RE.search(text)
    if m:
        return True, f"Версия «{m.group(0).strip()}»"
    return False, None


def is_clean_candidate(track: Track) -> bool:
    if not track.available:
        return True
    if track.extra and track.extra.get("is_censored"):
        return True
    return bool(_CLEAN_RE.search(_track_version_text(track)))


def clean_search_title(title: str) -> str:
    cleaned = _STRIP_CLEAN_TAG_RE.sub("", title)
    cleaned = re.sub(r"\s*-\s*(clean|radio edit|censored|edited)\s*$", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip() or title


def _score_uncensored_candidate(
    source: Track,
    candidate: Track,
    prefer_explicit: bool = True,
    priority_bonus: float = 0.0,
) -> float:
    base = score_match(source, candidate)
    if is_clean_candidate(candidate):
        return base - 50.0
    if prefer_explicit and candidate.explicit:
        base += 10.0
    if is_official_candidate(source, candidate):
        base += 7.0
    if _UNCENSORED_BONUS_RE.search(_track_version_text(candidate)):
        base += 4.0
    base += priority_bonus
    return round(max(0.0, min(115.0, base)), 1)


async def _search_provider_safe(prov: MusicProvider, query: str, limit: int = 8) -> list[Track]:
    try:
        return await asyncio.wait_for(prov.search(query, limit=limit), timeout=12.0)
    except Exception:
        return []


async def find_uncensored_track(
    source: Track,
    providers: dict[str, MusicProvider],
    priority_order: Optional[list[str]] = None,
    prefer_explicit: bool = True,
    min_score: float = 74.0,
) -> Optional[dict[str, Any]]:
    """Search platforms in parallel for a verified uncensored/explicit match.

    Rejects remixes, slowed/reverb, covers, type beats, sequels (e.g. Miura vs Miura 2),
    artist mismatches, and duration drifts > 18s.
    """
    order = priority_order or ["soundcloud", "youtube", "vk", "yandex"]
    base_title = clean_search_title(source.title)
    artist = source.artists[0] if source.artists else ""
    query = f"{artist} {base_title}".strip()
    clean_source = source.model_copy(update={"title": base_title})

    eligible: list[tuple[int, str, MusicProvider]] = []
    for idx, pid in enumerate(order):
        prov = providers.get(pid)
        if not prov:
            continue
        if pid in ("spotify", "vk") and hasattr(prov, "is_connected") and not prov.is_connected():
            continue
        eligible.append((idx, pid, prov))

    if not eligible:
        return None

    # Query all eligible providers concurrently so official YouTube/Yandex matches
    # compete fairly against SoundCloud instead of exiting early on a noisy SC hit.
    batches = await asyncio.gather(
        *[_search_provider_safe(prov, query, limit=8) for _, _, prov in eligible]
    )

    best_track: Optional[Track] = None
    best_score = 0.0
    best_reason = ""

    for (idx, pid, prov), candidates in zip(eligible, batches):
        # Gentle tie-breaker respecting user priority order without overriding real match quality
        priority_bonus = max(0.0, 2.5 - idx * 0.7)
        for cand in candidates:
            # Skip exact same restricted/censored track
            if cand.provider == source.provider and cand.track_id == source.track_id:
                continue
            if is_clean_candidate(cand):
                continue
            # Hard guards against false positives on SoundCloud/YouTube
            if has_unwanted_modifiers(clean_source, cand):
                continue
            if has_sequel_mismatch(clean_source, cand):
                continue
            if (
                clean_source.duration_ms > 0
                and cand.duration_ms > 0
                and abs(clean_source.duration_ms - cand.duration_ms) > _MAX_DURATION_DIFF_MS
            ):
                continue
            if clean_source.artists and primary_artist_overlap(clean_source, cand) == 0.0:
                continue
            if (
                prefer_explicit
                and cand.provider == source.provider
                and not cand.explicit
                and not source.explicit
            ):
                continue

            score = _score_uncensored_candidate(
                clean_source,
                cand,
                prefer_explicit=prefer_explicit,
                priority_bonus=priority_bonus,
            )
            if score > best_score:
                best_score = score
                best_track = cand
                disp = round(min(100.0, score))
                dur_note = ""
                if clean_source.duration_ms > 0 and cand.duration_ms > 0:
                    diff_s = int(round(abs(clean_source.duration_ms - cand.duration_ms) / 1000.0))
                    dur_note = f", Δ{diff_s}с"
                if cand.explicit:
                    best_reason = f"Explicit-версия в {prov.name} ({disp}%{dur_note})"
                elif is_official_candidate(clean_source, cand):
                    best_reason = f"Официальная версия в {prov.name} ({disp}%{dur_note})"
                else:
                    best_reason = f"Версия без цензуры в {prov.name} ({disp}%{dur_note})"

    if not best_track or best_score < min_score:
        return None

    return {
        "track": best_track,
        "score": round(min(100.0, best_score), 1),
        "reason": best_reason,
    }


def mark_replacement(original: Track, replacement: Track, reason: str, score: float) -> Track:
    extra = dict(replacement.extra or {})
    orig_snapshot = (
        original.extra.get("original_censored")
        if original.extra and original.extra.get("original_censored")
        else original.model_dump(exclude={"extra"})
    )
    extra["original_censored"] = orig_snapshot
    extra["replaced_reason"] = reason
    extra["replaced_score"] = score
    return replacement.model_copy(update={"extra": extra})
