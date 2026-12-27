# -*- mode: python ; coding: utf-8 -*-
"""Headless Python engine spec for the Rust/Tauri v2 Unison installer.
Excludes pywebview / pythonnet / clr_loader because the native window is now Rust.
"""
from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = Path(SPECPATH).resolve()
ENGINE_DIR = ROOT / "engine"

datas = [
    (str(ROOT / "dist"), "dist"),
    (str(ROOT / "assets" / "unison-logo.ico"), "assets"),
    (str(ROOT / "assets" / "unison.png"), "assets"),
]
binaries = []
hiddenimports = [
    "app",
    "app.main",
    "app.db",
    "app.crypto_store",
    "app.censorship",
    "app.lyrics",
    "app.matcher",
    "app.models",
    "app.proxy_config",
    "app.providers",
    "app.providers.base",
    "app.providers.yandex",
    "app.providers.spotify",
    "app.providers.vk",
    "app.providers.ytdlp_provider",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "socksio",
    "email.utils",
    "http.cookies",
]

for pkg in ("yandex_music", "rapidfuzz", "yt_dlp"):
    try:
        pkg_datas, pkg_bins, pkg_hidden = collect_all(pkg)
        datas += pkg_datas
        binaries += pkg_bins
        hiddenimports += pkg_hidden
    except Exception:
        hiddenimports += collect_submodules(pkg)

block_cipher = None

a = Analysis(
    [str(ENGINE_DIR / "run_desktop.py")],
    pathex=[str(ENGINE_DIR)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "webview",
        "pythonnet",
        "clr_loader",
        "tkinter",
        "matplotlib",
        "numpy",
        "scipy",
        "pandas",
        "PIL.ImageTk",
    ],
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="UnisonEngine",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    icon=str(ROOT / "assets" / "unison-logo.ico"),
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="UnisonEngine",
)
