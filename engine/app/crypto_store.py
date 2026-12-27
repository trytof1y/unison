from __future__ import annotations

import base64
import ctypes
import os
from ctypes import wintypes
from pathlib import Path
from typing import Optional

from cryptography.fernet import Fernet


class _DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi_available() -> bool:
    return os.name == "nt" and hasattr(ctypes, "windll") and hasattr(ctypes.windll, "crypt32")


def _dpapi_protect(data: bytes) -> bytes:
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(data, len(data))
    in_blob = _DATA_BLOB(len(data), in_buf)
    out_blob = _DATA_BLOB()
    if not crypt32.CryptProtectData(
        ctypes.byref(in_blob), "UnisonToken", None, None, None, 0, ctypes.byref(out_blob)
    ):
        raise OSError("CryptProtectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def _dpapi_unprotect(data: bytes) -> bytes:
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(data, len(data))
    in_blob = _DATA_BLOB(len(data), in_buf)
    out_blob = _DATA_BLOB()
    if not crypt32.CryptUnprotectData(
        ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)
    ):
        raise OSError("CryptUnprotectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


class TokenCipher:
    """Encrypts user account tokens using Windows DPAPI (with local Fernet fallback)."""

    def __init__(self, key_dir: Path) -> None:
        self._key_path = key_dir / ".secret.key"
        self._key_dir = key_dir
        self._key_dir.mkdir(parents=True, exist_ok=True)
        self._fernet: Optional[Fernet] = None

    def _get_fernet(self) -> Fernet:
        if self._fernet is not None:
            return self._fernet
        if self._key_path.exists():
            key = self._key_path.read_bytes().strip()
        else:
            key = Fernet.generate_key()
            self._key_path.write_bytes(key)
        self._fernet = Fernet(key)
        return self._fernet

    def encrypt(self, plaintext: str) -> str:
        raw = plaintext.encode("utf-8")
        if _dpapi_available():
            try:
                blob = _dpapi_protect(raw)
                return "dpapi:" + base64.b64encode(blob).decode("ascii")
            except OSError:
                pass
        token = self._get_fernet().encrypt(raw)
        return "fernet:" + token.decode("ascii")

    def decrypt(self, ciphertext: str) -> str:
        if ciphertext.startswith("dpapi:") and _dpapi_available():
            blob = base64.b64decode(ciphertext[6:])
            return _dpapi_unprotect(blob).decode("utf-8")
        if ciphertext.startswith("fernet:"):
            raw = self._get_fernet().decrypt(ciphertext[7:].encode("ascii"))
            return raw.decode("utf-8")
        return ciphertext
