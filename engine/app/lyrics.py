from __future__ import annotations

import asyncio
import base64
import html
import json
import re
from typing import Any, Optional

from .db import Database
from .i18n import tr
from .models import LyricLine, LyricsResult, LyricsSourceInfo
from .providers.base import MusicProvider
from .proxy_config import proxy_manager

_LRC_LINE_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")
_TOKEN_RE = re.compile(r"[a-zа-яё0-9]+")
_NOISE_RE = re.compile(
    r"\s*(?:[\(\[](official\s*(music\s*)?(video|audio|lyric|visualizer)|lyrics?\s*(video)?|текст(\s+песни)?|слова|"
    r"lyrics?\s*video\s*/\s*текст\s*песни|премьера(\s+трека)?([,\s]+\d{4})?|новинка([,\s]+\d{4})?|"
    r"(english|eng|rus|ru)\s*sub(title)?s?|sub(title)?s?|explicit|uncensored|clean(\s+ver\.?)?|radio\s+edit|"
    r"full\s*version|hd|4k|hq|mv|prod\.?[^\)\]]*|feat\.?[^\)\]]*|ft\.?[^\)\]]*|\d{4})[\)\]]|\b(?:feat|ft)\.?\s+.*$)",
    flags=re.IGNORECASE,
)
_DASH_SPLIT_RE = re.compile(r"\s+[—–-]\s+")
_KUWO_CREDIT_RE = re.compile(
    r"^\s*(?:written|lyrics?|music|produced?|composed?|arranged?|mixed?|mastered?|vocals?|feat)\s*(?:by)?\s*[:：]",
    flags=re.IGNORECASE,
)
_CJK_RE = re.compile(r"[\u3400-\u9fff]")
_DIFF_SENSITIVE_WORD_TOKENS = frozenset({
    "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x",
    "pt", "part", "remix", "rmx", "vip", "slowed", "reverb", "sped", "nightcore",
    "acoustic", "live", "instrumental", "karaoke", "demo", "edit", "rework",
    "cover", "version", "ver", "intro", "outro", "skit", "interlude",
})
_NETEASE_CREDIT_RE = re.compile(
    r"^\s*(?:制作人|作词|作曲|编曲|混音|母带|录音|监制|出品|发行|统筹|策划|和声|吉他|贝斯|鼓|弦乐|版权|音乐总监|监制|OP|SP|Lyrics?\s*by|Music\s*by|Produced?\s*by|Mixed?\s*by|Arranged?\s*by|Composed?\s*by)\s*[:：]",
    flags=re.IGNORECASE,
)

_BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
    )
}

LYRICS_SOURCES: tuple[tuple[str, str], ...] = (
    ("yandex", "Яндекс Музыка"),
    ("lrclib", "LRCLIB"),
    ("netease", "NetEase"),
    ("kugou", "Kugou"),
    ("kuwo", "Kuwo"),
    ("lyricsovh", "Lyrics.ovh"),
)
LYRICS_SOURCE_LABELS: dict[str, str] = dict(LYRICS_SOURCES)
LYRICS_SOURCE_IDS: set[str] = set(LYRICS_SOURCE_LABELS.keys())

# Priority order when picking the best auto-fetched source
_AUTO_PRIORITY = ("yandex", "lrclib", "netease", "kugou", "kuwo", "lyricsovh")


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
    cleaned = _NOISE_RE.sub("", title)
    return cleaned.strip() or title.strip()


def _clean_artist_for_search(artist: str) -> str:
    parts = [p.strip() for p in re.split(r"[,&/]|(?:\bfeat\.?\b|\bft\.?\b)", artist, flags=re.IGNORECASE) if p.strip()]
    return parts[0] if parts else artist.strip()


def _split_artist_title_for_lyrics(title: str, artist: str, provider_id: str) -> tuple[str, str]:
    """Parse 'Artist - Title' uploads common on SoundCloud & YouTube (where uploader != artist)."""
    raw_t = (title or "").strip()
    raw_a = (artist or "").strip()
    # Strip trailing '/On Dirty Diana ...' bilingual suffix if present after closing paren
    if "/" in raw_t and (")" in raw_t.split("/", 1)[0]):
        left_slash = raw_t.split("/", 1)[0].strip()
        if left_slash:
            raw_t = left_slash
    if provider_id in ("soundcloud", "youtube") or not raw_a:
        parts = _DASH_SPLIT_RE.split(raw_t, maxsplit=1)
        if len(parts) == 2:
            left, right = parts[0].strip(), parts[1].strip()
            if left and right and len(left) <= 42:
                return _clean_title_for_search(right), _clean_artist_for_search(left)
    return _clean_title_for_search(raw_t), _clean_artist_for_search(raw_a)


