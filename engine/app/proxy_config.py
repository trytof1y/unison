from __future__ import annotations

import time
from typing import Any, Literal, Optional
from urllib.parse import urlparse

import httpx

ProxyScope = Literal["foreign", "youtube_soundcloud", "soundcloud", "youtube", "all"]

FOREIGN_SERVICES = {"youtube", "soundcloud", "spotify", "lrclib", "lyricsovh", "generic_foreign"}
YT_SC_SERVICES = {"youtube", "soundcloud"}
SOUNDCLOUD_SERVICES = {"soundcloud"}
YOUTUBE_SERVICES = {"youtube"}


def validate_proxy_url(url: str) -> str:
    cleaned = url.strip()
    if not cleaned:
        return ""
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in ("http", "https", "socks5", "socks5h", "socks4"):
        raise ValueError(
            "Неподдерживаемая схема прокси. Используйте http://, https://, socks5:// или socks5h://"
        )
    if not parsed.hostname:
        raise ValueError("Укажите адрес и порт прокси (например: socks5://127.0.0.1:10808)")
    return cleaned


def mask_proxy_url(url: str) -> str:
    if not url or "@" not in url:
        return url
    try:
        parsed = urlparse(url)
        host = parsed.hostname or ""
        port = f":{parsed.port}" if parsed.port else ""
        return f"{parsed.scheme}://***@{host}{port}"
    except Exception:
        return url


class ProxyManager:
    """Global runtime proxy config shared across httpx, yt-dlp, ffmpeg and Yandex client."""

    def __init__(self) -> None:
        self.enabled: bool = False
        self.url: str = ""
        self.scope: ProxyScope = "foreign"

    def configure(self, enabled: bool, url: str, scope: ProxyScope = "foreign") -> None:
        self.enabled = bool(enabled)
        self.url = url.strip()
        self.scope = (
            scope
            if scope in ("foreign", "youtube_soundcloud", "soundcloud", "youtube", "all")
            else "foreign"
        )

    def get_for(self, service: str) -> Optional[str]:
        if not self.enabled or not self.url:
            return None
        svc = service.lower()
        if self.scope == "all":
            return self.url
        if self.scope == "foreign":
            return self.url if svc in FOREIGN_SERVICES else None
        if self.scope == "youtube_soundcloud":
            return self.url if svc in YT_SC_SERVICES else None
        if self.scope == "soundcloud":
            return self.url if svc in SOUNDCLOUD_SERVICES else None
        if self.scope == "youtube":
            return self.url if svc in YOUTUBE_SERVICES else None
        return None

    def get_http_proxy_for_ffmpeg(self, service: str) -> Optional[str]:
        p = self.get_for(service)
        if not p:
            return None
        # ffmpeg's -http_proxy supports http:// and https:// only
        if p.lower().startswith(("http://", "https://")):
            return p
        return None

    def async_client(self, service: str, **kwargs: Any) -> httpx.AsyncClient:
        proxy = self.get_for(service)
        if proxy:
            kwargs.setdefault("proxy", proxy)
        return httpx.AsyncClient(**kwargs)


proxy_manager = ProxyManager()


async def test_proxy_connection(raw_url: str) -> dict[str, Any]:
    url = validate_proxy_url(raw_url)
    if not url:
        raise ValueError("Введите адрес прокси для проверки.")

    result: dict[str, Any] = {
        "ok": False,
        "proxy": mask_proxy_url(url),
        "youtube_ok": False,
        "youtube_ms": None,
        "soundcloud_ok": False,
        "soundcloud_ms": None,
        "exit_ip": None,
        "error": None,
    }
    try:
        async with httpx.AsyncClient(proxy=url, timeout=10.0, follow_redirects=True) as client:
            # 1. Check exit IP
            try:
                ip_resp = await client.get("https://api.ipify.org?format=json")
                if ip_resp.status_code == 200:
                    result["exit_ip"] = ip_resp.json().get("ip")
            except Exception:
                pass

            # 2. Check YouTube reachability
            t0 = time.perf_counter()
            try:
                yt_resp = await client.get("https://www.youtube.com/generate_204")
                result["youtube_ok"] = yt_resp.status_code in (200, 204)
                result["youtube_ms"] = int((time.perf_counter() - t0) * 1000)
            except Exception as exc:
                result["error"] = f"YouTube: {exc.__class__.__name__}"

            # 3. Check SoundCloud reachability
            t1 = time.perf_counter()
            try:
                sc_resp = await client.head("https://soundcloud.com")
                result["soundcloud_ok"] = sc_resp.status_code < 500
                result["soundcloud_ms"] = int((time.perf_counter() - t1) * 1000)
            except Exception as exc:
                prev = result["error"]
                sc_err = f"SoundCloud: {exc.__class__.__name__}"
                result["error"] = f"{prev}; {sc_err}" if prev else sc_err

        result["ok"] = bool(result["youtube_ok"] or result["soundcloud_ok"] or result["exit_ip"])
        if not result["ok"] and not result["error"]:
            result["error"] = "Прокси не ответил на тестовые запросы."
    except Exception as exc:
        result["error"] = f"Ошибка подключения к прокси: {exc}"
    return result
