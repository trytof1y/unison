from __future__ import annotations

import asyncio
import re
from typing import Any, Optional

from .matcher import score_match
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


def _score_uncensored_candidate(source: Track, candidate: Track, prefer_explicit: bool = True) -> float:
    base = score_match(source, candidate)
    if is_clean_candidate(candidate):
        return base - 45.0
    if prefer_explicit and candidate.explicit:
        base += 12.0
    if _UNCENSORED_BONUS_RE.search(_track_version_text(candidate)):
        base += 6.0
    return round(max(0.0, min(115.0, base)), 1)


async def find_uncensored_track(
    source: Track,
    providers: dict[str, MusicProvider],
    priority_order: Optional[list[str]] = None,
    prefer_explicit: bool = True,
    min_score: float = 58.0,
) -> Optional[dict[str, Any]]:
    """Searches configured platforms for the best uncensored/explicit match."""
    order = priority_order or ["soundcloud", "youtube", "vk", "yandex"]
    # Don't restrict to a single provider; check in priority order and pick best
    base_title = clean_search_title(source.title)
    artist = source.artists[0] if source.artists else ""
    query = f"{artist} {base_title}".strip()

    best_track: Optional[Track] = None
    best_score = 0.0
    best_reason = ""

    clean_source = source.model_copy(update={"title": base_title})

    for pid in order:
        prov = providers.get(pid)
        if not prov:
            continue
        # Skip unauthenticated providers that require auth for search (spotify, vk)
        if pid in ("spotify", "vk") and hasattr(prov, "is_connected") and not prov.is_connected():
            continue
        try:
            candidates = await asyncio.wait_for(prov.search(query, limit=6), timeout=12.0)
        except Exception:
            continue

        for cand in candidates:
            # Skip the exact same restricted/censored track
            if cand.provider == source.provider and cand.track_id == source.track_id:
                continue
            if is_clean_candidate(cand):
                continue
            # If searching same provider and source is non-explicit, prefer explicit or skip identical non-explicit
            if prefer_explicit and cand.provider == source.provider and not cand.explicit and not source.explicit:
                continue

            score = _score_uncensored_candidate(clean_source, cand, prefer_explicit=prefer_explicit)
            if score > best_score:
                best_score = score
                best_track = cand
                if cand.explicit:
                    best_reason = f"Найдена Explicit-версия в {prov.name}"
                elif cand.provider != source.provider:
                    best_reason = f"Найдена версия без цензуры в {prov.name}"
                else:
                    best_reason = f"Найдена полная версия в {prov.name}"

        # Early exit on very strong explicit match in higher-priority provider
        if best_track and best_score >= 92.0 and (best_track.explicit or pid in ("soundcloud", "youtube")):
            break

    if not best_track or best_score < min_score:
        return None

    return {
        "track": best_track,
        "score": round(min(100.0, best_score), 1),
        "reason": best_reason,
    }


def mark_replacement(original: Track, replacement: Track, reason: str, score: float) -> Track:
    extra = dict(replacement.extra or {})
    # Preserve the very first original so user can revert cleanly
    orig_snapshot = (
        original.extra.get("original_censored")
        if original.extra and original.extra.get("original_censored")
        else original.model_dump(exclude={"extra"})
    )
    extra["original_censored"] = orig_snapshot
    extra["replaced_reason"] = reason
    extra["replaced_score"] = score
    return replacement.model_copy(update={"extra": extra})