def _norm_tokens(text: str) -> set[str]:
    return set(_TOKEN_RE.findall((text or "").lower()))


def _sensitive_tokens(tokens: set[str]) -> set[str]:
    return {t for t in tokens if t.isdigit() or t in _DIFF_SENSITIVE_WORD_TOKENS}


def _match_score(
    target_title: str,
    target_artist: str,
    duration_ms: int,
    cand_title: str,
    cand_artist: str,
    cand_duration_ms: int = 0,
) -> Optional[float]:
    tt = _norm_tokens(_clean_title_for_search(target_title))
    ct = _norm_tokens(_clean_title_for_search(cand_title))
    if not tt or not ct:
        return None

    # Never match sequels/versions/numbers across different tracks (e.g. "Miura" vs "Miura 2")
    if _sensitive_tokens(tt) != _sensitive_tokens(ct):
        return None

    t_overlap = len(tt & ct) / len(tt)
    t_precision = len(tt & ct) / len(ct)
    if t_overlap < 0.8 or t_precision < 0.75:
        return None

    ta = _norm_tokens(target_artist)
    ca = _norm_tokens(cand_artist)
    a_overlap = len(ta & ca) / len(ta) if ta else 0.0
    dur_diff = abs(cand_duration_ms - duration_ms) if (duration_ms > 0 and cand_duration_ms > 0) else 0
    if dur_diff > 12000:
        return None
    dur_close = duration_ms > 0 and cand_duration_ms > 0 and dur_diff <= 6000

    # Strict gate: require artist token overlap OR exact title + matching duration
    if ta and a_overlap == 0 and not (t_overlap >= 1.0 and t_precision >= 1.0 and dur_close):
        return None

    score = t_overlap * 2.2 + t_precision * 1.4 + a_overlap * 1.8
    if duration_ms > 0 and cand_duration_ms > 0:
        diff_s = dur_diff / 1000.0
        score += max(0.0, 1.2 - diff_s / 10.0)
    return score


def _strip_netease_credits(lines: list[LyricLine]) -> list[LyricLine]:
    out: list[LyricLine] = []
    past_header = False
    for idx, line in enumerate(lines):
        if not past_header and idx < 12 and _NETEASE_CREDIT_RE.match(line.text):
            continue
        past_header = True
        out.append(line)
    return out or lines


def _base_cache_key(provider_id: str, track_id: str, title: str, artist: str) -> str:
    return f"v3:{provider_id}:{track_id}:{title.lower().strip()}:{artist.lower().strip()}"


def _src_cache_key(base_key: str, source_id: str) -> str:
    return f"{base_key}:src:{source_id}"


def _pref_cache_key(base_key: str) -> str:
    return f"{base_key}:pref"


def _load_cached_source(db: Database, base_key: str, source_id: str) -> Optional[LyricsResult]:
    payload = db.get_cached_lyrics(_src_cache_key(base_key, source_id))
    if not payload:
        return None
    try:
        res = LyricsResult.model_validate(payload)
        if res.found:
            res.source_id = source_id
            res.source = LYRICS_SOURCE_LABELS.get(source_id, res.source)
            return res
    except Exception:
        pass
    return None


def _save_cached_source(db: Database, base_key: str, source_id: str, result: LyricsResult) -> None:
    if not result.found:
        return
    clean = result.model_copy(
        update={
            "source_id": source_id,
            "source": LYRICS_SOURCE_LABELS.get(source_id, result.source),
            "sources": [],
        }
    )
    db.set_cached_lyrics(_src_cache_key(base_key, source_id), clean.model_dump())


