from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser

import uvicorn


def _suppress_child_consoles_windows() -> None:
    """Prevent ffmpeg / node / yt-dlp child processes from flashing black console windows under pythonw.exe."""
    if os.name != "nt":
        return
    create_no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    create_new_console = getattr(subprocess, "CREATE_NEW_CONSOLE", 0x00000010)
    orig_init = subprocess.Popen.__init__

    def _silent_init(self, *args, **kwargs):
        flags = int(kwargs.get("creationflags", 0) or 0)
        if not (flags & create_new_console):
            kwargs["creationflags"] = flags | create_no_window
        if kwargs.get("startupinfo") is None:
            si = subprocess.STARTUPINFO()
            si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            si.wShowWindow = 0  # SW_HIDE
            kwargs["startupinfo"] = si
        return orig_init(self, *args, **kwargs)

    subprocess.Popen.__init__ = _silent_init  # type: ignore[method-assign]

HOST = "127.0.0.1"
DEFAULT_PORT = int(os.environ.get("UNISON_PORT", "41731"))
RESTORE_DEFAULT_W = 1280
RESTORE_DEFAULT_H = 760


def _get_data_dir() -> str:
    env_dir = os.environ.get("UNISON_DATA_DIR")
    if env_dir:
        return env_dir
    if getattr(sys, "frozen", False):
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
        return os.path.join(base, "Unison", "data")
    engine_dir = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(engine_dir, "data")


def _get_resource_root() -> str:
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            return str(meipass)
        return os.path.dirname(os.path.abspath(sys.executable))
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _log_error(message: str) -> None:
    try:
        data_dir = _get_data_dir()
        os.makedirs(data_dir, exist_ok=True)
        with open(os.path.join(data_dir, "desktop_error.log"), "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}\n")
    except Exception:
        pass


