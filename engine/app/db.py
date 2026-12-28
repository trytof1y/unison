from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from .crypto_store import TokenCipher
from .models import (
    AccountProfile,
    PlaylistDetail,
    PlaylistSummary,
    PlaylistTrack,
    SettingsPayload,
    Track,
)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.data_dir / "unison.db"
        self.cipher = TokenCipher(self.data_dir)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.executescript(
                """
                PRAGMA journal_mode=WAL;
                PRAGMA foreign_keys=ON;

                CREATE TABLE IF NOT EXISTS accounts (
                    provider TEXT PRIMARY KEY,
                    token_encrypted TEXT NOT NULL,
                    profile_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS playlists (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT,
                    cover_url TEXT,
                    source_provider TEXT DEFAULT 'local',
                    source_playlist_id TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS playlist_tracks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    playlist_id TEXT NOT NULL,
                    position INTEGER NOT NULL,
                    provider TEXT NOT NULL,
                    track_id TEXT NOT NULL,
                    track_json TEXT NOT NULL,
                    added_at TEXT NOT NULL,
                    FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_playlist_tracks_pid
                    ON playlist_tracks(playlist_id, position);

                CREATE TABLE IF NOT EXISTS liked_tracks (
                    provider TEXT NOT NULL,
                    track_id TEXT NOT NULL,
                    track_json TEXT NOT NULL,
                    added_at TEXT NOT NULL,
                    PRIMARY KEY (provider, track_id)
                );

                CREATE TABLE IF NOT EXISTS play_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    provider TEXT NOT NULL,
                    track_id TEXT NOT NULL,
                    track_json TEXT NOT NULL,
                    played_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS lyrics_cache (
                    cache_key TEXT PRIMARY KEY,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS blacklist_rules (
                    original_uid TEXT PRIMARY KEY,
                    action TEXT NOT NULL,
                    original_json TEXT NOT NULL,
                    replacement_json TEXT,
                    note TEXT,
                    created_at TEXT NOT NULL
                );
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # ---- Accounts ----
    def save_account(self, provider: str, token: str, profile: AccountProfile) -> None:
        enc = self.cipher.encrypt(token)
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO accounts (provider, token_encrypted, profile_json, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(provider) DO UPDATE SET
                    token_encrypted=excluded.token_encrypted,
                    profile_json=excluded.profile_json,
                    updated_at=excluded.updated_at
                """,
                (provider, enc, profile.model_dump_json(), _utc_now()),
            )
            self._conn.commit()

    def get_account_token(self, provider: str) -> Optional[str]:
        with self._lock:
            row = self._conn.execute(
                "SELECT token_encrypted FROM accounts WHERE provider = ?", (provider,)
            ).fetchone()
            if not row:
                return None
            return self.cipher.decrypt(row["token_encrypted"])

    def get_account_profile(self, provider: str) -> Optional[AccountProfile]:
        with self._lock:
            row = self._conn.execute(
                "SELECT profile_json FROM accounts WHERE provider = ?", (provider,)
            ).fetchone()
            if not row:
                return None
            return AccountProfile.model_validate_json(row["profile_json"])

    def delete_account(self, provider: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM accounts WHERE provider = ?", (provider,))
            self._conn.commit()

    # ---- Playlists ----
    def list_playlists(self) -> list[PlaylistSummary]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT p.*, COUNT(pt.id) AS track_count
                FROM playlists p
                LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
                GROUP BY p.id
                ORDER BY p.updated_at DESC
                """
            ).fetchall()
            result: list[PlaylistSummary] = []
            for r in rows:
                cover = r["cover_url"]
                if not cover:
                    first = self._conn.execute(
                        "SELECT track_json FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC LIMIT 1",
                        (r["id"],),
                    ).fetchone()
                    if first:
                        t = json.loads(first["track_json"])
                        cover = t.get("artwork_url")
                result.append(
                    PlaylistSummary(
                        id=r["id"],
                        name=r["name"],
                        description=r["description"],
                        cover_url=cover,
                        track_count=r["track_count"],
                        provider=r["source_provider"] or "local",
                        source_playlist_id=r["source_playlist_id"],
                        updated_at=r["updated_at"],
                    )
                )
            return result

    def create_playlist(
        self,
        name: str,
        description: Optional[str] = None,
        cover_url: Optional[str] = None,
        source_provider: str = "local",
        source_playlist_id: Optional[str] = None,
    ) -> PlaylistDetail:
        pid = uuid.uuid4().hex[:12]
        now = _utc_now()
        with self._lock:
            # Avoid duplicating synced source playlist by updating if exists
            if source_provider != "local" and source_playlist_id:
                existing = self._conn.execute(
                    "SELECT id FROM playlists WHERE source_provider = ? AND source_playlist_id = ?",
                    (source_provider, source_playlist_id),
                ).fetchone()
                if existing:
                    pid = existing["id"]
                    self._conn.execute(
                        "UPDATE playlists SET name=?, description=?, cover_url=?, updated_at=? WHERE id=?",
                        (name, description, cover_url, now, pid),
                    )
                    self._conn.commit()
                    detail = self.get_playlist(pid)
                    assert detail is not None
                    return detail

            self._conn.execute(
                """
                INSERT INTO playlists (id, name, description, cover_url, source_provider, source_playlist_id, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (pid, name, description, cover_url, source_provider, source_playlist_id, now, now),
            )
            self._conn.commit()
        return PlaylistDetail(
            id=pid,
            name=name,
            description=description,
            cover_url=cover_url,
            track_count=0,
            provider=source_provider,
            source_playlist_id=source_playlist_id,
            updated_at=now,
            tracks=[],
        )

    def get_playlist(self, playlist_id: str) -> Optional[PlaylistDetail]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM playlists WHERE id = ?", (playlist_id,)
            ).fetchone()
            if not row:
                return None
            trows = self._conn.execute(
                "SELECT * FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC, id ASC",
                (playlist_id,),
            ).fetchall()
            tracks: list[PlaylistTrack] = []
            for idx, tr in enumerate(trows):
                data = json.loads(tr["track_json"])
                data["position"] = idx
                data["added_at"] = tr["added_at"]
                tracks.append(PlaylistTrack.model_validate(data))
            cover = row["cover_url"] or (tracks[0].artwork_url if tracks else None)
            return PlaylistDetail(
                id=row["id"],
                name=row["name"],
                description=row["description"],
                cover_url=cover,
                track_count=len(tracks),
                provider=row["source_provider"] or "local",
                source_playlist_id=row["source_playlist_id"],
                updated_at=row["updated_at"],
                tracks=tracks,
            )

    def update_playlist(
        self, playlist_id: str, name: str, description: Optional[str] = None
    ) -> Optional[PlaylistDetail]:
        with self._lock:
            cur = self._conn.execute(
                "UPDATE playlists SET name = ?, description = ?, updated_at = ? WHERE id = ?",
                (name, description, _utc_now(), playlist_id),
            )
            self._conn.commit()
            if cur.rowcount == 0:
                return None
        return self.get_playlist(playlist_id)

    def delete_playlist(self, playlist_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM playlists WHERE id = ?", (playlist_id,))
            self._conn.commit()
            return cur.rowcount > 0

    def add_track_to_playlist(self, playlist_id: str, track: Track) -> Optional[PlaylistDetail]:
        now = _utc_now()
        with self._lock:
            exists = self._conn.execute(
                "SELECT id FROM playlists WHERE id = ?", (playlist_id,)
            ).fetchone()
            if not exists:
                return None
            max_pos = self._conn.execute(
                "SELECT COALESCE(MAX(position), -1) AS m FROM playlist_tracks WHERE playlist_id = ?",
                (playlist_id,),
            ).fetchone()["m"]
            self._conn.execute(
                """
                INSERT INTO playlist_tracks (playlist_id, position, provider, track_id, track_json, added_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (playlist_id, max_pos + 1, track.provider, track.track_id, track.model_dump_json(), now),
            )
            self._conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (now, playlist_id))
            self._conn.commit()
        return self.get_playlist(playlist_id)

    def replace_playlist_tracks(self, playlist_id: str, tracks: list[Track]) -> Optional[PlaylistDetail]:
        now = _utc_now()
        with self._lock:
            exists = self._conn.execute(
                "SELECT id FROM playlists WHERE id = ?", (playlist_id,)
            ).fetchone()
            if not exists:
                return None
            self._conn.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?", (playlist_id,))
            for pos, track in enumerate(tracks):
                self._conn.execute(
                    """
                    INSERT INTO playlist_tracks (playlist_id, position, provider, track_id, track_json, added_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (playlist_id, pos, track.provider, track.track_id, track.model_dump_json(), now),
                )
            self._conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (now, playlist_id))
            self._conn.commit()
        return self.get_playlist(playlist_id)

    def remove_track_from_playlist(
        self, playlist_id: str, provider: str, track_id: str
    ) -> Optional[PlaylistDetail]:
        with self._lock:
            self._conn.execute(
                """
                DELETE FROM playlist_tracks
                WHERE id = (
                    SELECT id FROM playlist_tracks
                    WHERE playlist_id = ? AND provider = ? AND track_id = ?
                    ORDER BY position ASC LIMIT 1
                )
                """,
                (playlist_id, provider, track_id),
            )
            self._conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (_utc_now(), playlist_id))
            self._conn.commit()
        return self.get_playlist(playlist_id)

    def reorder_playlist_tracks(
        self, playlist_id: str, ordered_uids: list[str]
    ) -> Optional[PlaylistDetail]:
        detail = self.get_playlist(playlist_id)
        if not detail:
            return None
        by_uid: dict[str, list[PlaylistTrack]] = {}
        for t in detail.tracks:
            by_uid.setdefault(t.uid, []).append(t)
        new_order: list[Track] = []
        for uid in ordered_uids:
            if uid in by_uid and by_uid[uid]:
                new_order.append(by_uid[uid].pop(0))
        for remaining in by_uid.values():
            new_order.extend(remaining)
        return self.replace_playlist_tracks(playlist_id, new_order)

    # ---- Liked Tracks ----
    def list_liked_tracks(self) -> list[Track]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT track_json FROM liked_tracks ORDER BY added_at DESC"
            ).fetchall()
            return [Track.model_validate_json(r["track_json"]) for r in rows]

    def toggle_liked(self, track: Track) -> bool:
        with self._lock:
            row = self._conn.execute(
                "SELECT 1 FROM liked_tracks WHERE provider = ? AND track_id = ?",
                (track.provider, track.track_id),
            ).fetchone()
            if row:
                self._conn.execute(
                    "DELETE FROM liked_tracks WHERE provider = ? AND track_id = ?",
                    (track.provider, track.track_id),
                )
                self._conn.commit()
                return False
            self._conn.execute(
                """
                INSERT INTO liked_tracks (provider, track_id, track_json, added_at)
                VALUES (?, ?, ?, ?)
                """,
                (track.provider, track.track_id, track.model_dump_json(), _utc_now()),
            )
            self._conn.commit()
            return True

    # ---- History ----
    def add_history(self, track: Track) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO play_history (provider, track_id, track_json, played_at) VALUES (?, ?, ?, ?)",
                (track.provider, track.track_id, track.model_dump_json(), _utc_now()),
            )
            # Keep last 2000 entries for rich listening stats
            self._conn.execute(
                """
                DELETE FROM play_history
                WHERE id NOT IN (SELECT id FROM play_history ORDER BY id DESC LIMIT 2000)
                """
            )
            self._conn.commit()

    def list_history(self, limit: int = 50) -> list[Track]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT track_json FROM play_history ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
            return [Track.model_validate_json(r["track_json"]) for r in rows]

    def get_listening_stats(self, period: str = "30d") -> dict[str, Any]:
        from collections import Counter
        from datetime import timedelta

        now = datetime.now(timezone.utc)
        cutoff: Optional[datetime] = None
        if period == "7d":
            cutoff = now - timedelta(days=7)
        elif period == "30d":
            cutoff = now - timedelta(days=30)

        with self._lock:
            rows = self._conn.execute(
                "SELECT provider, track_id, track_json, played_at FROM play_history ORDER BY id DESC"
            ).fetchall()

        total_plays = 0
        total_ms = 0
        track_counts: Counter[str] = Counter()
        track_objs: dict[str, dict[str, Any]] = {}
        artist_counts: Counter[str] = Counter()
        artist_ms: Counter[str] = Counter()
        artist_covers: dict[str, Optional[str]] = {}
        provider_counts: Counter[str] = Counter()
        day_counts: Counter[str] = Counter()
        hour_counts: Counter[int] = Counter()

        for r in rows:
            played_raw = r["played_at"] or ""
            dt: Optional[datetime] = None
            try:
                dt = datetime.fromisoformat(played_raw.replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
            except Exception:
                dt = None
            if cutoff and dt and dt < cutoff:
                continue

            try:
                tdata = json.loads(r["track_json"])
            except Exception:
                continue
            if not isinstance(tdata, dict):
                continue

            total_plays += 1
            dur = int(tdata.get("duration_ms") or 0)
            total_ms += max(0, dur)
            prov = str(r["provider"] or tdata.get("provider") or "unknown")
            provider_counts[prov] += 1

            uid = f"{prov}:{r['track_id']}"
            track_counts[uid] += 1
            if uid not in track_objs:
                track_objs[uid] = tdata

            for a in (tdata.get("artists") or []):
                name = str(a).strip()
                if not name:
                    continue
                artist_counts[name] += 1
                artist_ms[name] += max(0, dur)
                if name not in artist_covers and tdata.get("artwork_url"):
                    artist_covers[name] = tdata.get("artwork_url")

            if dt:
                local_dt = dt.astimezone()
                day_counts[local_dt.strftime("%Y-%m-%d")] += 1
                hour_counts[local_dt.hour] += 1

        # Build continuous trailing day series (7 or 14 days)
        days_window = 7 if period == "7d" else 14
        local_today = now.astimezone().date()
        by_day = []
        for i in range(days_window - 1, -1, -1):
            d = local_today - timedelta(days=i)
            key = d.strftime("%Y-%m-%d")
            by_day.append({"date": key, "label": d.strftime("%d.%m"), "count": int(day_counts.get(key, 0))})

        by_hour = [{"hour": h, "count": int(hour_counts.get(h, 0))} for h in range(24)]

        top_tracks = [
            {"track": track_objs[uid], "plays": cnt}
            for uid, cnt in track_counts.most_common(10)
        ]
        top_artists = [
            {
                "name": name,
                "plays": cnt,
                "total_ms": int(artist_ms.get(name, 0)),
                "artwork_url": artist_covers.get(name),
            }
            for name, cnt in artist_counts.most_common(10)
        ]
        by_provider = [
            {"provider": p, "plays": cnt}
            for p, cnt in provider_counts.most_common()
        ]

        return {
            "period": period,
            "total_plays": total_plays,
            "total_ms": total_ms,
            "unique_tracks": len(track_counts),
            "unique_artists": len(artist_counts),
            "top_tracks": top_tracks,
            "top_artists": top_artists,
            "by_provider": by_provider,
            "by_day": by_day,
            "by_hour": by_hour,
        }

    # ---- BLACK LIST Manual Pin / Whitelist Rules ----
    def list_blacklist_rules(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM blacklist_rules ORDER BY created_at DESC"
            ).fetchall()
            out: list[dict[str, Any]] = []
            for r in rows:
                try:
                    orig = json.loads(r["original_json"])
                    repl = json.loads(r["replacement_json"]) if r["replacement_json"] else None
                except Exception:
                    continue
                out.append({
                    "original_uid": r["original_uid"],
                    "action": r["action"],
                    "original_track": orig,
                    "replacement_track": repl,
                    "note": r["note"],
                    "created_at": r["created_at"],
                })
            return out

    def get_blacklist_rule(self, original_uid: str) -> Optional[dict[str, Any]]:
        with self._lock:
            r = self._conn.execute(
                "SELECT * FROM blacklist_rules WHERE original_uid = ?",
                (original_uid,),
            ).fetchone()
            if not r:
                return None
            try:
                orig = json.loads(r["original_json"])
                repl = json.loads(r["replacement_json"]) if r["replacement_json"] else None
            except Exception:
                return None
            return {
                "original_uid": r["original_uid"],
                "action": r["action"],
                "original_track": orig,
                "replacement_track": repl,
                "note": r["note"],
                "created_at": r["created_at"],
            }

    def save_blacklist_rule(
        self,
        original_track: Track,
        action: str,
        replacement_track: Optional[Track] = None,
        note: Optional[str] = None,
    ) -> dict[str, Any]:
        uid = original_track.uid
        now = _utc_now()
        repl_json = replacement_track.model_dump_json() if replacement_track else None
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO blacklist_rules (original_uid, action, original_json, replacement_json, note, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(original_uid) DO UPDATE SET
                    action=excluded.action,
                    original_json=excluded.original_json,
                    replacement_json=excluded.replacement_json,
                    note=excluded.note,
                    created_at=excluded.created_at
                """,
                (uid, action, original_track.model_dump_json(), repl_json, note, now),
            )
            self._conn.commit()
        return {
            "original_uid": uid,
            "action": action,
            "original_track": original_track.model_dump(),
            "replacement_track": replacement_track.model_dump() if replacement_track else None,
            "note": note,
            "created_at": now,
        }

    def delete_blacklist_rule(self, original_uid: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "DELETE FROM blacklist_rules WHERE original_uid = ?",
                (original_uid,),
            )
            self._conn.commit()
            return bool(cur.rowcount)

    # ---- Lyrics Cache ----
    def get_cached_lyrics(self, key: str) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT payload_json FROM lyrics_cache WHERE cache_key = ?", (key,)
            ).fetchone()
            return json.loads(row["payload_json"]) if row else None

    def set_cached_lyrics(self, key: str, payload: dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO lyrics_cache (cache_key, payload_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    payload_json=excluded.payload_json,
                    updated_at=excluded.updated_at
                """,
                (key, json.dumps(payload, ensure_ascii=False), _utc_now()),
            )
            self._conn.commit()

    # ---- Settings ----
    def get_settings(self) -> SettingsPayload:
        with self._lock:
            row = self._conn.execute(
                "SELECT value_json FROM settings WHERE key = 'app'"
            ).fetchone()
            if not row:
                return SettingsPayload()
            return SettingsPayload.model_validate_json(row["value_json"])

    def save_settings(self, settings: SettingsPayload) -> SettingsPayload:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO settings (key, value_json)
                VALUES ('app', ?)
                ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json
                """,
                (settings.model_dump_json(),),
            )
            self._conn.commit()
            return settings

    def get_ui_state(self) -> dict[str, Any]:
        with self._lock:
            row = self._conn.execute(
                "SELECT value_json FROM settings WHERE key = 'ui_state'"
            ).fetchone()
            if not row:
                return {}
            try:
                data = json.loads(row["value_json"])
                return data if isinstance(data, dict) else {}
            except Exception:
                return {}

    def save_ui_state(self, state: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO settings (key, value_json)
                VALUES ('ui_state', ?)
                ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json
                """,
                (json.dumps(state, ensure_ascii=False),),
            )
            self._conn.commit()
            return state

    def patch_ui_position(self, current_index: int, current_time_ms: int) -> None:
        """Lightweight position/index update without re-serializing or validating 200 tracks."""
        with self._lock:
            row = self._conn.execute(
                "SELECT value_json FROM settings WHERE key = 'ui_state'"
            ).fetchone()
            if not row:
                return
            try:
                data = json.loads(row["value_json"])
                if not isinstance(data, dict):
                    return
            except Exception:
                return
            data["current_index"] = int(current_index)
            data["current_time_ms"] = max(0, int(current_time_ms))
            self._conn.execute(
                "UPDATE settings SET value_json = ? WHERE key = 'ui_state'",
                (json.dumps(data, ensure_ascii=False),),
            )
            self._conn.commit()

    def clear_lyrics_cache(self) -> int:
        with self._lock:
            cur = self._conn.execute("DELETE FROM lyrics_cache WHERE cache_key NOT LIKE 'custom:%'")
            self._conn.commit()
            return int(cur.rowcount or 0)

    def get_custom_lyrics(self, provider: str, track_id: str) -> Optional[str]:
        key = f"custom:{provider}:{track_id}"
        with self._lock:
            row = self._conn.execute(
                "SELECT payload_json FROM lyrics_cache WHERE cache_key = ?", (key,)
            ).fetchone()
            if not row:
                return None
            try:
                data = json.loads(row["payload_json"])
                text = data.get("plain_lyrics") if isinstance(data, dict) else None
                return str(text) if text else None
            except Exception:
                return None

    def save_custom_lyrics(self, provider: str, track_id: str, text: str) -> None:
        key = f"custom:{provider}:{track_id}"
        payload = json.dumps({"plain_lyrics": text, "source": "Genius"}, ensure_ascii=False)
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO lyrics_cache (cache_key, payload_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (key, payload, _utc_now()),
            )
            self._conn.commit()

    def delete_custom_lyrics(self, provider: str, track_id: str) -> None:
        key = f"custom:{provider}:{track_id}"
        with self._lock:
            self._conn.execute("DELETE FROM lyrics_cache WHERE cache_key = ?", (key,))
            self._conn.commit()

    def get_cached_lyrics_flags(self, uids: Optional[set[str]] = None) -> dict[str, dict[str, bool]]:
        """Return { '<provider>:<track_id>': {'has_lyrics': True, 'has_sync_lyrics': bool} } from v3 lyrics_cache."""
        flags: dict[str, dict[str, bool]] = {}
        with self._lock:
            rows = self._conn.execute(
                "SELECT cache_key, payload_json FROM lyrics_cache WHERE cache_key LIKE 'v3:%:src:%'"
            ).fetchall()
            for r in rows:
                ck: str = r["cache_key"]
                parts = ck.split(":", 3)
                if len(parts) < 4:
                    continue
                uid = f"{parts[1]}:{parts[2]}"
                if uids is not None and uid not in uids:
                    continue
                try:
                    payload = json.loads(r["payload_json"])
                except Exception:
                    continue
                if not isinstance(payload, dict) or not payload.get("found"):
                    continue
                synced = bool(payload.get("synced"))
                prev = flags.get(uid)
                if prev is None:
                    flags[uid] = {"has_lyrics": True, "has_sync_lyrics": synced}
                elif synced and not prev["has_sync_lyrics"]:
                    prev["has_sync_lyrics"] = True
        return flags