def _build_sources_list(
    db: Database,
    base_key: str,
    checked: dict[str, Optional[LyricsResult]],
    yandex_available: bool,
) -> list[LyricsSourceInfo]:
    infos: list[LyricsSourceInfo] = []
    for sid, label in LYRICS_SOURCES:
        if sid in checked:
            res = checked[sid]
            if res and res.found:
                infos.append(
                    LyricsSourceInfo(
                        id=sid,
                        label=label,
                        synced=bool(res.synced),
                        status="synced" if res.synced else "plain",
                    )
                )
            else:
                infos.append(LyricsSourceInfo(id=sid, label=label, synced=None, status="missing"))
            continue

        cached = _load_cached_source(db, base_key, sid)
        if cached and cached.found:
            infos.append(
                LyricsSourceInfo(
                    id=sid,
                    label=label,
                    synced=bool(cached.synced),
                    status="synced" if cached.synced else "plain",
                )
            )
            continue

        if sid == "yandex" and not yandex_available:
            infos.append(LyricsSourceInfo(id=sid, label=label, synced=None, status="unavailable"))
            continue

        infos.append(LyricsSourceInfo(id=sid, label=label, synced=None, status="idle"))
    return infos


def _lrclib_to_result(data: dict[str, Any]) -> LyricsResult:
    synced = data.get("syncedLyrics")
    plain = data.get("plainLyrics")
    if synced:
        lines = parse_lrc(synced)
        if lines:
            return LyricsResult(
                found=True,
                synced=True,
                source="LRCLIB",
                source_id="lrclib",
                plain_lyrics=plain or "\n".join(l.text for l in lines),
                lines=lines,
            )
    if plain:
        return LyricsResult(
            found=True,
            synced=False,
            source="LRCLIB",
            source_id="lrclib",
            plain_lyrics=plain,
            lines=[],
        )
    return LyricsResult(found=False)


async def _fetch_yandex(
    providers: dict[str, MusicProvider],
    provider_id: str,
    track_id: str,
    clean_title: str,
    clean_artist: str,
    duration_ms: int,
) -> Optional[LyricsResult]:
    yp = providers.get("yandex")
    if not yp or not getattr(yp, "supports_lyrics", False):
        return None
    try:
        target_id: Optional[str] = track_id if provider_id == "yandex" else None
        if not target_id:
            search_fn = getattr(yp, "search_track_id_for_lyrics", None)
            if not search_fn:
                return None
            target_id = await search_fn(clean_title, clean_artist, duration_ms)
        if not target_id:
            return None
        res = await yp.get_lyrics(target_id)
        if res and res.found:
            res.source = tr("Яндекс Музыка", "Yandex Music")
            res.source_id = "yandex"
            return res
    except Exception:
        pass
    return None


async def _fetch_lrclib(
    clean_title: str,
    clean_artist: str,
    duration_ms: int,
) -> Optional[LyricsResult]:
    duration_s = round(duration_ms / 1000) if duration_ms > 0 else None
    try:
        async with proxy_manager.async_client(
            "lrclib", timeout=7.0, headers={"User-Agent": "UnisonPlayer/0.1"}
        ) as client:
            params: dict[str, str] = {"track_name": clean_title, "artist_name": clean_artist}
            if duration_s:
                params["duration"] = str(duration_s)
            resp = await client.get("https://lrclib.net/api/get", params=params)
            if resp.status_code == 200:
                res = _lrclib_to_result(resp.json())
                if res.found:
                    return res

            q = f"{clean_artist} {clean_title}".strip()
            sresp = await client.get("https://lrclib.net/api/search", params={"q": q})
            if sresp.status_code == 200:
                items = sresp.json() or []
                scored: list[tuple[float, bool, dict[str, Any]]] = []
                for item in items:
                    cand_title = item.get("trackName") or item.get("name") or ""
                    cand_artist = item.get("artistName") or ""
                    cand_dur_ms = int((item.get("duration") or 0) * 1000)
                    sc = _match_score(clean_title, clean_artist, duration_ms, cand_title, cand_artist, cand_dur_ms)
                    if sc is None:
                        continue
                    has_sync = bool(item.get("syncedLyrics"))
                    if has_sync or item.get("plainLyrics"):
                        scored.append((sc, has_sync, item))
                if scored:
                    # Prefer synced, then highest match score
                    scored.sort(key=lambda x: (1 if x[1] else 0, x[0]), reverse=True)
                    res = _lrclib_to_result(scored[0][2])
                    if res.found:
                        return res
    except Exception:
        pass
    return None