def _ensure_stdio() -> None:
    """Under pythonw.exe / frozen noconsole stdout/stderr are None; redirect safely so libs never crash."""
    if sys.stdout is None or sys.stderr is None:
        data_dir = _get_data_dir()
        os.makedirs(data_dir, exist_ok=True)
        log_f = open(os.path.join(data_dir, "desktop_error.log"), "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = log_f
        if sys.stderr is None:
            sys.stderr = log_f


def _is_unison_alive(host: str, port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/api/health", timeout=0.6) as resp:
            return b"unison-python" in resp.read()
    except Exception:
        return False


def _port_in_use(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.25)
        return sock.connect_ex((host, port)) == 0


def _pick_free_port(host: str) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


def _wait_for_port(host: str, port: int, timeout: float = 15.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if _port_in_use(host, port):
            return True
        time.sleep(0.1)
    return False


def _start_server(port: int) -> None:
    from app.main import app

    config = uvicorn.Config(app, host=HOST, port=port, log_level="warning", log_config=None)
    server = uvicorn.Server(config)
    server.run()


def _cookies_to_netscape(cookies) -> str:
    """Serialize pywebview SimpleCookie list into Netscape cookies.txt format (kept strictly in memory)."""
    from email.utils import parsedate_to_datetime

    lines = [
        "# Netscape HTTP Cookie File",
        "# Generated locally by Unison (encrypted with Windows DPAPI)",
    ]
    seen: set[tuple[str, str, str]] = set()
    for sc in cookies or []:
        try:
            for name, morsel in sc.items():
                domain = (morsel["domain"] or "").strip()
                if not domain:
                    continue
                path = (morsel["path"] or "/").strip() or "/"
                key = (domain, path, name)
                if key in seen:
                    continue
                seen.add(key)
                include_sub = "TRUE" if domain.startswith(".") else "FALSE"
                secure = "TRUE" if bool(morsel["secure"]) else "FALSE"
                expires_ts = 0
                raw_exp = morsel["expires"]
                if raw_exp:
                    try:
                        dt = parsedate_to_datetime(str(raw_exp))
                        expires_ts = max(0, int(dt.timestamp()))
                    except Exception:
                        expires_ts = 0
                lines.append(
                    f"{domain}\t{include_sub}\t{path}\t{secure}\t{expires_ts}\t{name}\t{morsel.value}"
                )
        except Exception:
            continue
    return "\n".join(lines) + "\n"


def _local_json_request(url: str, method: str = "GET", payload: dict | None = None) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20.0) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _extract_sc_cookie_and_profile(cookies) -> tuple[str | None, str | None]:
    oauth_token: str | None = None
    for sc in cookies or []:
        try:
            for name, morsel in sc.items():
                if name == "oauth_token" and morsel.value and len(morsel.value) >= 12:
                    oauth_token = str(morsel.value).strip()
                    break
        except Exception:
            continue
        if oauth_token:
            break
    if not oauth_token:
        return None, None

    profile_url: str | None = None
    try:
        req = urllib.request.Request(
            "https://api-v2.soundcloud.com/me",
            headers={
                "Authorization": f"OAuth {oauth_token}",
                "Accept": "application/json",
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            },
        )
        with urllib.request.urlopen(req, timeout=6.0) as resp:
            me = json.loads(resp.read().decode("utf-8"))
            if isinstance(me, dict):
                permalink = me.get("permalink_url")
                if isinstance(permalink, str) and permalink.startswith("https://soundcloud.com/"):
                    profile_url = permalink
    except Exception:
        pass
    return oauth_token, profile_url


def _has_youtube_auth_cookies(cookies) -> bool:
    names: set[str] = set()
    for sc in cookies or []:
        try:
            for name, morsel in sc.items():
                if morsel.value:
                    names.add(name)
        except Exception:
            continue
    return "LOGIN_INFO" in names or ("SAPISID" in names and ("SID" in names or "__Secure-3PSID" in names))


class WindowBridge:
    """Exposed to WebView2 JS for safe UI-thread window, mini-player, and native OAuth control."""

    _RESIZE_HIT_CODES = {
        "left": 10,          # HTLEFT
        "right": 11,         # HTRIGHT
        "top": 12,           # HTTOP
        "top-left": 13,      # HTTOPLEFT
        "top-right": 14,     # HTTOPRIGHT
        "bottom": 15,        # HTBOTTOM
        "bottom-left": 16,   # HTBOTTOMLEFT
        "bottom-right": 17,  # HTBOTTOMRIGHT
    }

    _AUTH_TITLES = {
        "yandex": "Вход в Яндекс Музыку — Unison",
        "vk": "Вход в VK Музыку — Unison",
        "spotify": "Вход в Spotify — Unison",
        "soundcloud": "Вход в SoundCloud — Unison",
        "youtube": "Вход в YouTube Music — Unison",
    }

    def __init__(self, port: int = DEFAULT_PORT, initial_theme: str = "light") -> None:
        self._window = None
        self._port = port
        self._theme = "dark" if initial_theme == "dark" else "light"
        self._mini = False
        self._maximized = False
        self._saved_size = (1280, 820)
        self._was_maximized = False
        self._auth_lock = threading.Lock()
        self._auth_window = None
        self._auth_seq = 0
        self._orig_wndproc = None
        self._wndproc_cb = None
        self._subclassed_hwnd = None
        self._app_ready_evt = threading.Event()
        self._revealed = False
        self._fully_visible = False
        self._bounds_applied = False
        self._reveal_lock = threading.Lock()

    def bind(self, window) -> None:
        self._window = window

    def _get_form(self):
        from webview.platforms.winforms import BrowserView

        form = BrowserView.instances.get(self._window.uid)
        if form is None or form.IsDisposed:
            return None
        return form

    @staticmethod
    def _sync_maximized_bounds(form) -> None:
        """Keep frameless maximized window within the monitor working area (above taskbar)."""
        try:
            from System.Windows.Forms import Screen

            form.MaximizedBounds = Screen.FromHandle(form.Handle).WorkingArea
        except Exception:
            pass

    @staticmethod
    def _set_window_cloaked(form, cloaked: bool) -> bool:
        """Hide/reveal window via native DWM cloaking (keeps WebView2/WebGL active, zero WS_EX_LAYERED)."""
        if sys.platform != "win32":
            return False
        try:
            import ctypes

            hwnd = form.Handle.ToInt64()
            val = ctypes.c_int(1 if cloaked else 0)
            hr = ctypes.windll.dwmapi.DwmSetWindowAttribute(
                ctypes.c_void_p(hwnd),
                13,  # DWMWA_CLOAK
                ctypes.byref(val),
                ctypes.sizeof(val),
            )
            return hr == 0
        except Exception:
            return False

    @staticmethod
    def _clear_layered_style(form) -> None:
        """Strip WS_EX_LAYERED left behind by WinForms Opacity transitions (breaks WebView2 restore)."""
        if sys.platform != "win32":
            return
        try:
            import ctypes
            from ctypes import wintypes

            GWL_EXSTYLE = -20
            WS_EX_LAYERED = 0x00080000
            hwnd = int(form.Handle.ToInt64())
            user32 = ctypes.windll.user32
            is_64 = ctypes.sizeof(ctypes.c_void_p) == 8
            get_long = user32.GetWindowLongPtrW if is_64 else user32.GetWindowLongW
            set_long = user32.SetWindowLongPtrW if is_64 else user32.SetWindowLongW
            get_long.argtypes = [wintypes.HWND, ctypes.c_int]
            get_long.restype = ctypes.c_ssize_t
            set_long.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
            set_long.restype = ctypes.c_ssize_t
            ex = int(get_long(hwnd, GWL_EXSTYLE))
            if ex & WS_EX_LAYERED:
                set_long(hwnd, GWL_EXSTYLE, ex & ~WS_EX_LAYERED)
        except Exception:
            pass

    @staticmethod
    def _apply_dwm_dark_mode(form, is_dark: bool) -> None:
        """Keep native Windows frame/caption backdrop aligned with the active app theme."""
        if sys.platform != "win32":
            return
        try:
            import ctypes

            hwnd = form.Handle.ToInt64()
            val = ctypes.c_int(1 if is_dark else 0)
            # DWMWA_USE_IMMERSIVE_DARK_MODE = 20 (Win11 / Win10 20H1+), fallback 19
            res = ctypes.windll.dwmapi.DwmSetWindowAttribute(
                ctypes.c_void_p(hwnd),
                20,
                ctypes.byref(val),
                ctypes.sizeof(val),
            )
            if res != 0:
                ctypes.windll.dwmapi.DwmSetWindowAttribute(
                    ctypes.c_void_p(hwnd),
                    19,
                    ctypes.byref(val),
                    ctypes.sizeof(val),
                )
        except Exception:
            pass

    @staticmethod
    def _apply_native_colors(form, is_dark: bool) -> None:
        try:
            from System.Drawing import Color

            color = Color.FromArgb(255, 10, 10, 12) if is_dark else Color.FromArgb(255, 247, 246, 243)
            form.BackColor = color
            # Update WebView2 DefaultBackgroundColor if available
            browser = getattr(form, "browser", None)
            wv = getattr(browser, "webview", None) if browser is not None else None
            if wv is not None:
                wv.DefaultBackgroundColor = color
        except Exception:
            pass

    def set_native_theme(self, theme: str) -> bool:
        is_dark = str(theme).lower() == "dark"
        self._theme = "dark" if is_dark else "light"
        if sys.platform == "win32":
            def _apply(form) -> None:
                self._apply_native_colors(form, is_dark)
                self._apply_dwm_dark_mode(form, is_dark)

            return self._dispatch_winforms(_apply)
        return True

    def app_ready(self) -> bool:
        """Called by the frontend once theme, fonts, layout, and initial WebGL frame are ready."""
        self._app_ready_evt.set()
        return True

    @staticmethod
    def _apply_win11_corners(form) -> None:
        """Request native subtle rounded corners on Windows 11 frameless windows."""
        if sys.platform != "win32":
            return
        try:
            import ctypes

            hwnd = form.Handle.ToInt64()
            pref = ctypes.c_int(2)  # DWMWCP_ROUND
            ctypes.windll.dwmapi.DwmSetWindowAttribute(
                ctypes.c_void_p(hwnd),
                33,  # DWMWA_WINDOW_CORNER_PREFERENCE
                ctypes.byref(pref),
                ctypes.sizeof(pref),
            )
        except Exception:
            pass

    def _enable_windows_snap(self, form) -> None:
        """Enable native Windows 11 Snap Layouts & Aero Snap on the frameless WinForms window."""
        if sys.platform != "win32":
            return
        try:
            import ctypes
            from ctypes import wintypes

            hwnd = int(form.Handle.ToInt64())
            if hwnd == 0 or self._subclassed_hwnd == hwnd:
                return

            user32 = ctypes.windll.user32
            dwmapi = ctypes.windll.dwmapi

            GWL_STYLE = -16
            GWLP_WNDPROC = -4
            WS_CAPTION = 0x00C00000
            WS_THICKFRAME = 0x00040000
            WS_MINIMIZEBOX = 0x00020000
            WS_MAXIMIZEBOX = 0x00010000
            WS_SYSMENU = 0x00080000
            WM_GETMINMAXINFO = 0x0024
            WM_NCCALCSIZE = 0x0083
            MONITOR_DEFAULTTONEAREST = 2
            SWP_FRAMECHANGED = 0x0020
            SWP_NOMOVE = 0x0002
            SWP_NOSIZE = 0x0001
            SWP_NOZORDER = 0x0004
            SWP_NOACTIVATE = 0x0010

            LRESULT = ctypes.c_ssize_t
            WPARAM = ctypes.c_size_t
            LPARAM = ctypes.c_ssize_t
            WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, WPARAM, LPARAM)

            class POINT(ctypes.Structure):
                _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

            class RECT(ctypes.Structure):
                _fields_ = [
                    ("left", ctypes.c_long),
                    ("top", ctypes.c_long),
                    ("right", ctypes.c_long),
                    ("bottom", ctypes.c_long),
                ]

            class MINMAXINFO(ctypes.Structure):
                _fields_ = [
                    ("ptReserved", POINT),
                    ("ptMaxSize", POINT),
                    ("ptMaxPosition", POINT),
                    ("ptMinTrackSize", POINT),
                    ("ptMaxTrackSize", POINT),
                ]

            class MONITORINFO(ctypes.Structure):
                _fields_ = [
                    ("cbSize", wintypes.DWORD),
                    ("rcMonitor", RECT),
                    ("rcWork", RECT),
                    ("dwFlags", wintypes.DWORD),
                ]

            class MARGINS(ctypes.Structure):
                _fields_ = [
                    ("cxLeftWidth", ctypes.c_int),
                    ("cxRightWidth", ctypes.c_int),
                    ("cyTopHeight", ctypes.c_int),
                    ("cyBottomHeight", ctypes.c_int),
                ]

            is_64 = ctypes.sizeof(ctypes.c_void_p) == 8
            get_long = user32.GetWindowLongPtrW if is_64 else user32.GetWindowLongW
            set_long = user32.SetWindowLongPtrW if is_64 else user32.SetWindowLongW
            get_long.argtypes = [wintypes.HWND, ctypes.c_int]
            get_long.restype = LPARAM
            set_long.argtypes = [wintypes.HWND, ctypes.c_int, LPARAM]
            set_long.restype = LPARAM
            user32.CallWindowProcW.argtypes = [ctypes.c_void_p, wintypes.HWND, wintypes.UINT, WPARAM, LPARAM]
            user32.CallWindowProcW.restype = LRESULT
            user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
            user32.MonitorFromWindow.restype = wintypes.HMONITOR
            user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.POINTER(MONITORINFO)]
            user32.GetMonitorInfoW.restype = wintypes.BOOL
            user32.IsZoomed.argtypes = [wintypes.HWND]
            user32.IsZoomed.restype = wintypes.BOOL

            orig_proc = get_long(hwnd, GWLP_WNDPROC)
            if not orig_proc:
                return

            def _get_monitor_info(h):
                mon = user32.MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST)
                if not mon:
                    return None
                mi = MONITORINFO()
                mi.cbSize = ctypes.sizeof(MONITORINFO)
                if not user32.GetMonitorInfoW(mon, ctypes.byref(mi)):
                    return None
                return mi

            def _wndproc(h, msg, wparam, lparam):
                if msg == WM_NCCALCSIZE:
                    if wparam and lparam:
                        if user32.IsZoomed(h):
                            mi = _get_monitor_info(h)
                            if mi is not None:
                                rect_ptr = ctypes.cast(lparam, ctypes.POINTER(RECT))
                                rect_ptr.contents.left = mi.rcWork.left
                                rect_ptr.contents.top = mi.rcWork.top
                                rect_ptr.contents.right = mi.rcWork.right
                                rect_ptr.contents.bottom = mi.rcWork.bottom
                    # Strip default Windows non-client title bar / border completely
                    return 0
                if msg == WM_GETMINMAXINFO and lparam:
                    mi = _get_monitor_info(h)
                    if mi is not None:
                        mmi = ctypes.cast(lparam, ctypes.POINTER(MINMAXINFO)).contents
                        mmi.ptMaxPosition.x = mi.rcWork.left - mi.rcMonitor.left
                        mmi.ptMaxPosition.y = mi.rcWork.top - mi.rcMonitor.top
                        mmi.ptMaxSize.x = mi.rcWork.right - mi.rcWork.left
                        mmi.ptMaxSize.y = mi.rcWork.bottom - mi.rcWork.top
                return user32.CallWindowProcW(orig_proc, h, msg, wparam, lparam)

            cb = WNDPROC(_wndproc)
            cb_addr = ctypes.cast(cb, ctypes.c_void_p).value
            if not cb_addr:
                return

            set_long(hwnd, GWLP_WNDPROC, cb_addr)
            self._orig_wndproc = orig_proc
            self._wndproc_cb = cb
            self._subclassed_hwnd = hwnd

            # Restore native Aero Snap / Windows 11 Snap Layouts window style flags
            cur_style = int(get_long(hwnd, GWL_STYLE))
            new_style = cur_style | WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU
            set_long(hwnd, GWL_STYLE, new_style)

            user32.SetWindowPos.argtypes = [
                wintypes.HWND,
                wintypes.HWND,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                wintypes.UINT,
            ]
            user32.SetWindowPos.restype = wintypes.BOOL
            dwmapi.DwmExtendFrameIntoClientArea.argtypes = [wintypes.HWND, ctypes.POINTER(MARGINS)]
            dwmapi.DwmExtendFrameIntoClientArea.restype = ctypes.c_long

            # Recompute non-client frame and keep subtle native DWM shadow/corners
            user32.SetWindowPos(
                hwnd,
                0,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            )
            margins = MARGINS(0, 0, 1, 0)
            dwmapi.DwmExtendFrameIntoClientArea(hwnd, ctypes.byref(margins))
            self._apply_win11_corners(form)
        except Exception as exc:
            _log_error(f"enable_windows_snap failed: {exc}")

    def _detach_windows_snap(self) -> None:
        if sys.platform != "win32" or not self._subclassed_hwnd or not self._orig_wndproc:
            return
        try:
            import ctypes
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            is_64 = ctypes.sizeof(ctypes.c_void_p) == 8
            set_long = user32.SetWindowLongPtrW if is_64 else user32.SetWindowLongW
            set_long.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
            set_long.restype = ctypes.c_ssize_t
            set_long(self._subclassed_hwnd, -4, self._orig_wndproc)
        except Exception:
            pass
        finally:
            self._subclassed_hwnd = None
            self._orig_wndproc = None
            self._wndproc_cb = None

    def _dispatch_winforms(self, fn) -> bool:
        """Runs a WinForms mutation strictly on the UI thread via BeginInvoke."""
        try:
            import System

            form = self._get_form()
            if form is None:
                return False
            if form.InvokeRequired:
                form.BeginInvoke(System.Action(lambda: self._safe_call(fn, form)))
            else:
                self._safe_call(fn, form)
            return True
        except Exception as exc:
            _log_error(f"dispatch_winforms failed: {exc}")
            return False

    @staticmethod
    def _safe_call(fn, form) -> None:
        try:
            if not form.IsDisposed:
                fn(form)
        except Exception as exc:
            _log_error(f"UI-thread window action failed: {exc}")

    def minimize_window(self) -> bool:
        if self._window is None:
            return False
        if sys.platform == "win32":
            from System.Windows.Forms import FormWindowState

            return self._dispatch_winforms(
                lambda form: setattr(form, "WindowState", FormWindowState.Minimized)
            )
        try:
            self._window.minimize()
            return True
        except Exception as exc:
            _log_error(f"minimize_window error: {exc}")
            return False

    def toggle_maximize(self) -> bool:
        if self._window is None:
            return False
        if sys.platform == "win32":
            from System.Drawing import Rectangle
            from System.Windows.Forms import FormWindowState, Screen

            def _toggle(form) -> None:
                self._sync_maximized_bounds(form)
                if form.WindowState == FormWindowState.Maximized:
                    area = Screen.FromHandle(form.Handle).WorkingArea
                    w = min(RESTORE_DEFAULT_W, max(640, area.Width - 48))
                    h = min(RESTORE_DEFAULT_H, max(420, area.Height - 48))
                    x = area.Left + max(0, (area.Width - w) // 2)
                    y = area.Top + max(0, (area.Height - h) // 2)
                    form.WindowState = FormWindowState.Normal
                    form.Bounds = Rectangle(int(x), int(y), int(w), int(h))
                    self._saved_size = (int(w), int(h))
                    self._maximized = False
                else:
                    form.WindowState = FormWindowState.Maximized
                    self._maximized = True

            next_state = not self._maximized
            self._dispatch_winforms(_toggle)
            return next_state
        try:
            if self._maximized:
                self._window.restore()
                self._window.resize(RESTORE_DEFAULT_W, RESTORE_DEFAULT_H)
                self._maximized = False
            else:
                self._window.maximize()
                self._maximized = True
            return self._maximized
        except Exception as exc:
            _log_error(f"toggle_maximize error: {exc}")
            return self._maximized

    def is_maximized(self) -> bool:
        if self._window is None:
            return False
        if sys.platform == "win32":
            try:
                from System.Windows.Forms import FormWindowState

                form = self._get_form()
                if form is not None:
                    self._maximized = form.WindowState == FormWindowState.Maximized
            except Exception:
                pass
        return self._maximized

    def close_window(self) -> bool:
        if self._window is None:
            return False
        if sys.platform == "win32":
            return self._dispatch_winforms(lambda form: form.Close())
        try:
            self._window.destroy()
            return True
        except Exception as exc:
            _log_error(f"close_window error: {exc}")
            return False

    def start_drag(self) -> bool:
        if self._window is None or sys.platform != "win32":
            return False

        def _drag(form) -> None:
            import ctypes

            hwnd = form.Handle.ToInt64()
            user32 = ctypes.windll.user32
            user32.ReleaseCapture()
            user32.SendMessageW(ctypes.c_void_p(hwnd), 0x00A1, 2, 0)  # WM_NCLBUTTONDOWN, HTCAPTION

        return self._dispatch_winforms(_drag)

    def start_resize(self, edge: str) -> bool:
        if self._window is None or sys.platform != "win32" or self._mini or self._maximized:
            return False
        hit = self._RESIZE_HIT_CODES.get(str(edge or "").lower())
        if hit is None:
            return False

        def _resize(form) -> None:
            import ctypes

            hwnd = form.Handle.ToInt64()
            user32 = ctypes.windll.user32
            user32.ReleaseCapture()
            user32.SendMessageW(ctypes.c_void_p(hwnd), 0x00A1, hit, 0)

        return self._dispatch_winforms(_resize)

    def toggle_mini(self, enable: bool | None = None) -> bool:
        if self._window is None:
            return False
        target = (not self._mini) if enable is None else bool(enable)
        if target == self._mini:
            return self._mini

        self._mini = target
        try:
            if sys.platform == "win32":
                from System.Drawing import Size
                from System.Windows.Forms import FormWindowState

                if target:
                    def _to_mini(form) -> None:
                        scale = float(getattr(form, "_scale", 1.0) or 1.0)
                        self._was_maximized = form.WindowState == FormWindowState.Maximized
                        if form.WindowState == FormWindowState.Normal:
                            self._saved_size = (
                                max(720, int(form.Size.Width / scale)),
                                max(500, int(form.Size.Height / scale)),
                            )
                        form.WindowState = FormWindowState.Normal
                        self._maximized = False
                        form.TopMost = True
                        form.Size = Size(int(400 * scale), int(184 * scale))

                    self._dispatch_winforms(_to_mini)
                else:
                    def _to_normal(form) -> None:
                        scale = float(getattr(form, "_scale", 1.0) or 1.0)
                        form.TopMost = False
                        self._sync_maximized_bounds(form)
                        form.WindowState = FormWindowState.Normal
                        w, h = self._saved_size
                        form.Size = Size(int(w * scale), int(h * scale))
                        if self._was_maximized:
                            form.WindowState = FormWindowState.Maximized
                            self._maximized = True
                        else:
                            self._maximized = False

                    self._dispatch_winforms(_to_normal)
            else:
                if target:
                    self._saved_size = (self._window.width, self._window.height)
                    self._window.resize(400, 184)
                    self._window.on_top = True
                else:
                    self._window.on_top = False
                    self._window.resize(*self._saved_size)
        except Exception as exc:
            _log_error(f"toggle_mini error: {exc}")
        return self._mini

    def open_external(self, url: str) -> bool:
        if url.startswith("https://") or url.startswith("http://"):
            webbrowser.open(url)
            return True
        return False

    def is_mini(self) -> bool:
        return self._mini

    def _emit_auth_event(
        self,
        provider: str,
        status: str,
        profile: dict | None = None,
        error: str | None = None,
    ) -> None:
        if self._window is None:
            return
        payload = {"provider": provider, "status": status}
        if profile is not None:
            payload["profile"] = profile
        if error:
            payload["error"] = error
        js = f"window.dispatchEvent(new CustomEvent('unison:account-auth', {{ detail: {json.dumps(payload, ensure_ascii=False)} }}));"
        try:
            self._window.evaluate_js(js)
        except Exception as exc:
            _log_error(f"emit_auth_event failed: {exc}")

    def _close_window_obj(self, win) -> None:
        if win is None:
            return
        try:
            if sys.platform == "win32":
                import System
                from webview.platforms.winforms import BrowserView

                form = BrowserView.instances.get(win.uid)
                if form is not None and not form.IsDisposed:
                    if form.InvokeRequired:
                        form.BeginInvoke(System.Action(lambda: self._safe_call(lambda f: f.Close(), form)))
                    else:
                        self._safe_call(lambda f: f.Close(), form)
                    return
        except Exception:
            pass
        try:
            win.destroy()
        except Exception:
            pass

    def close_auth_window(self) -> bool:
        with self._auth_lock:
            win = self._auth_window
            self._auth_window = None
            self._auth_seq += 1
        if win is not None:
            self._close_window_obj(win)
            return True
        return False

    def open_auth_window(self, provider: str, url: str = "") -> dict:
        """Open a centered native WebView2 login popup that captures tokens/cookies automatically."""
        pid = str(provider or "").strip().lower()
        if pid not in self._AUTH_TITLES:
            return {"ok": False, "error": "Неизвестный сервис."}

        default_urls = {
            "yandex": "https://oauth.yandex.ru/authorize?response_type=token&client_id=23cabbbdc6cd418abb4b39c32c41195d",
            "vk": "https://oauth.vk.com/authorize?client_id=2685278&scope=audio,offline&redirect_uri=https://oauth.vk.com/blank.html&display=page&response_type=token&v=5.131",
            "soundcloud": "https://soundcloud.com/signin",
            "youtube": "https://music.youtube.com",
        }
        target_url = (url or "").strip() or default_urls.get(pid, "")
        if not (target_url.startswith("https://") or target_url.startswith("http://")):
            return {"ok": False, "error": "Некорректная ссылка входа."}

        import webview

        with self._auth_lock:
            old_win = self._auth_window
            self._auth_window = None
            self._auth_seq += 1
            my_seq = self._auth_seq

        if old_win is not None:
            self._close_window_obj(old_win)

        pop_w, pop_h = (520, 680) if pid in ("yandex", "vk", "spotify") else (640, 720)
        pop_x: int | None = None
        pop_y: int | None = None
        if sys.platform == "win32":
            try:
                import ctypes
                from ctypes import wintypes

                rect = wintypes.RECT()
                if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0):
                    pop_x = rect.left + max(0, (rect.right - rect.left - pop_w) // 2)
                    pop_y = rect.top + max(0, (rect.bottom - rect.top - pop_h) // 2)
            except Exception:
                pass

        try:
            auth_win = webview.create_window(
                self._AUTH_TITLES[pid],
                url=target_url,
                width=pop_w,
                height=pop_h,
                x=pop_x,
                y=pop_y,
                resizable=True,
                background_color="#f7f6f3",
            )
        except Exception as exc:
            _log_error(f"open_auth_window failed ({pid}): {exc}")
            return {"ok": False, "error": "Не удалось открыть окно входа."}

        closed_evt = threading.Event()
        completed_evt = threading.Event()

        def _on_closed() -> None:
            closed_evt.set()
            with self._auth_lock:
                if self._auth_window is auth_win:
                    self._auth_window = None

        auth_win.events.closed += _on_closed
        with self._auth_lock:
            self._auth_window = auth_win

        def _watch() -> None:
            api_base = f"http://{HOST}:{self._port}/api"
            deadline = time.time() + 300.0  # 5 minutes max
            time.sleep(0.9)

            while not closed_evt.is_set() and not completed_evt.is_set() and time.time() < deadline:
                with self._auth_lock:
                    if self._auth_seq != my_seq:
                        return

                cur_url = ""
                try:
                    cur_url = str(auth_win.get_current_url() or "")
                except Exception:
                    pass
                if not cur_url:
                    try:
                        val = auth_win.evaluate_js("location.href")
                        cur_url = str(val or "")
                    except Exception:
                        pass

                try:
                    if pid in ("yandex", "vk"):
                        if "access_token=" in cur_url:
                            completed_evt.set()
                            self._close_window_obj(auth_win)
                            endpoint = f"{api_base}/accounts/{pid}"
                            prof = _local_json_request(endpoint, "POST", {"token": cur_url})
                            self._emit_auth_event(pid, "connected", profile=prof)
                            return

                    elif pid == "spotify":
                        if "/api/accounts/spotify/callback" in cur_url:
                            time.sleep(0.5)
                        try:
                            provs = _local_json_request(f"{api_base}/providers", "GET")
                            sp = next((x for x in provs if isinstance(x, dict) and x.get("id") == "spotify"), None)
                            acc = sp.get("account") if isinstance(sp, dict) else None
                            if isinstance(acc, dict) and acc.get("connected"):
                                completed_evt.set()
                                self._close_window_obj(auth_win)
                                self._emit_auth_event("spotify", "connected", profile=acc)
                                return
                        except Exception:
                            pass

                    elif pid == "soundcloud":
                        if "soundcloud.com" in cur_url and "/signin" not in cur_url:
                            try:
                                cookies = auth_win.get_cookies()
                                token, profile_url = _extract_sc_cookie_and_profile(cookies)
                                if token:
                                    completed_evt.set()
                                    self._close_window_obj(auth_win)
                                    prof = _local_json_request(
                                        f"{api_base}/accounts/soundcloud",
                                        "POST",
                                        {"profile_url": profile_url, "oauth_token": token},
                                    )
                                    self._emit_auth_event("soundcloud", "connected", profile=prof)
                                    return
                            except Exception:
                                pass

                    elif pid == "youtube":
                        if "youtube.com" in cur_url:
                            try:
                                cookies = auth_win.get_cookies()
                                if _has_youtube_auth_cookies(cookies):
                                    # Give WebView2 a brief beat so all session cookies finish committing
                                    time.sleep(0.75)
                                    cookies = auth_win.get_cookies()
                                    ck_txt = _cookies_to_netscape(cookies)
                                    if ck_txt and len(ck_txt) > 100:
                                        completed_evt.set()
                                        self._close_window_obj(auth_win)
                                        prof = _local_json_request(
                                            f"{api_base}/accounts/youtube",
                                            "POST",
                                            {
                                                "playlist_urls": [],
                                                "cookies_txt": ck_txt,
                                                "display_name": "YouTube Music",
                                            },
                                        )
                                        self._emit_auth_event("youtube", "connected", profile=prof)
                                        return
                            except Exception:
                                pass

                except urllib.error.HTTPError as exc:
                    msg = f"Ошибка {exc.code}"
                    try:
                        body = json.loads(exc.read().decode("utf-8"))
                        if body.get("detail"):
                            msg = str(body["detail"])
                    except Exception:
                        pass
                    self._emit_auth_event(pid, "error", error=msg)
                    return
                except Exception as exc:
                    _log_error(f"auth watcher error ({pid}): {type(exc).__name__}")
                    self._emit_auth_event(pid, "error", error="Не удалось завершить вход автоматически.")
                    return

                time.sleep(0.4 if pid in ("yandex", "vk") else 0.9)

            with self._auth_lock:
                if self._auth_seq != my_seq:
                    return
            if not completed_evt.is_set():
                self._emit_auth_event(pid, "cancelled")

        threading.Thread(target=_watch, daemon=True).start()
        return {"ok": True}


def main() -> None:
    _ensure_stdio()
    _suppress_child_consoles_windows()
    os.environ.setdefault("UNISON_DATA_DIR", _get_data_dir())
    if getattr(sys, "frozen", False):
        # Allow bundled ffmpeg.exe next to Unison.exe to be picked up automatically
        exe_dir = os.path.dirname(os.path.abspath(sys.executable))
        os.environ["PATH"] = exe_dir + os.pathsep + os.environ.get("PATH", "")
        project_root = _get_resource_root()
    else:
        engine_dir = os.path.dirname(os.path.abspath(__file__))
        project_root = os.path.dirname(engine_dir)
        if engine_dir not in sys.path:
            sys.path.insert(0, engine_dir)

    port = DEFAULT_PORT
    need_server = True
    if _port_in_use(HOST, port):
        if _is_unison_alive(HOST, port):
            need_server = False
        else:
            port = _pick_free_port(HOST)

    if need_server:
        server_thread = threading.Thread(target=_start_server, args=(port,), daemon=True)
        server_thread.start()
        if not _wait_for_port(HOST, port):
            _log_error(f"Failed to start Unison Engine on {HOST}:{port}")
            sys.exit(1)

    url = f"http://{HOST}:{port}"
    if "--headless" in sys.argv:
        print(f"Unison Engine запущен на {url}", flush=True)
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            return

    import webview

    state_dir = os.environ.get("UNISON_DATA_DIR") or os.path.join(project_root, "engine", "data")
    win_state_path = os.path.join(state_dir, "window_state.json")

    def _load_win_state() -> dict:
        try:
            if os.path.exists(win_state_path):
                with open(win_state_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, dict):
                        return data
        except Exception:
            pass
        return {}

    def _save_win_state(data: dict) -> None:
        try:
            os.makedirs(state_dir, exist_ok=True)
            with open(win_state_path, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False)
        except Exception:
            pass

    saved_win = _load_win_state()
    win_w = max(720, min(3840, int(saved_win.get("width") or 1280)))
    win_h = max(500, min(2160, int(saved_win.get("height") or 820)))
    saved_x = saved_win.get("x")
    saved_y = saved_win.get("y")
    saved_maximized = bool(saved_win.get("maximized", False))
    init_x: int | None = None
    init_y: int | None = None
    has_saved_pos = isinstance(saved_x, int) and isinstance(saved_y, int)

    if sys.platform == "win32":
        try:
            import ctypes
            from ctypes import wintypes

            rect = wintypes.RECT()
            # SPI_GETWORKAREA = 0x0030 (primary monitor working area excluding taskbar)
            if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0):
                area_w = rect.right - rect.left
                area_h = rect.bottom - rect.top
                if has_saved_pos:
                    # Validate against virtual desktop bounds so window never spawns off-screen
                    vx = ctypes.windll.user32.GetSystemMetrics(76)  # SM_XVIRTUALSCREEN
                    vy = ctypes.windll.user32.GetSystemMetrics(77)  # SM_YVIRTUALSCREEN
                    vw = ctypes.windll.user32.GetSystemMetrics(78)  # SM_CXVIRTUALSCREEN
                    vh = ctypes.windll.user32.GetSystemMetrics(79)  # SM_CYVIRTUALSCREEN
                    if vx - 80 <= saved_x <= vx + vw - 120 and vy - 40 <= saved_y <= vy + vh - 120:
                        init_x = saved_x
                        init_y = saved_y
                if init_x is None or init_y is None:
                    init_x = rect.left + max(0, (area_w - win_w) // 2)
                    init_y = rect.top + max(0, (area_h - win_h) // 2)
        except Exception:
            pass

    def _load_initial_theme() -> str:
        db_path = os.path.join(state_dir, "unison.db")
        if not os.path.exists(db_path):
            return "light"
        try:
            import sqlite3

            conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=1.0)
            try:
                row = conn.execute("SELECT value_json FROM settings WHERE key = 'ui_state'").fetchone()
                if row and row[0]:
                    data = json.loads(row[0])
                    if isinstance(data, dict) and data.get("theme") == "dark":
                        return "dark"
            finally:
                conn.close()
        except Exception:
            pass
        return "light"

    initial_theme = _load_initial_theme()
    initial_is_dark = initial_theme == "dark"
    initial_bg = "#0a0a0c" if initial_is_dark else "#f7f6f3"

    bridge = WindowBridge(port=port, initial_theme=initial_theme)
    window = webview.create_window(
        "Unison — Единый музыкальный плеер",
        url=url,
        width=win_w,
        height=win_h,
        x=init_x,
        y=init_y,
        min_size=(380, 160),
        hidden=True,
        frameless=True,
        easy_drag=False,
        shadow=True,
        background_color=initial_bg,
        js_api=bridge,
    )
    bridge.bind(window)

    def _prepare_form(form) -> None:
        from System.Drawing import Point
        from System.Windows.Forms import FormWindowState, Screen

        is_dark = bridge._theme == "dark"
        bridge._clear_layered_style(form)
        bridge._apply_native_colors(form, is_dark)
        bridge._sync_maximized_bounds(form)
        bridge._apply_win11_corners(form)
        bridge._apply_dwm_dark_mode(form, is_dark)
        bridge._enable_windows_snap(form)
        if not bridge._bounds_applied:
            bridge._bounds_applied = True
            if saved_maximized:
                try:
                    form.WindowState = FormWindowState.Maximized
                    bridge._maximized = True
                except Exception as exc:
                    _log_error(f"restore maximized failed: {exc}")
            elif not has_saved_pos or init_x is None:
                try:
                    area = Screen.FromHandle(form.Handle).WorkingArea
                    cx = area.Left + max(0, (area.Width - form.Width) // 2)
                    cy = area.Top + max(0, (area.Height - form.Height) // 2)
                    form.Location = Point(int(cx), int(cy))
                except Exception as exc:
                    _log_error(f"center window failed: {exc}")

    def _reveal_window_flow() -> None:
        with bridge._reveal_lock:
            if bridge._revealed:
                return
            bridge._revealed = True

        # Stage 1: Cloak window via DWM (zero WS_EX_LAYERED / Opacity bugs on minimize-restore!)
        # and Show() so WebView2 considers the tab visible and renders WebGL/fonts/layout offscreen.
        if sys.platform == "win32":
            def _warm_show(form) -> None:
                _prepare_form(form)
                try:
                    bridge._set_window_cloaked(form, True)
                    form.Show()
                except Exception as exc:
                    _log_error(f"warm show failed: {exc}")

            bridge._dispatch_winforms(_warm_show)

        # Stage 2: Wait for frontend app_ready signal (fonts + ui_state + WebGL frames),
        # with a safe ceiling so the window can never stay cloaked.
        bridge._app_ready_evt.wait(timeout=2.6)
        # Extra quiet beat so GPU swap-chain and DWM finish compositing before reveal
        time.sleep(0.18)

        # Stage 3: Uncloak completely ready window in one clean frame.
        if sys.platform == "win32":
            def _final_show(form) -> None:
                try:
                    is_dark = bridge._theme == "dark"
                    bridge._clear_layered_style(form)
                    bridge._apply_native_colors(form, is_dark)
                    bridge._apply_win11_corners(form)
                    bridge._apply_dwm_dark_mode(form, is_dark)
                    bridge._set_window_cloaked(form, False)
                    bridge._fully_visible = True
                    form.Invalidate(True)
                    form.Refresh()
                    form.Activate()
                except Exception as exc:
                    _log_error(f"final show failed: {exc}")

            bridge._dispatch_winforms(_final_show)
        else:
            bridge._fully_visible = True
            try:
                window.show()
            except Exception:
                pass

        try:
            window.evaluate_js(
                "window.__unisonWindowShown = true; window.dispatchEvent(new CustomEvent('unison-window-shown'));"
            )
        except Exception:
            pass

    def _on_shown() -> None:
        # pywebview fires `shown` during hidden creation (Opacity=0 before Hide()).
        # Prepare native styles and immediately strip WS_EX_LAYERED while cloaked.
        if sys.platform == "win32":
            def _early(form) -> None:
                bridge._set_window_cloaked(form, True)
                _prepare_form(form)

            bridge._dispatch_winforms(_early)

    def _on_restored() -> None:
        bridge._maximized = False
        if sys.platform == "win32" and bridge._fully_visible:
            def _ensure_opaque(form) -> None:
                bridge._clear_layered_style(form)
                bridge._set_window_cloaked(form, False)
                form.Invalidate(True)
                form.Refresh()

            bridge._dispatch_winforms(_ensure_opaque)

    def _on_loaded() -> None:
        threading.Thread(target=_reveal_window_flow, daemon=True).start()

    # Safety fallback in case `loaded` never fires
    def _safety_reveal() -> None:
        time.sleep(4.2)
        if not bridge._revealed:
            _reveal_window_flow()

    threading.Thread(target=_safety_reveal, daemon=True).start()

    def _on_closing() -> None:
        if sys.platform == "win32":
            bridge._detach_windows_snap()
        if bridge._mini:
            w, h = bridge._saved_size
            _save_win_state({
                "width": int(w),
                "height": int(h),
                "x": init_x,
                "y": init_y,
                "maximized": bool(bridge._was_maximized),
            })
            return
        if sys.platform == "win32":
            try:
                from System.Windows.Forms import FormWindowState
                form = bridge._get_form()
                if form is not None:
                    is_max = form.WindowState == FormWindowState.Maximized
                    bounds = form.RestoreBounds if is_max else form.Bounds
                    _save_win_state({
                        "width": int(bounds.Width),
                        "height": int(bounds.Height),
                        "x": int(bounds.X),
                        "y": int(bounds.Y),
                        "maximized": bool(is_max),
                    })
                    return
            except Exception:
                pass
        try:
            _save_win_state({
                "width": int(window.width),
                "height": int(window.height),
                "x": int(window.x),
                "y": int(window.y),
                "maximized": bool(bridge._maximized),
            })
        except Exception:
            pass

    window.events.shown += _on_shown
    window.events.loaded += _on_loaded
    window.events.closing += _on_closing
    window.events.maximized += lambda: setattr(bridge, "_maximized", True)
    window.events.restored += _on_restored

    ico_path = os.path.join(project_root, "assets", "unison-logo.ico")
    start_kwargs = {"debug": False}
    if os.path.exists(ico_path):
        start_kwargs["icon"] = ico_path
    webview.start(**start_kwargs)


if __name__ == "__main__":
    main()
