from __future__ import annotations

import re
from typing import Optional

from rapidfuzz import fuzz

from .models import MatchedTrackResult, Track
from .providers.base import MusicProvider

_TOKEN_RE = re.compile(r"[a-zа-яё0-9]+")

_NOISE_TAGS_RE = re.compile(
    r"\s*[\(\[](official\s*(music\s*)?(video|audio|lyric|visualizer)|lyrics?\s*(video)?|текст(\s+песни)?|слова|"
    r"lyrics?\s*video\s*/\s*текст\s*песни|премьера(\s+трека)?([,\s]+\d{4})?|новинка([,\s]+\d{4})?|"
    r"(english|eng|rus|ru)\s*sub(title)?s?|sub(title)?s?|hd|4k|hq|mv|"
    r"explicit|uncensored|dirty|raw|original\s*(version|mix)?|full\s*version|audio|prod\.?[^\)\]]*|"
    r"без\s+цензуры|полная\s+версия|альбом([,\s]+\d{4})?|\d{4})[\)\]]",
    re.IGNORECASE,
)

_FEAT_SPLIT_RE = re.compile(r"\s*(?:,|\bfeat\.?\b|\bft\.?\b|&|/|\bx\b)\s*", re.IGNORECASE)
_DASH_SPLIT_RE = re.compile(r"\s+[—–-]\s+")

_VERSION_MODIFIERS = (
    "slowed",
    "reverb",
    "sped up",
    "speed up",
    "nightcore",
    "remix",
    "rmx",
    "flip",
    "bootleg",
    "mashup",
    "type beat",
    "instrumental",
    "karaoke",
    "minus",
    "минус",
    "cover",
    "кавер",
    "tribute",
    "8d",
    "bass boosted",
    "live",
    "concert",
    "концерт",
    "acoustic",
    "акустика",
    "demo",
    "демо",
    "snippet",
    "сниппет",
    "teaser",
    "тизер",
    "preview",
    "leak",
    "sliv",
    "слив",
    "ai cover",
    "parody",
    "пародия",
    "reaction",
    "реакция",
    "phonk",
    "vip",
    "rework",
    "edit",
)

_SEQUEL_WORDS = frozenset({
    "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x",
    "pt", "part", "intro", "outro", "skit", "interlude", "version", "ver",
})

_OFFICIAL_AUTHOR_RE = re.compile(r"(\s-\s*topic\b|\bvevo\b|\bofficial\b)", re.IGNORECASE)
_OFFICIAL_TITLE_RE = re.compile(r"\b(official\s+(audio|lyric|visualizer|video))\b", re.IGNORECASE)