async def _fetch_netease(
    clean_title: str,
    clean_artist: str,
    duration_ms: int,
) -> Optional[LyricsResult]:
    q = f"{clean_artist} {clean_title}".strip()
    if not q:
        return None
    headers = {**_BROWSER_HEADERS, "Referer": "https://music.163.com"}
    try:
        async with proxy_manager.async_client("netease", timeout=7.0, headers=headers) as client:
            resp = await client.get(
                "https://music.163.com/api/search/get",
                params={"s": q, "type": 1, "limit": 8},
            )
            if resp.status_code != 200:
                return None
            songs = ((resp.json().get("result") or {}).get("songs")) or []
            scored: list[tuple[float, dict[str, Any]]] = []
            for s in songs:
                cand_title = s.get("name") or ""
                cand_artist = " ".join(a.get("name") or "" for a in (s.get("artists") or []))
                cand_dur = int(s.get("duration") or 0)
                sc = _match_score(clean_title, clean_artist, duration_ms, cand_title, cand_artist, cand_dur)
                if sc is not None:
                    scored.append((sc, s))
            if not scored:
                return None
            scored.sort(key=lambda x: x[0], reverse=True)

            # Try top 2 matched songs in case the first has no lyrics
            for _, song in scored[:2]:
                sid = song.get("id")
                if not sid:
                    continue
                lresp = await client.get(
                    "https://music.163.com/api/song/lyric",
                    params={"id": sid, "lv": 1},
                )
                if lresp.status_code != 200:
                    continue
                raw_lrc = ((lresp.json().get("lrc") or {}).get("lyric")) or ""
                if not raw_lrc.strip():
                    continue
                lines = _strip_netease_credits(parse_lrc(raw_lrc))
                if lines:
                    return LyricsResult(
                        found=True,
                        synced=True,
                        source="NetEase",
                        source_id="netease",
                        plain_lyrics="\n".join(l.text for l in lines),
                        lines=lines,
                    )
                plain = raw_lrc.strip()
                if plain:
                    return LyricsResult(
                        found=True,
                        synced=False,
                        source="NetEase",
                        source_id="netease",
                        plain_lyrics=plain,
                        lines=[],
                    )
    except Exception:
        pass
    return None


async def _fetch_kugou(
    clean_title: str,
    clean_artist: str,
    duration_ms: int,
) -> Optional[LyricsResult]:
    q = f"{clean_artist} {clean_title}".strip()
    if not q:
        return None
    try:
        async with proxy_manager.async_client("kugou", timeout=7.0, headers=_BROWSER_HEADERS) as client:
            resp = await client.get(
                "https://mobileservice.kugou.com/api/v3/search/song",
                params={"format": "json", "keyword": q, "page": 1, "pagesize": 8},
            )
            if resp.status_code != 200:
                return None
            items = ((resp.json().get("data") or {}).get("info")) or []
            scored: list[tuple[float, dict[str, Any]]] = []
            for item in items:
                cand_title = item.get("songname") or ""
                cand_artist = item.get("singername") or ""
                cand_dur = int(item.get("duration") or 0) * 1000
                sc = _match_score(clean_title, clean_artist, duration_ms, cand_title, cand_artist, cand_dur)
                if sc is not None:
                    scored.append((sc, item))
            if not scored:
                return None
            scored.sort(key=lambda x: x[0], reverse=True)

            best = scored[0][1]
            song_hash = best.get("hash") or ""
            dur_ms = int(best.get("duration") or 0) * 1000 or duration_ms
            sr = await client.get(
                "https://lyrics.kugou.com/search",
                params={
                    "ver": 1,
                    "man": "yes",
                    "client": "pc",
                    "keyword": f"{best.get('singername', '')} - {best.get('songname', '')}".strip(" -"),
                    "duration": dur_ms,
                    "hash": song_hash,
                },
            )
            if sr.status_code != 200:
                return None
            candidates = sr.json().get("candidates") or []
            if not candidates:
                return None
            cand = candidates[0]
            dr = await client.get(
                "https://lyrics.kugou.com/download",
                params={
                    "ver": 1,
                    "client": "pc",
                    "id": cand.get("id"),
                    "accesskey": cand.get("accesskey"),
                    "fmt": "lrc",
                    "charset": "utf8",
                },
            )
            if dr.status_code != 200:
                return None
            encoded = dr.json().get("content") or ""
            if not encoded:
                return None
            lrc = base64.b64decode(encoded).decode("utf-8", errors="replace").strip()
            lines = parse_lrc(lrc)
            if lines:
                return LyricsResult(
                    found=True,
                    synced=True,
                    source="Kugou",
                    source_id="kugou",
                    plain_lyrics="\n".join(l.text for l in lines),
                    lines=lines,
                )
            if lrc:
                return LyricsResult(
                    found=True,
                    synced=False,
                    source="Kugou",
                    source_id="kugou",
                    plain_lyrics=lrc,
                    lines=[],
                )
    except Exception:
        pass
    return None


