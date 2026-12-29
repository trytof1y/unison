from __future__ import annotations

import asyncio
import re
from typing import Any, Optional

from .i18n import tr
from .matcher import (
    _split_artist_title,
    has_sequel_mismatch,
    has_unwanted_modifiers,
    is_official_candidate,
    normalize_title,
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
_PRE_CENSOR_YEAR_RE = re.compile(r"\b(201\d|202[0-4])\b")
_CYRILLIC_RE = re.compile(r"[а-яёА-ЯЁ]")
_ALT_TITLE_MIN_SIM = 68.0
_ALT_TITLE_MAX_DUR_DIFF_MS = 5_000


def _has_cyrillic(track: Track) -> bool:
    blob = f"{track.title} {' '.join(track.artists or [])}"
    return bool(_CYRILLIC_RE.search(blob))


def _core_title(track: Track) -> str:
    _, t = _split_artist_title(track)
    return normalize_title(t)


def _find_corroborated_alt_titles(
    clean_source: Track,
    src_core: str,
    all_candidates: list[tuple[int, str, MusicProvider, Track]],
) -> set[str]:
    """Detect censored title renames from cross-platform upload consensus.

    Example: Yandex has 'На красном (Диана)' (126s), while multiple independent
    uploads for the same artist & duration (±5s) share 'на грязном диана'.
    Zero extra network calls required.
    """
    if not src_core:
        return set()
    from rapidfuzz import fuzz

    by_title: dict[str, list[tuple[str, float, bool]]] = {}
    for _idx, pid, _prov, cand in all_candidates:
        if is_clean_candidate(cand):
            continue
        if has_unwanted_modifiers(clean_source, cand):
            continue
        if has_sequel_mismatch(clean_source, cand):
            continue
        if (
            clean_source.duration_ms > 0
            and cand.duration_ms > 0
            and abs(clean_source.duration_ms - cand.duration_ms) > _ALT_TITLE_MAX_DUR_DIFF_MS
        ):
            continue
        cand_core = _core_title(cand)
        if not cand_core or cand_core == src_core:
            continue
        sim = fuzz.token_sort_ratio(src_core, cand_core)
        if sim < _ALT_TITLE_MIN_SIM:
            continue
        art_ov = primary_artist_overlap(clean_source, cand) if clean_source.artists else 1.0
        by_title.setdefault(cand_core, []).append((pid, art_ov, is_official_candidate(clean_source, cand)))

    corroborated: set[str] = set()
    for alt_core, hits in by_title.items():
        # Require either:
        #  - >= 2 independent hits with artist overlap (e.g. two YT uploads of original title), OR
        #  - >= 1 verified artist hit + >= 1 hit on another platform (e.g. YT + SoundCloud consensus)
        artist_verified = sum(1 for _, ov, _ in hits if ov >= 0.65)
        distinct_platforms = len({pid for pid, _, _ in hits})
        if artist_verified >= 2 or (artist_verified >= 1 and distinct_platforms >= 2):
            corroborated.add(alt_core)
    return corroborated


def _track_version_text(track: Track) -> str:
    parts = [track.title, track.album or ""]
    ver = track.extra.get("version") if track.extra else None
    if ver:
        parts.append(str(ver))
    return " ".join(parts)


def detect_censorship(track: Track) -> tuple[bool, Optional[str]]:
    """Returns (is_censored_or_restricted, human_reason_ru)."""
    if not track.available:
        return True, tr("Недоступен / ограничен", "Unavailable / restricted")
    if track.extra and track.extra.get("is_censored"):
        return True, tr("Отмечен как цензурированный", "Marked as censored")
    text = _track_version_text(track)
    m = _CLEAN_RE.search(text)
    if m:
        return True, tr(f"Версия «{m.group(0).strip()}»", f"Version \"{m.group(0).strip()}\"")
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
    blacklist_mode: bool = False,
) -> Optional[dict[str, Any]]:
    """Search platforms in parallel for a verified uncensored/explicit match.

    Rejects remixes, slowed/reverb, covers, type beats, sequels (e.g. Miura vs Miura 2),
    artist mismatches, and duration drifts > 18s.

    When `blacklist_mode=True` on Yandex/VK sources, guards against 2025-2026
    censored official re-uploads (including tracks that keep `explicit=True` or
    were renamed, e.g. 'На красном (Диана)' -> 'На грязном (Диана)').
    """
    order = priority_order or ["soundcloud", "youtube", "vk", "yandex"]
    base_title = clean_search_title(source.title)
    artist = source.artists[0] if source.artists else ""
    query = f"{artist} {base_title}".strip()
    clean_source = source.model_copy(update={"title": base_title})
    src_core = _core_title(clean_source)
    ru_stream_source = source.provider in ("yandex", "vk")
    source_flagged_censored = is_clean_candidate(source)
    avoid_recent_reuploads = blacklist_mode and ru_stream_source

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
        *[_search_provider_safe(prov, query, limit=10) for _, _, prov in eligible]
    )

    # Flatten search results so we can detect cross-platform alternate-title consensus
    # (zero extra network requests, avoids YouTube bot checks).
    all_candidates: list[tuple[int, str, MusicProvider, Track]] = []
    for (idx, pid, prov), candidates in zip(eligible, batches):
        for cand in candidates:
            if cand.provider == source.provider and cand.track_id == source.track_id:
                continue
            all_candidates.append((idx, pid, prov, cand))

    alt_titles = (
        _find_corroborated_alt_titles(clean_source, src_core, all_candidates)
        if avoid_recent_reuploads
        else set()
    )
    src_has_cyr = _has_cyrillic(clean_source)

    best_track: Optional[Track] = None
    best_score = 0.0
    best_reason = ""

    for idx, pid, prov, cand in all_candidates:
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
        if (
            prefer_explicit
            and cand.provider == source.provider
            and not cand.explicit
            and not source.explicit
        ):
            continue
        # Never swap an explicit Yandex/VK track back to Yandex/VK in blacklist mode
        if avoid_recent_reuploads and source.explicit and not source_flagged_censored and pid in ("yandex", "vk"):
            continue

        cand_core = _core_title(cand)
        is_corroborated_alt = bool(cand_core and cand_core in alt_titles)
        dur_diff_ms = (
            abs(clean_source.duration_ms - cand.duration_ms)
            if (clean_source.duration_ms > 0 and cand.duration_ms > 0)
            else 0
        )

        # Allow a SoundCloud/YT upload without artist name in uploader ONLY when its
        # normalized title matches a cross-platform corroborated original title
        # AND its duration matches closely (<= 5s).
        artist_ov = primary_artist_overlap(clean_source, cand) if clean_source.artists else 1.0
        if artist_ov == 0.0:
            if not (is_corroborated_alt and dur_diff_ms <= _ALT_TITLE_MAX_DUR_DIFF_MS):
                continue

        # Gentle tie-breaker respecting user priority order without overriding real match quality
        priority_bonus = max(0.0, 2.5 - idx * 0.7)
        score = _score_uncensored_candidate(
            clean_source,
            cand,
            prefer_explicit=prefer_explicit,
            priority_bonus=priority_bonus,
        )

        # If a SoundCloud/YT alternate-title consensus was found (renamed censored track!),
        # strongly prefer the original uncensored title and reject same-title official re-uploads.
        is_official = is_official_candidate(clean_source, cand)
        if avoid_recent_reuploads and alt_titles:
            if not is_corroborated_alt and is_official:
                # Official re-upload with the censored Yandex title (e.g. 'На красном (Диана)')
                continue
            if is_corroborated_alt:
                # Recover score lost due to uploader alias (when artist_ov == 0 on corroborated SC hit)
                if artist_ov == 0.0:
                    score = max(score, 88.0 + priority_bonus)
                else:
                    score = max(score, 86.0) + 8.0 + priority_bonus
                # Extra boost if candidate title clearly references a pre-2025 release/premiere year
                if _PRE_CENSOR_YEAR_RE.search(cand.title or ""):
                    score += 3.0
                if pid == "soundcloud":
                    # SoundCloud streams directly without YouTube bot-check issues
                    score += 8.0
                    if dur_diff_ms <= 2000:
                        score += 3.0
        elif avoid_recent_reuploads and source.explicit and not source_flagged_censored:
            # No renamed-title consensus found:
            # Only replace an explicit Yandex/VK track with a verified SoundCloud upload
            # (or, for Cyrillic Russian tracks, a non-official pre-2025-labeled YouTube upload),
            # never blindly swap to an official YouTube Topic re-upload (likely same censored audio).
            if pid == "youtube":
                if is_official:
                    continue
                if not (src_has_cyr and _PRE_CENSOR_YEAR_RE.search(cand.title or "")):
                    continue

        if score < min_score:
            continue

        if score > best_score:
            best_score = score
            best_track = cand
            disp = round(min(100.0, score))
            dur_note = ""
            if clean_source.duration_ms > 0 and cand.duration_ms > 0:
                diff_s = int(round(dur_diff_ms / 1000.0))
                dur_note = tr(f", Δ{diff_s}с", f", Δ{diff_s}s")
            if is_corroborated_alt:
                best_reason = tr(f"Оригинал «{cand.title}» в {prov.name} ({disp}%{dur_note})", f"Original \"{cand.title}\" on {prov.name} ({disp}%{dur_note})")
            elif cand.explicit:
                best_reason = tr(f"Explicit-версия в {prov.name} ({disp}%{dur_note})", f"Explicit version on {prov.name} ({disp}%{dur_note})")
            elif is_official:
                best_reason = tr(f"Официальная версия в {prov.name} ({disp}%{dur_note})", f"Official version on {prov.name} ({disp}%{dur_note})")
            else:
                best_reason = tr(f"Версия без цензуры в {prov.name} ({disp}%{dur_note})", f"Uncensored version on {prov.name} ({disp}%{dur_note})")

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
