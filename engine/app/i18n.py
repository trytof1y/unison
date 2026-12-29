"""Lightweight bilingual helper (ru / en) for Unison FastAPI engine."""

from __future__ import annotations

_current_lang: str = "ru"


def set_language(lang: str | None) -> None:
    global _current_lang
    _current_lang = "en" if str(lang or "").strip().lower() == "en" else "ru"


def is_en() -> bool:
    return _current_lang == "en"


def tr(ru: str, en: str) -> str:
    return en if _current_lang == "en" else ru