async def _fetch_kuwo(
    clean_title: str,
    clean_artist: str,
    duration_ms: int,
) -> Optional[LyricsResult]:
    q = f"{clean_artist} {clean_title}".strip()
    if not q:
        return None
    headers = {**_BROWSER_HEADERS, "Referer": "https://www.kuwo.cn/"}
    try:
        async with proxy_manager.async_client("kuwo", timeout=7.0, headers=headers) as client:
            resp = await client.get(
                "https://search.kuwo.cn/r.s",
                params={
                    "client": "kt",
                    "all": q,
                    "pn": 0,
                    "rn": 8,
                    "rformat": "json",
                    "ft": "music",
                    "encoding": "utf8",
                    "vipver": "MUSIC_8.0.3.1",
                },
            )
            if resp.status_code != 200 or not resp.text.strip():
                return None
            raw_text = resp.text.strip()
            try:
                data = json.loads(raw_text)
            except Exception:
                # Kuwo sometimes emits single-quoted JSON strings
                data = json.loads(raw_text.replace("'", '"'))
            items = data.get("abslist") or []
            scored: list[tuple[float, str]] = []
            for item in items:
                cand_title = html.unescape(str(item.get("SONGNAME") or "")).replace("\xa0", " ").strip()
                cand_artist = (
                    html.unescape(str(item.get("ARTIST") or ""))
                    .replace("\\u0026", " & ")
                    .replace("\xa0", " ")
                    .strip()
                )
                try:
                    cand_dur = int(float(item.get("DURATION") or 0)) * 1000
                except (TypeError, ValueError):
                    cand_dur = 0
                sc = _match_score(clean_title, clean_artist, duration_ms, cand_title, cand_artist, cand_dur)
                if sc is None:
                    continue
                rid = str(item.get("MUSICRID") or "").replace("MUSIC_", "").strip()
                if rid:
                    scored.append((sc, rid))
            if not scored:
                return None
            scored.sort(key=lambda x: x[0], reverse=True)

            for _, rid in scored[:2]:
                lr = await client.get(
                    "https://kuwo.cn/openapi/v1/www/lyric/getlyric",
                    params={"musicId": rid},
                )
                if lr.status_code != 200:
                    continue
                lrclist = ((lr.json().get("data") or {}).get("lrclist")) or []
                if not lrclist:
                    continue
                lines: list[LyricLine] = []
                past_header = False
                skip_cjk_translations = not bool(_CJK_RE.search(f"{clean_title} {clean_artist}"))
                for idx, entry in enumerate(lrclist):
                    text = html.unescape(str(entry.get("lineLyric") or "")).replace("\xa0", " ").strip()
                    if not text:
                        continue
                    if not past_header and idx < 6:
                        if _KUWO_CREDIT_RE.match(text) or _NETEASE_CREDIT_RE.match(text):
                            continue
                        if idx == 0 and " - " in text and clean_title.lower() in text.lower():
                            continue
                    past_header = True
                    # Drop interleaved Chinese translation lines for non-CJK songs
                    if skip_cjk_translations and _CJK_RE.search(text):
                        continue
                    try:
                        ms = max(0, int(round(float(entry.get("time") or 0) * 1000)))
                    except (TypeError, ValueError):
                        ms = 0
                    lines.append(LyricLine(time_ms=ms, text=text))
                if len(lines) >= 2:
                    lines.sort(key=lambda l: l.time_ms)
                    return LyricsResult(
                        found=True,
                        synced=True,
                        source="Kuwo",
                        source_id="kuwo",
                        plain_lyrics="\n".join(l.text for l in lines),
                        lines=lines,
                    )
    except Exception:
        pass
    return None


