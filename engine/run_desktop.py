from __future__ import annotations

import os
import socket
import subprocess
import sys
import threading
import time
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


def _log_error(message: str) -> None:
    try:
        engine_dir = os.path.dirname(os.path.abspath(__file__))
        data_dir = os.path.join(engine_dir, "data")
        os.makedirs(data_dir, exist_ok=True)
        with open(os.path.join(data_dir, "desktop_error.log"), "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}\n")
    except Exception:
        pass


def _ensure_stdio() -> None:
    """Under pythonw.exe stdout/stderr are None; redirect safely so libs never crash."""
    if sys.stdout is None or sys.stderr is None:
        engine_dir = os.path.dirname(os.path.abspath(__file__))
        data_dir = os.path.join(engine_dir, "data")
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


class WindowBridge:
    """Exposed to WebView2 JS for safe UI-thread window & mini-player control."""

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

    def __init__(self) -> None:
        self._window = None
        self._mini = False
        self._maximized = False
        self._saved_size = (1280, 820)
        self._was_maximized = False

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
            from System.Windows.Forms import FormWindowState

            def _toggle(form) -> None:
                self._sync_maximized_bounds(form)
                if form.WindowState == FormWindowState.Maximized:
                    form.WindowState = FormWindowState.Normal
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


def main() -> None:
    _ensure_stdio()
    _suppress_child_consoles_windows()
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

    win_w, win_h = 1280, 820
    init_x: int | None = None
    init_y: int | None = None
    if sys.platform == "win32":
        try:
            import ctypes
            from ctypes import wintypes

            rect = wintypes.RECT()
            # SPI_GETWORKAREA = 0x0030 (primary monitor working area excluding taskbar)
            if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0):
                area_w = rect.right - rect.left
                area_h = rect.bottom - rect.top
                init_x = rect.left + max(0, (area_w - win_w) // 2)
                init_y = rect.top + max(0, (area_h - win_h) // 2)
        except Exception:
            pass

    bridge = WindowBridge()
    window = webview.create_window(
        "Unison — Единый музыкальный плеер",
        url=url,
        width=win_w,
        height=win_h,
        x=init_x,
        y=init_y,
        min_size=(380, 160),
        frameless=True,
        easy_drag=False,
        shadow=True,
        background_color="#f7f6f3",
        js_api=bridge,
    )
    bridge.bind(window)

    def _on_shown() -> None:
        if sys.platform == "win32":
            def _init_frame(form) -> None:
                from System.Drawing import Point
                from System.Windows.Forms import Screen

                bridge._sync_maximized_bounds(form)
                bridge._apply_win11_corners(form)
                try:
                    area = Screen.FromHandle(form.Handle).WorkingArea
                    cx = area.Left + max(0, (area.Width - form.Width) // 2)
                    cy = area.Top + max(0, (area.Height - form.Height) // 2)
                    form.Location = Point(int(cx), int(cy))
                except Exception as exc:
                    _log_error(f"center window failed: {exc}")

            bridge._dispatch_winforms(_init_frame)

    window.events.shown += _on_shown
    window.events.maximized += lambda: setattr(bridge, "_maximized", True)
    window.events.restored += lambda: setattr(bridge, "_maximized", False)

    ico_path = os.path.join(project_root, "assets", "unison-logo.ico")
    start_kwargs = {"debug": False}
    if os.path.exists(ico_path):
        start_kwargs["icon"] = ico_path
    webview.start(**start_kwargs)


if __name__ == "__main__":
    main()