def _normalize(text: str) -> str:
    s = (text or "").lower()
    s = _NOISE_TAGS_RE.sub(" ", s)
    s = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", s)
    s = re.sub(r"[^a-zа-яё0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def normalize_title(text: str) -> str:
    """Public normalized title helper (strips upload noise tags and punctuation)."""
    return _normalize(text)


def _tokens(text: str) -> set[str]:
    return set(_TOKEN_RE.findall((text or "").lower()))


def extract_modifiers(track: Track) -> set[str]:
    """Return remix/slowed/live/cover/type-beat modifiers present in track metadata."""
    extra_ver = str(track.extra.get("version") or "") if track.extra else ""
    blob = f"{track.title} {extra_ver}".lower()
    found: set[str] = set()
    for mod in _VERSION_MODIFIERS:
        if re.search(rf"(?<![a-zа-яё0-9]){re.escape(mod)}(?![a-zа-яё0-9])", blob):
            found.add(mod)
    return found


def has_unwanted_modifiers(source: Track, candidate: Track) -> bool:
    """True if candidate introduces remix/slowed/instrumental/cover/snippet not in source."""
    return bool(extract_modifiers(candidate) - extract_modifiers(source))


def sequel_signature(title: str) -> set[str]:
    """Digits & sequel keywords (e.g. 'Miura' -> set(), 'Miura 2' -> {'2'}).

    Ignores 4-digit release years like (2021) or (Премьера трека, 2021).
    """
    cleaned = _NOISE_TAGS_RE.sub(" ", title or "")
    toks = _tokens(cleaned)
    return {
        t
        for t in toks
        if (t.isdigit() and not (len(t) == 4 and t[:2] in ("19", "20")))
        or t in _SEQUEL_WORDS
    }


def has_sequel_mismatch(source: Track, candidate: Track) -> bool:
    """Reject 'Miura' vs 'Miura 2', 'Intro' vs 'Outro', 'Pt. 1' vs 'Pt. 2'."""
    src_t = _split_artist_title(source)[1]
    cand_t = _split_artist_title(candidate)[1]
    return sequel_signature(src_t) != sequel_signature(cand_t)


def _split_artist_title(track: Track) -> tuple[str, str]:
    """Split 'Artist - Title' uploads commonly found on SoundCloud and YouTube."""
    title = (track.title or "").strip()
    artist = " ".join(track.artists or []).strip()
    parts = _DASH_SPLIT_RE.split(title, maxsplit=1)
    if len(parts) == 2:
        left, right = parts[0].strip(), parts[1].strip()
        if left and right:
            # Treat left as artist if candidate uploader looks generic or matches primary artist
            src_primary = _normalize(_FEAT_SPLIT_RE.split(artist)[0]) if artist else ""
            left_norm = _normalize(left)
            if not src_primary or fuzz.token_set_ratio(left_norm, src_primary) < 60 or len(left) <= 32:
                return left, right
    return artist, title


def primary_artist_overlap(source: Track, candidate: Track) -> float:
    """Measure how well source primary artist matches candidate artist or parsed title-artist."""
    src_primary = _FEAT_SPLIT_RE.split(" ".join(source.artists or []))[0] if source.artists else ""
    src_toks = _tokens(_normalize(src_primary))
    if not src_toks:
        return 0.7

    parsed_art, _ = _split_artist_title(candidate)
    cand_art_toks = _tokens(_normalize(" ".join(candidate.artists or [])))
    cand_parsed_toks = _tokens(_normalize(parsed_art))
    cand_title_toks = _tokens(_normalize(candidate.title or ""))

    best = 0.0
    for pool in (cand_art_toks, cand_parsed_toks):
        if pool:
            best = max(best, len(src_toks & pool) / len(src_toks))
    if best == 0.0 and cand_title_toks and src_toks.issubset(cand_title_toks):
        best = 0.65
    return best


def is_official_candidate(source: Track, candidate: Track) -> bool:
    """Detect Topic / VEVO / Official Audio uploads matching the source artist."""
    cand_art = " ".join(candidate.artists or [])
    if _OFFICIAL_AUTHOR_RE.search(cand_art):
        return True
    if _OFFICIAL_TITLE_RE.search(candidate.title or ""):
        return True
    src_primary = _normalize(_FEAT_SPLIT_RE.split(" ".join(source.artists or []))[0]) if source.artists else ""
    cand_primary = _normalize(cand_art)
    if src_primary and cand_primary and src_primary == cand_primary:
        return True
    return False


def score_match(source: Track, candidate: Track) -> float:
    if source.isrc and candidate.isrc and source.isrc == candidate.isrc:
        return 100.0

    src_art_raw, src_title_raw = _split_artist_title(source)
    cand_art_raw, cand_title_raw = _split_artist_title(candidate)

    src_title = _normalize(src_title_raw)
    cand_title = _normalize(cand_title_raw)
    # Also try raw normalized title without dash-splitting in case song title itself has a hyphen
    cand_title_full = _normalize(candidate.title)
    src_title_full = _normalize(source.title)

    title_score = max(
        fuzz.token_sort_ratio(src_title, cand_title) if (src_title and cand_title) else 0.0,
        fuzz.token_sort_ratio(src_title_full, cand_title_full) if (src_title_full and cand_title_full) else 0.0,
    )

    # Extra penalty if candidate title contains lots of unrelated extra tokens (e.g. mashup / free beat)
    st_toks = _tokens(src_title)
    ct_toks = _tokens(cand_title)
    if st_toks and ct_toks:
        precision = len(st_toks & ct_toks) / len(ct_toks)
        recall = len(st_toks & ct_toks) / len(st_toks)
        if recall < 0.65:
            title_score *= 0.72
        if precision < 0.55:
            title_score -= 18.0

    src_artist = _normalize(src_art_raw)
    cand_artist = _normalize(cand_art_raw)
    cand_artist_raw = _normalize(" ".join(candidate.artists or []))
    if src_artist:
        a1 = fuzz.token_set_ratio(src_artist, cand_artist) if cand_artist else 0.0
        a2 = fuzz.token_set_ratio(src_artist, cand_artist_raw) if cand_artist_raw else 0.0
        artist_score = max(a1, a2)
        if primary_artist_overlap(source, candidate) == 0.0:
            artist_score *= 0.35
    else:
        artist_score = 70.0

    base = title_score * 0.62 + artist_score * 0.38

    # Strict version / sequel / modifier protection
    if has_unwanted_modifiers(source, candidate):
        base -= 60.0
    if has_sequel_mismatch(source, candidate):
        base -= 45.0

    # Strict duration scoring (uncensored versions match original length closely)
    if source.duration_ms > 0 and candidate.duration_ms > 0:
        diff_s = abs(source.duration_ms - candidate.duration_ms) / 1000.0
        if diff_s <= 2:
            base += 10.0
        elif diff_s <= 4:
            base += 6.0
        elif diff_s <= 8:
            base += 0.0
        elif diff_s <= 12:
            base -= 12.0
        elif diff_s <= 20:
            base -= 28.0
        else:
            base -= 55.0

    return round(max(0.0, min(100.0, base)), 1)


async def match_track_on_provider(
    source: Track, target_provider: MusicProvider, min_score: float = 65.0
) -> MatchedTrackResult:
    if source.provider == target_provider.id:
        return MatchedTrackResult(source=source, matched=source, score=100.0, status="kept_original")

    query = f"{source.artists[0] if source.artists else ''} {source.title}".strip()
    try:
        candidates = await target_provider.search(query, limit=8)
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