async def _fetch_lyricsovh(
    clean_title: str,
    clean_artist: str,
) -> Optional[LyricsResult]:
    if not clean_title or not clean_artist:
        return None
    try:
        from urllib.parse import quote

        url = f"https://api.lyrics.ovh/v1/{quote(clean_artist)}/{quote(clean_title)}"
        async with proxy_manager.async_client("lyricsovh", timeout=6.0, headers=_BROWSER_HEADERS) as client:
            resp = await client.get(url)
            if resp.status_code != 200:
                return None
            plain = (resp.json().get("lyrics") or "").strip()
            if plain:
                # Collapse excessive blank lines
                plain = re.sub(r"\n{3,}", "\n\n", plain)
                return LyricsResult(
                    found=True,
                    synced=False,
                    source="Lyrics.ovh",
                    source_id="lyricsovh",
                    plain_lyrics=plain,
                    lines=[],
                )
    except Exception:
        pass
    return None


async def _fetch_by_source(
    source_id: str,
    providers: dict[str, MusicProvider],
    provider_id: str,
    track_id: str,
    clean_title: str,
    clean_artist: str,
    duration_ms: int,
) -> Optional[LyricsResult]:
    if source_id == "yandex":
        return await _fetch_yandex(providers, provider_id, track_id, clean_title, clean_artist, duration_ms)
    if source_id == "lrclib":
        return await _fetch_lrclib(clean_title, clean_artist, duration_ms)
    if source_id == "netease":
        return await _fetch_netease(clean_title, clean_artist, duration_ms)
    if source_id == "kugou":
        return await _fetch_kugou(clean_title, clean_artist, duration_ms)
    if source_id == "kuwo":
        return await _fetch_kuwo(clean_title, clean_artist, duration_ms)
    if source_id == "lyricsovh":
        return await _fetch_lyricsovh(clean_title, clean_artist)
    return None


async def fetch_lyrics(
    db: Database,
    providers: dict[str, MusicProvider],
    provider_id: str,
    track_id: str,
    title: str,
    artist: str,
    duration_ms: int = 0,
    source: Optional[str] = None,
    alt_title: Optional[str] = None,
    alt_artist: Optional[str] = None,
    priority_order: Optional[list[str]] = None,
) -> LyricsResult:
    # Build effective auto priority respecting user settings, preserving any missing known sources
    effective_priority: list[str] = []
    for sid in (priority_order or []):
        s = str(sid).strip().lower()
        if s in LYRICS_SOURCE_IDS and s not in effective_priority:
            effective_priority.append(s)
    for sid in _AUTO_PRIORITY:
        if sid not in effective_priority:
            effective_priority.append(sid)

    base_key = _base_cache_key(provider_id, track_id, title, artist)
    clean_title, clean_artist = _split_artist_title_for_lyrics(title, artist, provider_id)
    alt_pair: Optional[tuple[str, str]] = None
    if alt_title and alt_title.strip():
        at, aa = _split_artist_title_for_lyrics(alt_title, alt_artist or artist, "")
        if at and (at.lower() != clean_title.lower() or aa.lower() != clean_artist.lower()):
            alt_pair = (at, aa or clean_artist)

    yp = providers.get("yandex")
    yandex_available = bool(yp and getattr(yp, "supports_lyrics", False) and (provider_id == "yandex" or yp.is_connected()))

    checked: dict[str, Optional[LyricsResult]] = {}

    async def _fetch_with_alt(sid: str) -> Optional[LyricsResult]:
        res = await _fetch_by_source(sid, providers, provider_id, track_id, clean_title, clean_artist, duration_ms)
        if (not res or not res.found) and alt_pair is not None:
            res = await _fetch_by_source(sid, providers, provider_id, "", alt_pair[0], alt_pair[1], duration_ms)
        return res

    # Explicit user source selection
    if source:
        req_id = source.strip().lower()
        if req_id not in LYRICS_SOURCE_IDS:
            return LyricsResult(
                found=False,
                sources=_build_sources_list(db, base_key, checked, yandex_available),
            )
        cached = _load_cached_source(db, base_key, req_id)
        if cached and cached.found:
            checked[req_id] = cached
            db.set_cached_lyrics(_pref_cache_key(base_key), {"source_id": req_id})
            return cached.model_copy(
                update={"sources": _build_sources_list(db, base_key, checked, yandex_available)}
            )

        res = await _fetch_with_alt(req_id)
        checked[req_id] = res if (res and res.found) else None
        if res and res.found:
            _save_cached_source(db, base_key, req_id, res)
            db.set_cached_lyrics(_pref_cache_key(base_key), {"source_id": req_id})
            return res.model_copy(
                update={
                    "source_id": req_id,
                    "source": LYRICS_SOURCE_LABELS.get(req_id, res.source),
                    "sources": _build_sources_list(db, base_key, checked, yandex_available),
                }
            )
        return LyricsResult(
            found=False,
            synced=False,
            source=LYRICS_SOURCE_LABELS.get(req_id, req_id),
            source_id=req_id,
            lines=[],
            sources=_build_sources_list(db, base_key, checked, yandex_available),
        )

    # Auto mode: respect user's preferred source for this track if already saved
    pref_payload = db.get_cached_lyrics(_pref_cache_key(base_key))
    pref_id = (pref_payload or {}).get("source_id") if isinstance(pref_payload, dict) else None
    if pref_id in LYRICS_SOURCE_IDS:
        pref_cached = _load_cached_source(db, base_key, pref_id)
        if pref_cached and pref_cached.found:
            checked[pref_id] = pref_cached
            return pref_cached.model_copy(
                update={"sources": _build_sources_list(db, base_key, checked, yandex_available)}
            )

    # Check if we already have cached synced result (instant playback)
    for sid in effective_priority:
        c = _load_cached_source(db, base_key, sid)
        if c and c.found:
            checked[sid] = c
    best_cached_synced = next((checked[sid] for sid in effective_priority if checked.get(sid) and checked[sid].synced), None)
    if best_cached_synced:
        return best_cached_synced.model_copy(
            update={"sources": _build_sources_list(db, base_key, checked, yandex_available)}
        )

    # 1. Native Yandex lookup first (single call — reused if only plain)
    if provider_id == "yandex" and "yandex" not in checked:
        native = await _fetch_with_alt("yandex")
        checked["yandex"] = native if (native and native.found) else None
        if native and native.found:
            _save_cached_source(db, base_key, "yandex", native)
            if native.synced:
                return native.model_copy(
                    update={"sources": _build_sources_list(db, base_key, checked, yandex_available)}
                )

    # 2. Fetch synced-capable sources in parallel (skip ones already cached)
    to_query: list[str] = []
    for sid in ("lrclib", "netease", "kugou", "kuwo"):
        if sid not in checked:
            to_query.append(sid)
    if provider_id != "yandex" and yandex_available and "yandex" not in checked:
        to_query.append("yandex")

    if to_query:
        results = await asyncio.gather(
            *(_fetch_with_alt(sid) for sid in to_query),
            return_exceptions=True,
        )
        for sid, res in zip(to_query, results):
            if isinstance(res, LyricsResult) and res.found:
                checked[sid] = res
                _save_cached_source(db, base_key, sid, res)
            else:
                checked[sid] = None

    # Prefer synced by priority order
    for sid in effective_priority:
        r = checked.get(sid)
        if r and r.found and r.synced:
            return r.model_copy(
                update={"sources": _build_sources_list(db, base_key, checked, yandex_available)}
            )

    # Fallback to any plain lyrics we already got
    for sid in effective_priority:
        r = checked.get(sid)
        if r and r.found:
            return r.model_copy(
                update={"sources": _build_sources_list(db, base_key, checked, yandex_available)}
            )

    # 3. Last resort plain lyrics from Lyrics.ovh
    if "lyricsovh" not in checked:
        ovh = await _fetch_with_alt("lyricsovh")
        checked["lyricsovh"] = ovh if (ovh and ovh.found) else None
        if ovh and ovh.found:
            _save_cached_source(db, base_key, "lyricsovh", ovh)
            return ovh.model_copy(
                update={"sources": _build_sources_list(db, base_key, checked, yandex_available)}
            )

    return LyricsResult(
        found=False,
        synced=False,
        lines=[],
        sources=_build_sources_list(db, base_key, checked, yandex_available),
    )
