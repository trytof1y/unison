#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio_player;
mod audio_proxy;
mod discord_rpc;
mod hotkeys;
mod smtc;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

static GLOBAL_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static WEBVIEW_SUSPEND_SEQ: AtomicU64 = AtomicU64::new(0);
static WEBVIEW_SUSPENDED: AtomicBool = AtomicBool::new(false);
static WINDOW_IS_HIDDEN: AtomicBool = AtomicBool::new(false);
static APP_LANG_EN: AtomicBool = AtomicBool::new(false);

pub fn is_en() -> bool {
    APP_LANG_EN.load(Ordering::Relaxed)
}

pub fn resume_webview_for_event(app: &AppHandle) {
    WEBVIEW_SUSPEND_SEQ.fetch_add(1, Ordering::SeqCst);
    #[cfg(windows)]
    if WEBVIEW_SUSPENDED.swap(false, Ordering::SeqCst) {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.with_webview(|wv| unsafe {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
                use windows::core::Interface;
                if let Ok(core) = wv.controller().CoreWebView2() {
                    if let Ok(wv3) = core.cast::<ICoreWebView2_3>() {
                        let _ = wv3.Resume();
                    }
                }
            });
        }
    }
}

fn schedule_webview_suspend(app: &AppHandle) {
    WINDOW_IS_HIDDEN.store(true, Ordering::SeqCst);
    let my_seq = WEBVIEW_SUSPEND_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let app_c = app.clone();
    thread::Builder::new()
        .name("unison-wv2-suspend".into())
        .spawn(move || {
            thread::sleep(Duration::from_millis(1500));
            if WEBVIEW_SUSPEND_SEQ.load(Ordering::SeqCst) != my_seq
                || !WINDOW_IS_HIDDEN.load(Ordering::SeqCst)
            {
                return;
            }
            #[cfg(windows)]
            if let Some(win) = app_c.get_webview_window("main") {
                let _ = win.with_webview(|wv| unsafe {
                    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
                    use webview2_com::TrySuspendCompletedHandler;
                    use windows::core::Interface;
                    if let Ok(core) = wv.controller().CoreWebView2() {
                        if let Ok(wv3) = core.cast::<ICoreWebView2_3>() {
                            let handler = TrySuspendCompletedHandler::create(Box::new(
                                |_res, _ok| {
                                    WEBVIEW_SUSPENDED.store(true, Ordering::SeqCst);
                                    Ok(())
                                },
                            ));
                            let _ = wv3.TrySuspend(&handler);
                        }
                    }
                });
            }
        })
        .ok();
}

const HOST: &str = "127.0.0.1";
const DEFAULT_PORT: u16 = 41731;
const RESTORE_DEFAULT_W: i32 = 1280;
const RESTORE_DEFAULT_H: i32 = 760;

const ICON_DARK_RGBA: &[u8] = include_bytes!("../icons/icon-dark.rgba");
const ICON_LIGHT_RGBA: &[u8] = include_bytes!("../icons/icon-light.rgba");

fn app_icon_for_variant(variant: &str) -> tauri::image::Image<'static> {
    let bytes = if variant == "light" {
        ICON_LIGHT_RGBA
    } else {
        ICON_DARK_RGBA
    };
    tauri::image::Image::new(bytes, 128, 128)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct WindowState {
    #[serde(default)]
    width: Option<i32>,
    #[serde(default)]
    height: Option<i32>,
    #[serde(default)]
    x: Option<i32>,
    #[serde(default)]
    y: Option<i32>,
    #[serde(default)]
    maximized: bool,
    #[serde(default)]
    theme: Option<String>,
    #[serde(default)]
    icon_variant: Option<String>,
    #[serde(default)]
    language: Option<String>,
}

struct TrayMenuItems {
    play_pause: MenuItem<tauri::Wry>,
    next: MenuItem<tauri::Wry>,
    prev: MenuItem<tauri::Wry>,
    show: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

struct AppState {
    engine: Mutex<Option<Child>>,
    port: u16,
    state_dir: PathBuf,
    theme: Mutex<String>,
    icon_variant: Mutex<String>,
    language: Mutex<String>,
    tray_items: Mutex<Option<TrayMenuItems>>,
    mini: AtomicBool,
    maximized: AtomicBool,
    saved_size: Mutex<(i32, i32)>,
    was_maximized: AtomicBool,
    app_ready: AtomicBool,
    navigated_to_engine: AtomicBool,
    revealed: AtomicBool,
    close_to_tray: AtomicBool,
    remember_bounds: AtomicBool,
    start_maximized: AtomicBool,
    exiting: AtomicBool,
    smtc: Mutex<Option<smtc::SmtcHandle>>,
    discord: discord_rpc::DiscordRpcHandle,
    auth_seq: Mutex<u64>,
    boot_instant: Instant,
}

fn resolve_project_root() -> PathBuf {
    if let Ok(cwd) = std::env::current_dir() {
        if cwd.join("engine").join("run_desktop.py").exists() {
            return cwd;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(Path::to_path_buf);
        for _ in 0..5 {
            if let Some(d) = dir {
                if d.join("engine").join("run_desktop.py").exists() {
                    return d;
                }
                dir = d.parent().map(Path::to_path_buf);
            } else {
                break;
            }
        }
        if let Some(p) = exe.parent() {
            return p.to_path_buf();
        }
    }
    PathBuf::from(".")
}

fn resolve_state_dir(project_root: &Path) -> PathBuf {
    if let Ok(env_dir) = std::env::var("UNISON_DATA_DIR") {
        if !env_dir.trim().is_empty() {
            return PathBuf::from(env_dir);
        }
    }
    let dev_data = project_root.join("engine").join("data");
    if dev_data.exists() {
        return dev_data;
    }
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local_app).join("Unison").join("data");
    }
    dev_data
}

fn load_window_state(state_dir: &Path) -> WindowState {
    let p = state_dir.join("window_state.json");
    if let Ok(raw) = fs::read_to_string(p) {
        if let Ok(ws) = serde_json::from_str::<WindowState>(&raw) {
            return ws;
        }
    }
    WindowState::default()
}

fn save_window_state(state_dir: &Path, ws: &WindowState) {
    let _ = fs::create_dir_all(state_dir);
    let p = state_dir.join("window_state.json");
    if let Ok(raw) = serde_json::to_string(ws) {
        let _ = fs::write(p, raw);
    }
}

fn port_in_use(port: u16) -> bool {
    let addr: SocketAddr = format!("{HOST}:{port}").parse().unwrap();
    TcpStream::connect_timeout(&addr, Duration::from_millis(120)).is_ok()
}

fn is_unison_alive(port: u16) -> bool {
    let addr: SocketAddr = format!("{HOST}:{port}").parse().unwrap();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(750)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
    let req = format!("GET /api/health HTTP/1.0\r\nHost: {HOST}:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = Vec::with_capacity(1024);
    let _ = stream.read_to_end(&mut buf);
    let resp = String::from_utf8_lossy(&buf);
    resp.contains("unison-python")
}

fn pick_free_port() -> u16 {
    TcpListener::bind((HOST, 0))
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(DEFAULT_PORT)
}

fn spawn_python_engine(
    project_root: &Path,
    state_dir: &Path,
    port: u16,
    proxy: Option<&audio_proxy::ProxyHandle>,
) -> Option<Child> {
    // Prefer bundled headless engine next to exe if present, otherwise venv python
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));

    let mut cmd = if let Some(bundled) = exe_dir
        .as_ref()
        .map(|d| d.join("UnisonEngine.exe"))
        .filter(|p| p.exists())
    {
        let mut c = Command::new(bundled);
        c.arg("--headless");
        c
    } else {
        let py = project_root
            .join("engine")
            .join(".venv")
            .join("Scripts")
            .join("python.exe");
        let script = project_root.join("engine").join("run_desktop.py");
        if !py.exists() || !script.exists() {
            return None;
        }
        let mut c = Command::new(py);
        c.arg(script).arg("--headless");
        c
    };

    cmd.env("UNISON_PORT", port.to_string());
    cmd.env("UNISON_DATA_DIR", state_dir.as_os_str());
    if let Some(px) = proxy {
        cmd.env("UNISON_PROXY_PORT", px.port.to_string());
        cmd.env("UNISON_PROXY_TOKEN", &px.token);
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd.spawn().ok()
}

fn wait_for_health(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if is_unison_alive(port) {
            return true;
        }
        thread::sleep(Duration::from_millis(60));
    }
    false
}

#[cfg(windows)]
mod win32 {
    use std::ffi::OsStr;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStrExt;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_CLOAK, DWMWA_USE_IMMERSIVE_DARK_MODE,
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallWindowProcW, GetWindowLongPtrW, IsZoomed, SendMessageW, SetWindowLongPtrW,
        SetWindowPos, SystemParametersInfoW, GWL_EXSTYLE, GWL_STYLE, GWLP_WNDPROC, MINMAXINFO,
        SPI_GETWORKAREA, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
        WM_GETMINMAXINFO, WM_NCCALCSIZE, WM_NCLBUTTONDOWN, WS_CAPTION, WS_MAXIMIZEBOX,
        WS_MINIMIZEBOX, WS_SYSMENU, WS_THICKFRAME,
    };

    const WM_SIZE: u32 = 0x0005;
    const WM_SYSCOMMAND: u32 = 0x0112;
    const WM_HOTKEY: u32 = 0x0312;
    const WM_APP_REFRESH_WEBVIEW: u32 = 0x8000 + 42;
    const SIZE_RESTORED: usize = 0;
    const SIZE_MINIMIZED: usize = 1;
    const SIZE_MAXIMIZED: usize = 2;
    const SC_RESTORE: usize = 0xF120;
    const WS_EX_LAYERED: isize = 0x0008_0000;
    const SWP_NOREDRAW: u32 = 0x0008;
    const GW_CHILD: u32 = 5;
    const GW_HWNDNEXT: u32 = 2;
    const RDW_INVALIDATE: u32 = 0x0001;
    const RDW_ERASE: u32 = 0x0004;
    const RDW_ALLCHILDREN: u32 = 0x0080;
    const RDW_UPDATENOW: u32 = 0x0100;
    const RDW_FRAME: u32 = 0x0400;

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmExtendFrameIntoClientArea(hwnd: HWND, margins: *const Margins) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn ReleaseCapture() -> i32;
        fn SetForegroundWindow(hwnd: HWND) -> i32;
        fn BringWindowToTop(hwnd: HWND) -> i32;
        fn PostMessageW(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> i32;
        fn GetClientRect(hwnd: HWND, lp_rect: *mut RECT) -> i32;
        fn GetWindow(hwnd: HWND, u_cmd: u32) -> HWND;
        fn RedrawWindow(hwnd: HWND, lprc_update: *const RECT, hrgn_update: *mut core::ffi::c_void, flags: u32) -> i32;
        fn RegisterWindowMessageW(lp_string: *const u16) -> u32;
        fn AllowSetForegroundWindow(dw_process_id: u32) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(lp_mutex_attributes: *mut core::ffi::c_void, b_initial_owner: i32, lp_name: *const u16) -> *mut core::ffi::c_void;
        fn GetLastError() -> u32;
    }

    static RESTORE_WINDOW_MSG: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

    fn wide_str(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Returns `Some(mutex_handle)` for the primary instance (keep alive until exit),
    /// or `None` if another Unison instance is already running (signals it to restore from tray).
    pub fn acquire_single_instance() -> Option<usize> {
        let mutex_name = wide_str("Local\\UnisonDesktopSingleInstanceMutex");
        let msg_name = wide_str("UnisonRestoreWindowMsg");
        unsafe {
            let msg_id = RegisterWindowMessageW(msg_name.as_ptr());
            RESTORE_WINDOW_MSG.store(msg_id, Ordering::SeqCst);
            let h = CreateMutexW(std::ptr::null_mut(), 0, mutex_name.as_ptr());
            if !h.is_null() && GetLastError() == 183 {
                let _ = AllowSetForegroundWindow(0xFFFF_FFFF); // ASFW_ANY
                if msg_id != 0 {
                    let _ = PostMessageW(0xFFFF as HWND, msg_id, 0, 0); // HWND_BROADCAST
                }
                return None;
            }
            Some(h as usize)
        }
    }

    static WAS_MINIMIZED: AtomicBool = AtomicBool::new(false);
    static IN_REFRESH_NUDGE: AtomicBool = AtomicBool::new(false);

    unsafe fn refresh_webview_surface(hwnd: HWND) {
        if IN_REFRESH_NUDGE.swap(true, Ordering::SeqCst) {
            return;
        }
        // Clear any stray WS_EX_LAYERED flag that leaves WebView2 transparent after restore
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if (ex & WS_EX_LAYERED) != 0 {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex & !WS_EX_LAYERED);
        }
        // Guarantee window is uncloaked
        let zero: i32 = 0;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_CLOAK as u32,
            &zero as *const _ as *const _,
            size_of::<i32>() as u32,
        );
        // Re-notify frame/DWM composition
        SetWindowPos(
            hwnd,
            std::ptr::null_mut(),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );

        let mut cr: RECT = std::mem::zeroed();
        if GetClientRect(hwnd, &mut cr) != 0 {
            let cw = (cr.right - cr.left).max(1);
            let ch = (cr.bottom - cr.top).max(2);

            // Force every direct WebView2 host child to re-commit its DirectComposition swapchain
            // via an invisible 1px height bounce (outer window never moves or un-maximizes).
            let mut child = GetWindow(hwnd, GW_CHILD);
            while !child.is_null() {
                SetWindowPos(
                    child,
                    std::ptr::null_mut(),
                    0,
                    0,
                    cw,
                    ch - 1,
                    SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOREDRAW,
                );
                SetWindowPos(
                    child,
                    std::ptr::null_mut(),
                    0,
                    0,
                    cw,
                    ch,
                    SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
                child = GetWindow(child, GW_HWNDNEXT);
            }

            // Re-dispatch WM_SIZE so wry / Chromium re-syncs controller bounds immediately
            let size_type = if IsZoomed(hwnd) != 0 { SIZE_MAXIMIZED } else { SIZE_RESTORED };
            let lparam = ((ch as usize) << 16) | ((cw as usize) & 0xFFFF);
            let _ = SendMessageW(hwnd, WM_SIZE, size_type, lparam as LPARAM);
        }

        let _ = RedrawWindow(
            hwnd,
            std::ptr::null(),
            std::ptr::null_mut(),
            RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN | RDW_UPDATENOW | RDW_FRAME,
        );
        IN_REFRESH_NUDGE.store(false, Ordering::SeqCst);
    }

    pub fn schedule_restore_refresh(hwnd_raw: isize) {
        unsafe {
            let _ = PostMessageW(hwnd_raw as HWND, WM_APP_REFRESH_WEBVIEW, 0, 0);
        }
        std::thread::spawn(move || {
            for delay_ms in [90_u64, 240_u64] {
                std::thread::sleep(std::time::Duration::from_millis(delay_ms));
                unsafe {
                    let _ = PostMessageW(hwnd_raw as HWND, WM_APP_REFRESH_WEBVIEW, 0, 0);
                }
            }
        });
    }

    pub fn force_foreground(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        unsafe {
            let _ = BringWindowToTop(hwnd);
            let _ = SetForegroundWindow(hwnd);
        }
    }

    #[repr(C)]
    struct Margins {
        cx_left_width: i32,
        cx_right_width: i32,
        cy_top_height: i32,
        cy_bottom_height: i32,
    }

    static ORIG_WNDPROC: OnceLock<isize> = OnceLock::new();

    unsafe extern "system" fn snap_wndproc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_APP_REFRESH_WEBVIEW {
            refresh_webview_surface(hwnd);
            return 0;
        }
        let restore_msg = RESTORE_WINDOW_MSG.load(Ordering::Relaxed);
        if restore_msg != 0 && msg == restore_msg {
            if let Some(app) = crate::GLOBAL_APP_HANDLE.get() {
                crate::restore_from_tray(app);
            }
            return 0;
        }
        if msg == WM_HOTKEY {
            if let Some(action) = crate::hotkeys::lookup(wparam as i32) {
                if let Some(app) = crate::GLOBAL_APP_HANDLE.get() {
                    if action == "play_pause" && crate::WEBVIEW_SUSPENDED.load(Ordering::SeqCst) {
                        let _ = crate::audio_player::toggle_play_pause_headless();
                    } else {
                        crate::resume_webview_for_event(app);
                        let _ = tauri::Emitter::emit(app, "unison-media-action", action);
                    }
                }
            }
            return 0;
        }
        if msg == WM_SYSCOMMAND && (wparam & 0xFFF0) == SC_RESTORE {
            WAS_MINIMIZED.store(true, Ordering::SeqCst);
        }
        if msg == WM_NCCALCSIZE {
            if wparam != 0 && lparam != 0 && IsZoomed(hwnd) != 0 {
                let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                if !mon.is_null() {
                    let mut mi: MONITORINFO = std::mem::zeroed();
                    mi.cbSize = size_of::<MONITORINFO>() as u32;
                    if GetMonitorInfoW(mon, &mut mi) != 0 {
                        let rect = &mut *(lparam as *mut RECT);
                        rect.left = mi.rcWork.left;
                        rect.top = mi.rcWork.top;
                        rect.right = mi.rcWork.right;
                        rect.bottom = mi.rcWork.bottom;
                    }
                }
            }
            return 0;
        }
        if msg == WM_GETMINMAXINFO && lparam != 0 {
            let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            if !mon.is_null() {
                let mut mi: MONITORINFO = std::mem::zeroed();
                mi.cbSize = size_of::<MONITORINFO>() as u32;
                if GetMonitorInfoW(mon, &mut mi) != 0 {
                    let mmi = &mut *(lparam as *mut MINMAXINFO);
                    mmi.ptMaxPosition = POINT {
                        x: mi.rcWork.left - mi.rcMonitor.left,
                        y: mi.rcWork.top - mi.rcMonitor.top,
                    };
                    mmi.ptMaxSize = POINT {
                        x: mi.rcWork.right - mi.rcWork.left,
                        y: mi.rcWork.bottom - mi.rcWork.top,
                    };
                }
            }
        }
        let res = if let Some(&orig) = ORIG_WNDPROC.get() {
            let prev: unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT =
                std::mem::transmute(orig);
            CallWindowProcW(Some(prev), hwnd, msg, wparam, lparam)
        } else {
            0
        };
        if msg == WM_SIZE && !IN_REFRESH_NUDGE.load(Ordering::SeqCst) {
            if wparam == SIZE_MINIMIZED {
                WAS_MINIMIZED.store(true, Ordering::SeqCst);
                if let Some(app) = crate::GLOBAL_APP_HANDLE.get() {
                    let _ = tauri::Emitter::emit(app, "unison-window-visible", false);
                    crate::schedule_webview_suspend(app);
                }
            } else if (wparam == SIZE_RESTORED || wparam == SIZE_MAXIMIZED)
                && WAS_MINIMIZED.swap(false, Ordering::SeqCst)
            {
                crate::WINDOW_IS_HIDDEN.store(false, Ordering::SeqCst);
                if let Some(app) = crate::GLOBAL_APP_HANDLE.get() {
                    crate::resume_webview_for_event(app);
                    let _ = tauri::Emitter::emit(app, "unison-window-visible", true);
                }
                schedule_restore_refresh(hwnd as isize);
            }
        }
        res
    }

    pub fn enable_native_frame(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        unsafe {
            let orig = GetWindowLongPtrW(hwnd, GWLP_WNDPROC);
            if orig != 0 && ORIG_WNDPROC.set(orig).is_ok() {
                SetWindowLongPtrW(
                    hwnd,
                    GWLP_WNDPROC,
                    snap_wndproc as *const () as usize as isize,
                );
            }
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            let new_style = style
                | (WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU)
                    as isize;
            SetWindowLongPtrW(hwnd, GWL_STYLE, new_style);
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
            let margins = Margins {
                cx_left_width: 0,
                cx_right_width: 0,
                cy_top_height: 1,
                cy_bottom_height: 0,
            };
            let _ = DwmExtendFrameIntoClientArea(hwnd, &margins as *const _ as *const _);
            apply_win11_corners(hwnd_raw);
        }
    }

    pub fn apply_win11_corners(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        let pref: i32 = DWMWCP_ROUND;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                &pref as *const _ as *const _,
                size_of::<i32>() as u32,
            );
        }
    }

    pub fn apply_dwm_dark_mode(hwnd_raw: isize, is_dark: bool) {
        let hwnd = hwnd_raw as HWND;
        let val: i32 = if is_dark { 1 } else { 0 };
        unsafe {
            let hr = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                &val as *const _ as *const _,
                size_of::<i32>() as u32,
            );
            if hr != 0 {
                let _ = DwmSetWindowAttribute(
                    hwnd,
                    19,
                    &val as *const _ as *const _,
                    size_of::<i32>() as u32,
                );
            }
        }
    }

    pub fn set_cloaked(hwnd_raw: isize, cloaked: bool) {
        let hwnd = hwnd_raw as HWND;
        let val: i32 = if cloaked { 1 } else { 0 };
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_CLOAK as u32,
                &val as *const _ as *const _,
                size_of::<i32>() as u32,
            );
        }
    }

    pub fn get_work_area(hwnd_raw: isize) -> Option<(i32, i32, i32, i32)> {
        let hwnd = hwnd_raw as HWND;
        unsafe {
            let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            if !mon.is_null() {
                let mut mi: MONITORINFO = std::mem::zeroed();
                mi.cbSize = size_of::<MONITORINFO>() as u32;
                if GetMonitorInfoW(mon, &mut mi) != 0 {
                    return Some((
                        mi.rcWork.left,
                        mi.rcWork.top,
                        mi.rcWork.right - mi.rcWork.left,
                        mi.rcWork.bottom - mi.rcWork.top,
                    ));
                }
            }
            let mut r: RECT = std::mem::zeroed();
            if SystemParametersInfoW(SPI_GETWORKAREA, 0, &mut r as *mut _ as *mut _, 0) != 0 {
                return Some((r.left, r.top, r.right - r.left, r.bottom - r.top));
            }
        }
        None
    }

    pub fn start_nc_action(hwnd_raw: isize, hit_code: usize) {
        let hwnd = hwnd_raw as HWND;
        unsafe {
            let _ = ReleaseCapture();
            SendMessageW(hwnd, WM_NCLBUTTONDOWN, hit_code, 0);
        }
    }

    pub fn open_url_shell(url: &str) -> bool {
        let op: Vec<u16> = OsStr::new("open").encode_wide().chain(Some(0)).collect();
        let target: Vec<u16> = OsStr::new(url).encode_wide().chain(Some(0)).collect();
        let res = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                op.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1, // SW_SHOWNORMAL
            )
        };
        (res as isize) > 32
    }
}

fn hwnd_of(win: &tauri::WebviewWindow) -> Option<isize> {
    #[cfg(windows)]
    {
        return win.hwnd().ok().map(|h| h.0 as isize);
    }
    #[cfg(not(windows))]
    {
        let _ = win;
        None
    }
}

fn local_http_json(
    port: u16,
    method: &str,
    path: &str,
    body: Option<&str>,
) -> Option<String> {
    let addr: SocketAddr = format!("{HOST}:{port}").parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(12)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let req = if let Some(b) = body {
        format!(
            "{method} {path} HTTP/1.1\r\nHost: {HOST}:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}",
            b.len()
        )
    } else {
        format!(
            "{method} {path} HTTP/1.1\r\nHost: {HOST}:{port}\r\nConnection: close\r\n\r\n"
        )
    };
    stream.write_all(req.as_bytes()).ok()?;
    let mut buf = Vec::with_capacity(4096);
    let _ = stream.read_to_end(&mut buf);
    let raw = String::from_utf8_lossy(&buf).to_string();
    let (_, body_part) = raw.split_once("\r\n\r\n")?;
    Some(body_part.to_string())
}

fn emit_auth_event_profile(
    app: &AppHandle,
    provider: &str,
    status: &str,
    profile: Option<serde_json::Value>,
    error: Option<&str>,
) {
    if let Some(main) = app.get_webview_window("main") {
        let payload = serde_json::json!({
            "provider": provider,
            "status": status,
            "profile": profile,
            "error": error,
        });
        let js = format!(
            "window.dispatchEvent(new CustomEvent('unison:account-auth', {{ detail: {} }}));",
            payload
        );
        let _ = main.eval(&js);
    }
}

fn emit_auth_event(app: &AppHandle, provider: &str, status: &str, error: Option<&str>) {
    emit_auth_event_profile(app, provider, status, None, error);
}

fn netscape_from_webview(aw: &tauri::WebviewWindow, urls: &[&str]) -> (String, std::collections::HashSet<String>) {
    use std::collections::HashSet;
    let mut lines = vec![
        "# Netscape HTTP Cookie File".to_string(),
        "# Generated locally by Unison (encrypted with Windows DPAPI)".to_string(),
    ];
    let mut seen: HashSet<(String, String, String)> = HashSet::new();
    let mut names: HashSet<String> = HashSet::new();
    for u in urls {
        let Ok(parsed) = u.parse::<tauri::Url>() else {
            continue;
        };
        let Ok(cookies) = aw.cookies_for_url(parsed) else {
            continue;
        };
        for c in cookies {
            let domain = c
                .domain()
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| {
                    u.parse::<tauri::Url>()
                        .ok()
                        .and_then(|x| x.host_str().map(|h| h.to_string()))
                        .unwrap_or_default()
                });
            if domain.is_empty() {
                continue;
            }
            let path = c.path().unwrap_or("/").to_string();
            let name = c.name().to_string();
            let value = c.value().to_string();
            if value.is_empty() {
                continue;
            }
            let key = (domain.clone(), path.clone(), name.clone());
            if !seen.insert(key) {
                continue;
            }
            names.insert(name.clone());
            let include_sub = if domain.starts_with('.') { "TRUE" } else { "FALSE" };
            let secure = if c.secure().unwrap_or(false) { "TRUE" } else { "FALSE" };
            let exp_ts = c
                .expires_datetime()
                .map(|dt| dt.unix_timestamp().max(0))
                .unwrap_or(0);
            lines.push(format!(
                "{domain}\t{include_sub}\t{path}\t{secure}\t{exp_ts}\t{name}\t{value}"
            ));
        }
    }
    (format!("{}\n", lines.join("\n")), names)
}

fn fetch_soundcloud_profile_url(oauth_token: &str) -> Option<String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(6))
        .build()
        .ok()?;
    let resp = client
        .get("https://api-v2.soundcloud.com/me")
        .header("Authorization", format!("OAuth {oauth_token}"))
        .header("Accept", "application/json")
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .send()
        .ok()?;
    let json: serde_json::Value = resp.json().ok()?;
    json.get("permalink_url")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("https://soundcloud.com/"))
        .map(|s| s.to_string())
}

fn reveal_main_window(app: &AppHandle) {
    let state = app.state::<Arc<AppState>>();
    if state.revealed.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(windows)]
        if let Some(hwnd) = hwnd_of(&win) {
            let is_dark = state.theme.lock().map(|t| *t == "dark").unwrap_or(false);
            win32::apply_win11_corners(hwnd);
            win32::apply_dwm_dark_mode(hwnd, is_dark);
            win32::set_cloaked(hwnd, false);
        }
        if win.is_minimized().unwrap_or(false) {
            let _ = win.unminimize();
        }
        let _ = win.show();
        if state.maximized.load(Ordering::Relaxed) {
            let _ = win.maximize();
        }
        let _ = win.set_focus();
        #[cfg(windows)]
        if let Some(hwnd) = hwnd_of(&win) {
            win32::force_foreground(hwnd);
        }
        let _ = win.eval(
            "window.__unisonWindowShown = true; window.dispatchEvent(new CustomEvent('unison-window-shown'));",
        );
    }
    let _ = state.boot_instant.elapsed();
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

fn is_allowed_update_url(raw: &str) -> bool {
    let Ok(parsed) = raw.trim().parse::<tauri::Url>() else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let path = parsed.path().to_ascii_lowercase();
    if host == "github.com" {
        return path.starts_with("/trytof1y/unison/releases/download/");
    }
    host == "objects.githubusercontent.com" || host == "release-assets.githubusercontent.com"
}

fn emit_update_progress(app: &AppHandle, detail: serde_json::Value) {
    if let Some(main) = app.get_webview_window("main") {
        let js = format!(
            "window.dispatchEvent(new CustomEvent('unison-update-progress', {{ detail: {} }}));",
            detail
        );
        let _ = main.eval(&js);
    }
}

#[tauri::command]
fn download_and_install_update(
    app: AppHandle,
    url: String,
    version: String,
    sha256: Option<String>,
) -> serde_json::Value {
    if !is_allowed_update_url(&url) {
        return serde_json::json!({
            "ok": false,
            "error": if is_en() { "Invalid update URL." } else { "Недопустимый URL обновления." }
        });
    }
    let safe_ver: String = version
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-')
        .take(24)
        .collect();
    if safe_ver.is_empty() {
        return serde_json::json!({
            "ok": false,
            "error": if is_en() { "Invalid version." } else { "Некорректная версия." }
        });
    }

    let app_clone = app.clone();
    let expected_sha = sha256.map(|s| s.trim().to_ascii_lowercase()).filter(|s| s.len() == 64);

    thread::spawn(move || {
        use sha2::{Digest, Sha256};

        let dst = std::env::temp_dir().join(format!("Unison-Update-{safe_ver}.exe"));
        let client = match reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(600))
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.previous().len() >= 8 {
                    return attempt.error("too many redirects");
                }
                if is_allowed_update_url(attempt.url().as_str()) {
                    attempt.follow()
                } else {
                    attempt.error("redirect blocked")
                }
            }))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                emit_update_progress(
                    &app_clone,
                    serde_json::json!({ "phase": "error", "error": format!("HTTP init: {e}") }),
                );
                return;
            }
        };

        let mut resp = match client
            .get(&url)
            .header("User-Agent", concat!("Unison-Player/", env!("CARGO_PKG_VERSION")))
            .send()
        {
            Ok(r) => r,
            Err(e) => {
                let msg = if is_en() {
                    format!("Download error: {e}")
                } else {
                    format!("Ошибка загрузки: {e}")
                };
                emit_update_progress(
                    &app_clone,
                    serde_json::json!({ "phase": "error", "error": msg }),
                );
                return;
            }
        };
        if !resp.status().is_success() {
            emit_update_progress(
                &app_clone,
                serde_json::json!({ "phase": "error", "error": format!("HTTP {}", resp.status().as_u16()) }),
            );
            return;
        }

        let total = resp.content_length().unwrap_or(0);
        let mut file = match fs::File::create(&dst) {
            Ok(f) => f,
            Err(e) => {
                let msg = if is_en() {
                    format!("File error: {e}")
                } else {
                    format!("Файл: {e}")
                };
                emit_update_progress(
                    &app_clone,
                    serde_json::json!({ "phase": "error", "error": msg }),
                );
                return;
            }
        };

        let mut hasher = Sha256::new();
        let mut downloaded: u64 = 0;
        let mut buf = vec![0u8; 64 * 1024];
        let mut last_pct: i32 = -1;
        let mut last_emit = Instant::now();

        loop {
            match resp.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if let Err(e) = file.write_all(&buf[..n]) {
                        drop(file);
                        let _ = fs::remove_file(&dst);
                        let msg = if is_en() {
                            format!("Write error: {e}")
                        } else {
                            format!("Запись: {e}")
                        };
                        emit_update_progress(
                            &app_clone,
                            serde_json::json!({ "phase": "error", "error": msg }),
                        );
                        return;
                    }
                    hasher.update(&buf[..n]);
                    downloaded += n as u64;
                    let pct = if total > 0 {
                        ((downloaded * 100) / total).min(100) as i32
                    } else {
                        -1
                    };
                    if pct != last_pct || last_emit.elapsed() >= Duration::from_millis(140) {
                        last_pct = pct;
                        last_emit = Instant::now();
                        emit_update_progress(
                            &app_clone,
                            serde_json::json!({
                                "phase": "downloading",
                                "percent": pct.max(0),
                                "downloaded": downloaded,
                                "total": total,
                            }),
                        );
                    }
                }
                Err(e) => {
                    drop(file);
                    let _ = fs::remove_file(&dst);
                    let msg = if is_en() {
                        format!("Network error: {e}")
                    } else {
                        format!("Сеть: {e}")
                    };
                    emit_update_progress(
                        &app_clone,
                        serde_json::json!({ "phase": "error", "error": msg }),
                    );
                    return;
                }
            }
        }
        let _ = file.flush();
        drop(file);

        if let Some(exp) = expected_sha {
            emit_update_progress(&app_clone, serde_json::json!({ "phase": "verifying", "percent": 100 }));
            let digest = hasher.finalize();
            let actual: String = digest.iter().map(|b| format!("{b:02x}")).collect();
            if actual != exp {
                let _ = fs::remove_file(&dst);
                let msg = if is_en() {
                    "SHA-256 checksum mismatch. Update cancelled."
                } else {
                    "Контрольная сумма SHA-256 не совпала. Обновление отменено."
                };
                emit_update_progress(
                    &app_clone,
                    serde_json::json!({ "phase": "error", "error": msg }),
                );
                return;
            }
        }

        emit_update_progress(&app_clone, serde_json::json!({ "phase": "launching", "percent": 100 }));
        let mut cmd = Command::new(&dst);
        cmd.args(["/SILENT", "/CLOSEAPPLICATIONS", "/RESTARTAPPLICATIONS"]);
        if let Err(e) = cmd.spawn() {
            let msg = if is_en() {
                format!("Installer launch error: {e}")
            } else {
                format!("Запуск установщика: {e}")
            };
            emit_update_progress(
                &app_clone,
                serde_json::json!({ "phase": "error", "error": msg }),
            );
            return;
        }
        thread::sleep(Duration::from_millis(250));
        app_clone.exit(0);
    });

    serde_json::json!({ "ok": true })
}

#[tauri::command]
fn ping_bench() -> u64 {
    1
}

#[tauri::command]
fn app_ready(app: AppHandle, state: tauri::State<'_, Arc<AppState>>) -> bool {
    if !state.navigated_to_engine.load(Ordering::SeqCst) {
        return false;
    }
    state.app_ready.store(true, Ordering::SeqCst);
    let app_clone = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(120));
        reveal_main_window(&app_clone);
    });
    true
}

#[tauri::command]
fn set_native_theme(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, theme: String) -> bool {
    let is_dark = theme.eq_ignore_ascii_case("dark");
    let norm = if is_dark { "dark" } else { "light" }.to_string();
    if let Ok(mut g) = state.theme.lock() {
        *g = norm.clone();
    }
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(windows)]
        if let Some(hwnd) = hwnd_of(&win) {
            win32::apply_dwm_dark_mode(hwnd, is_dark);
        }
        let color = if is_dark {
            tauri::window::Color(10, 10, 12, 255)
        } else {
            tauri::window::Color(247, 246, 243, 255)
        };
        let _ = win.set_background_color(Some(color));
    }
    let mut ws = load_window_state(&state.state_dir);
    ws.theme = Some(norm);
    save_window_state(&state.state_dir, &ws);
    true
}

#[tauri::command]
fn minimize_window(app: AppHandle) -> bool {
    if let Some(win) = app.get_webview_window("main") {
        return win.minimize().is_ok();
    }
    false
}

#[tauri::command]
fn is_maximized(app: AppHandle, state: tauri::State<'_, Arc<AppState>>) -> bool {
    if let Some(win) = app.get_webview_window("main") {
        let mx = win.is_maximized().unwrap_or(false);
        state.maximized.store(mx, Ordering::Relaxed);
        return mx;
    }
    state.maximized.load(Ordering::Relaxed)
}

#[tauri::command]
fn toggle_maximize(app: AppHandle, state: tauri::State<'_, Arc<AppState>>) -> bool {
    let Some(win) = app.get_webview_window("main") else {
        return false;
    };
    let cur = win.is_maximized().unwrap_or(false);
    if cur {
        let _ = win.unmaximize();
        #[cfg(windows)]
        if let Some(hwnd) = hwnd_of(&win) {
            if let Some((ax, ay, aw, ah)) = win32::get_work_area(hwnd) {
                let w = RESTORE_DEFAULT_W.min((aw - 48).max(640));
                let h = RESTORE_DEFAULT_H.min((ah - 48).max(420));
                let x = ax + ((aw - w) / 2).max(0);
                let y = ay + ((ah - h) / 2).max(0);
                let _ = win.set_size(tauri::PhysicalSize::new(w as u32, h as u32));
                let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
                if let Ok(mut g) = state.saved_size.lock() {
                    *g = (w, h);
                }
            }
        }
        state.maximized.store(false, Ordering::Relaxed);
        false
    } else {
        let _ = win.maximize();
        state.maximized.store(true, Ordering::Relaxed);
        true
    }
}

fn persist_current_window_state(app: &AppHandle, state: &AppState) {
    let icon_variant = state.icon_variant.lock().ok().map(|v| v.clone());
    let language = state.language.lock().ok().map(|v| v.clone());
    if !state.remember_bounds.load(Ordering::Relaxed) {
        let theme = state.theme.lock().ok().map(|t| t.clone());
        save_window_state(
            &state.state_dir,
            &WindowState {
                width: None,
                height: None,
                x: None,
                y: None,
                maximized: state.start_maximized.load(Ordering::Relaxed),
                theme,
                icon_variant,
                language,
            },
        );
        return;
    }
    if let Some(win) = app.get_webview_window("main") {
        let mx = win.is_maximized().unwrap_or(false);
        let (w, h, x, y) = if state.mini.load(Ordering::Relaxed) {
            let (sw, sh) = *state.saved_size.lock().unwrap();
            (sw, sh, None, None)
        } else if let (Ok(sz), Ok(pos)) = (win.outer_size(), win.outer_position()) {
            (sz.width as i32, sz.height as i32, Some(pos.x), Some(pos.y))
        } else {
            (1280, 820, None, None)
        };
        let theme = state.theme.lock().ok().map(|t| t.clone());
        save_window_state(
            &state.state_dir,
            &WindowState {
                width: Some(w),
                height: Some(h),
                x,
                y,
                maximized: if state.mini.load(Ordering::Relaxed) {
                    state.was_maximized.load(Ordering::Relaxed)
                } else {
                    mx
                },
                theme,
                icon_variant,
                language,
            },
        );
    }
}

fn apply_language_labels(app: &AppHandle, state: &AppState, en: bool) {
    let title = if en {
        "Unison — Unified Music Player"
    } else {
        "Unison — Единый музыкальный плеер"
    };
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_title(title);
    }
    if let Ok(g) = state.tray_items.lock() {
        if let Some(items) = g.as_ref() {
            let _ = items.play_pause.set_text(if en { "Play / Pause" } else { "Пауза / Воспроизведение" });
            let _ = items.next.set_text(if en { "Next track" } else { "Следующий трек" });
            let _ = items.prev.set_text(if en { "Previous track" } else { "Предыдущий трек" });
            let _ = items.show.set_text(if en { "Show Unison" } else { "Показать Unison" });
            let _ = items.quit.set_text(if en { "Quit" } else { "Выход" });
        }
    }
}

#[tauri::command]
fn set_language(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, lang: String) -> bool {
    let en = lang.trim().eq_ignore_ascii_case("en");
    let norm = if en { "en" } else { "ru" };
    APP_LANG_EN.store(en, Ordering::Relaxed);
    if let Ok(mut g) = state.language.lock() {
        *g = norm.to_string();
    }
    apply_language_labels(&app, &state, en);
    persist_current_window_state(&app, &state);
    true
}

#[tauri::command]
fn set_app_icon(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, variant: String) -> bool {
    let normalized = if variant == "light" { "light" } else { "dark" };
    if let Ok(mut g) = state.icon_variant.lock() {
        *g = normalized.to_string();
    }
    let img = app_icon_for_variant(normalized);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_icon(img.clone());
    }
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_icon(Some(img));
    }
    persist_current_window_state(&app, &state);
    true
}

fn restore_from_tray(app: &AppHandle) {
    WINDOW_IS_HIDDEN.store(false, Ordering::SeqCst);
    resume_webview_for_event(app);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        let _ = tauri::Emitter::emit(app, "unison-window-visible", true);
        #[cfg(windows)]
        if let Some(hwnd) = hwnd_of(&win) {
            win32::force_foreground(hwnd);
            win32::schedule_restore_refresh(hwnd);
        }
    }
}

#[tauri::command]
fn show_main_window(app: AppHandle) -> bool {
    restore_from_tray(&app);
    true
}

#[tauri::command]
fn audio_load(app: AppHandle, url: String, autoplay: bool, start_ms: u64) -> audio_player::AudioStateSnapshot {
    audio_player::load(&app, url, autoplay, start_ms)
}

#[tauri::command]
fn audio_play(app: AppHandle) -> audio_player::AudioStateSnapshot {
    audio_player::play(&app)
}

#[tauri::command]
fn audio_pause(app: AppHandle) -> audio_player::AudioStateSnapshot {
    audio_player::pause(&app)
}

#[tauri::command]
fn audio_stop(app: AppHandle) -> audio_player::AudioStateSnapshot {
    audio_player::stop(&app)
}

#[tauri::command]
fn audio_seek(app: AppHandle, ms: u64) -> audio_player::AudioStateSnapshot {
    audio_player::seek(&app, ms)
}

#[tauri::command]
fn audio_set_volume(volume: f32) -> bool {
    audio_player::set_volume(volume);
    true
}

#[tauri::command]
fn audio_set_eq(enabled: bool, gains: Vec<f32>, preamp_db: f32, balance: f32) -> bool {
    audio_player::set_eq(enabled, &gains, preamp_db, balance);
    true
}

#[tauri::command]
fn audio_set_normalize(enabled: bool) -> bool {
    audio_player::set_normalize(enabled);
    true
}

#[tauri::command]
fn audio_set_fade(value: f32, _ramp_sec: Option<f32>) -> bool {
    audio_player::set_fade(value);
    true
}

#[tauri::command]
fn audio_set_analyser_active(active: bool) -> bool {
    audio_player::set_analyser_active(active);
    true
}

#[tauri::command]
fn audio_get_state() -> audio_player::AudioStateSnapshot {
    audio_player::get_state()
}

#[tauri::command]
fn audio_get_spectrum(bins: Option<usize>) -> Vec<u8> {
    audio_player::get_spectrum(bins.unwrap_or(64))
}

#[tauri::command]
fn close_window(app: AppHandle, state: tauri::State<'_, Arc<AppState>>) -> bool {
    if let Some(win) = app.get_webview_window("main") {
        persist_current_window_state(&app, &state);
        if state.close_to_tray.load(Ordering::Relaxed) && !state.exiting.load(Ordering::Relaxed) {
            let _ = tauri::Emitter::emit(&app, "unison-window-visible", false);
            let _ = win.hide();
            schedule_webview_suspend(&app);
            return true;
        }
        state.exiting.store(true, Ordering::SeqCst);
        let _ = win.close();
        return true;
    }
    false
}

#[tauri::command]
fn quit_app(app: AppHandle, state: tauri::State<'_, Arc<AppState>>) -> bool {
    state.exiting.store(true, Ordering::SeqCst);
    persist_current_window_state(&app, &state);
    app.exit(0);
    true
}

#[tauri::command]
fn set_window_prefs(
    close_to_tray: bool,
    remember_bounds: bool,
    start_maximized: bool,
    state: tauri::State<'_, Arc<AppState>>,
) -> bool {
    state.close_to_tray.store(close_to_tray, Ordering::Relaxed);
    state.remember_bounds.store(remember_bounds, Ordering::Relaxed);
    state.start_maximized.store(start_maximized, Ordering::Relaxed);
    true
}

#[tauri::command]
fn set_global_hotkeys(
    app: AppHandle,
    enabled: bool,
    bindings: HashMap<String, String>,
) -> Vec<String> {
    #[cfg(windows)]
    {
        if let Some(win) = app.get_webview_window("main") {
            if let Some(hwnd) = hwnd_of(&win) {
                return hotkeys::apply(hwnd, enabled, &bindings);
            }
        }
    }
    let _ = (app, enabled, bindings);
    Vec::new()
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn update_media_metadata(
    title: String,
    artist: String,
    album: String,
    artwork_url: Option<String>,
    external_url: Option<String>,
    provider: String,
    is_playing: bool,
    position_ms: u64,
    duration_ms: u64,
    has_track: bool,
    discord_enabled: bool,
    state: tauri::State<'_, Arc<AppState>>,
) -> bool {
    if let Ok(guard) = state.smtc.lock() {
        if let Some(smtc_handle) = guard.as_ref() {
            smtc_handle.update(smtc::SmtcUpdate {
                title: title.clone(),
                artist: artist.clone(),
                album: album.clone(),
                artwork_url: artwork_url.clone(),
                is_playing,
                position_ms,
                duration_ms,
                has_track,
            });
        }
    }
    if has_track && discord_enabled {
        state.discord.send(discord_rpc::RpcCommand::Update {
            enabled: true,
            title,
            artist,
            album,
            artwork_url,
            external_url,
            provider,
            is_playing,
            position_ms,
            duration_ms,
        });
    } else {
        state.discord.send(discord_rpc::RpcCommand::Clear);
    }
    true
}

#[tauri::command]
fn start_drag(app: AppHandle) -> bool {
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(windows)]
        if let Some(hwnd) = hwnd_of(&win) {
            win32::start_nc_action(hwnd, 2); // HTCAPTION
            return true;
        }
        return win.start_dragging().is_ok();
    }
    false
}

#[tauri::command]
fn start_resize(app: AppHandle, edge: String) -> bool {
    let hit = match edge.as_str() {
        "left" => 10usize,
        "right" => 11,
        "top" => 12,
        "top-left" => 13,
        "top-right" => 14,
        "bottom" => 15,
        "bottom-left" => 16,
        "bottom-right" => 17,
        _ => return false,
    };
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(windows)]
        if let Some(hwnd) = hwnd_of(&win) {
            win32::start_nc_action(hwnd, hit);
            return true;
        }
    }
    false
}

#[tauri::command]
fn toggle_mini(
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    enable: Option<bool>,
) -> bool {
    let cur = state.mini.load(Ordering::Relaxed);
    let target = enable.unwrap_or(!cur);
    let Some(win) = app.get_webview_window("main") else {
        return cur;
    };
    if target == cur {
        return cur;
    }
    if target {
        let was_mx = win.is_maximized().unwrap_or(false);
        state.was_maximized.store(was_mx, Ordering::Relaxed);
        if was_mx {
            let _ = win.unmaximize();
        } else if let Ok(sz) = win.outer_size() {
            if let Ok(mut g) = state.saved_size.lock() {
                *g = (sz.width as i32, sz.height as i32);
            }
        }
        let _ = win.set_always_on_top(true);
        let _ = win.set_size(LogicalSize::new(400.0, 178.0));
        state.mini.store(true, Ordering::Relaxed);
        true
    } else {
        let _ = win.set_always_on_top(false);
        let (w, h) = *state.saved_size.lock().unwrap();
        let _ = win.set_size(tauri::PhysicalSize::new(w.max(720) as u32, h.max(500) as u32));
        if state.was_maximized.load(Ordering::Relaxed) {
            let _ = win.maximize();
        }
        state.mini.store(false, Ordering::Relaxed);
        false
    }
}

#[tauri::command]
fn is_mini(state: tauri::State<'_, Arc<AppState>>) -> bool {
    state.mini.load(Ordering::Relaxed)
}

#[tauri::command]
fn open_external(url: String) -> bool {
    let u = url.trim();
    if !(u.starts_with("https://") || u.starts_with("http://")) {
        return false;
    }
    #[cfg(windows)]
    {
        return win32::open_url_shell(u);
    }
    #[cfg(not(windows))]
    {
        let _ = u;
        false
    }
}

#[tauri::command]
fn close_auth_window(app: AppHandle, state: tauri::State<'_, Arc<AppState>>) -> bool {
    if let Ok(mut seq) = state.auth_seq.lock() {
        *seq += 1;
    }
    if let Some(w) = app.get_webview_window("auth") {
        let _ = w.close();
        return true;
    }
    false
}

#[tauri::command]
async fn open_auth_window(
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    provider: String,
    url: Option<String>,
) -> Result<serde_json::Value, String> {
    let target = url
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| match provider.as_str() {
            "yandex" => "https://oauth.yandex.ru/authorize?response_type=token&client_id=23cabbbdc6cd418abb4b39c32c41195d".to_string(),
            "vk" => "https://oauth.vk.com/authorize?client_id=2685278&scope=audio,offline&redirect_uri=https://oauth.vk.com/blank.html&display=page&response_type=token&v=5.131".to_string(),
            "soundcloud" => "https://soundcloud.com/signin".to_string(),
            "youtube" => "https://music.youtube.com".to_string(),
            _ => "".to_string(),
        });
    if target.is_empty() {
        return Ok(serde_json::json!({
            "ok": false,
            "error": if is_en() { "Authorization URL is missing." } else { "Не указан URL авторизации." }
        }));
    }
    let parsed = match target.parse::<tauri::Url>() {
        Ok(u) => u,
        Err(_) => return Ok(serde_json::json!({
            "ok": false,
            "error": if is_en() { "Invalid URL." } else { "Некорректный URL." }
        })),
    };

    if let Some(old) = app.get_webview_window("auth") {
        let _ = old.close();
        thread::sleep(Duration::from_millis(80));
    }
    let my_seq = {
        let mut s = state.auth_seq.lock().unwrap();
        *s += 1;
        *s
    };

    let en_title = is_en();
    let title = match provider.as_str() {
        "yandex" => if en_title { "Sign in to Yandex Music — Unison" } else { "Вход в Яндекс Музыку — Unison" },
        "vk" => if en_title { "Sign in to VK Music — Unison" } else { "Вход в VK Музыку — Unison" },
        "spotify" => if en_title { "Sign in to Spotify — Unison" } else { "Вход в Spotify — Unison" },
        "soundcloud" => if en_title { "Sign in to SoundCloud — Unison" } else { "Вход в SoundCloud — Unison" },
        "youtube" => if en_title { "Sign in to YouTube Music — Unison" } else { "Вход в YouTube Music — Unison" },
        _ => if en_title { "Sign in — Unison" } else { "Вход в аккаунт — Unison" },
    };

    let build_res = WebviewWindowBuilder::new(&app, "auth", WebviewUrl::External(parsed))
        .title(title)
        .inner_size(520.0, 680.0)
        .center()
        .focused(true)
        .build();
    let auth_win = match build_res {
        Ok(w) => w,
        Err(e) => {
            let msg = if is_en() {
                format!("Failed to open sign-in window: {e}")
            } else {
                format!("Не удалось открыть окно входа: {e}")
            };
            return Ok(serde_json::json!({
                "ok": false,
                "error": msg,
            }));
        }
    };
    let _ = auth_win.show();
    let _ = auth_win.set_focus();
    #[cfg(windows)]
    if let Some(hwnd) = hwnd_of(&auth_win) {
        win32::force_foreground(hwnd);
    }

    let app_clone = app.clone();
    let state_clone = state.inner().clone();
    let pid = provider.clone();
    thread::spawn(move || {
        let port = state_clone.port;
        let deadline = Instant::now() + Duration::from_secs(300);
        thread::sleep(Duration::from_millis(800));
        while Instant::now() < deadline {
            if *state_clone.auth_seq.lock().unwrap() != my_seq {
                return;
            }
            let Some(aw) = app_clone.get_webview_window("auth") else {
                emit_auth_event(&app_clone, &pid, "cancelled", None);
                return;
            };
            if let Ok(cur) = aw.url() {
                let s = cur.to_string();
                if (pid == "yandex" || pid == "vk") && s.contains("access_token=") {
                    let _ = aw.close();
                    let body = serde_json::json!({ "token": s }).to_string();
                    match local_http_json(port, "POST", &format!("/api/accounts/{pid}"), Some(&body)) {
                        Some(r) => match serde_json::from_str::<serde_json::Value>(&r) {
                            Ok(prof) => {
                                if prof.get("connected").and_then(|v| v.as_bool()) == Some(true)
                                    || prof.get("provider").is_some()
                                {
                                    emit_auth_event_profile(&app_clone, &pid, "connected", Some(prof), None);
                                } else {
                                    let fallback = if is_en() { "Failed to save token." } else { "Не удалось сохранить токен." };
                                    let msg = prof.get("detail").and_then(|v| v.as_str()).unwrap_or(fallback);
                                    emit_auth_event(&app_clone, &pid, "error", Some(msg));
                                }
                            }
                            Err(_) => emit_auth_event(&app_clone, &pid, "error", Some(if is_en() { "Invalid engine response." } else { "Неверный ответ движка." })),
                        },
                        None => emit_auth_event(&app_clone, &pid, "error", Some(if is_en() { "Cannot reach Unison engine." } else { "Нет связи с движком Unison." })),
                    }
                    return;
                }

                if pid == "spotify" {
                    if let Some(raw) = local_http_json(port, "GET", "/api/providers", None) {
                        if let Ok(list) = serde_json::from_str::<serde_json::Value>(&raw) {
                            if let Some(arr) = list.as_array() {
                                if let Some(sp) = arr.iter().find(|x| x.get("id").and_then(|v| v.as_str()) == Some("spotify")) {
                                    let acc = sp.get("account");
                                    if acc.and_then(|a| a.get("connected")).and_then(|v| v.as_bool()) == Some(true) {
                                        let _ = aw.close();
                                        emit_auth_event_profile(&app_clone, &pid, "connected", acc.cloned(), None);
                                        return;
                                    }
                                }
                            }
                        }
                    }
                }

                if pid == "soundcloud" && s.contains("soundcloud.com") && !s.contains("/signin") {
                    if let Ok(sc_url) = "https://soundcloud.com".parse::<tauri::Url>() {
                        if let Ok(cookies) = aw.cookies_for_url(sc_url) {
                            if let Some(tok) = cookies
                                .iter()
                                .find(|c| c.name() == "oauth_token" && c.value().len() >= 12)
                                .map(|c| c.value().trim().to_string())
                            {
                                let _ = aw.close();
                                let profile_url = fetch_soundcloud_profile_url(&tok);
                                let body = serde_json::json!({
                                    "profile_url": profile_url,
                                    "oauth_token": tok,
                                })
                                .to_string();
                                let prof = local_http_json(port, "POST", "/api/accounts/soundcloud", Some(&body))
                                    .and_then(|r| serde_json::from_str::<serde_json::Value>(&r).ok());
                                if let Some(p) = prof {
                                    if p.get("connected").and_then(|v| v.as_bool()) == Some(true)
                                        || p.get("provider").is_some()
                                    {
                                        emit_auth_event_profile(&app_clone, &pid, "connected", Some(p), None);
                                    } else {
                                        let fallback = if is_en() { "Failed to connect SoundCloud." } else { "Не удалось подключить SoundCloud." };
                                        let msg = p.get("detail").and_then(|v| v.as_str()).unwrap_or(fallback);
                                        emit_auth_event(&app_clone, &pid, "error", Some(msg));
                                    }
                                } else {
                                    emit_auth_event(&app_clone, &pid, "error", Some(if is_en() { "Failed to connect SoundCloud." } else { "Не удалось подключить SoundCloud." }));
                                }
                                return;
                            }
                        }
                    }
                }

                if pid == "youtube" && s.contains("youtube.com") {
                    let (_, names) = netscape_from_webview(
                        &aw,
                        &["https://www.youtube.com", "https://music.youtube.com", "https://accounts.google.com"],
                    );
                    let logged_in = names.contains("LOGIN_INFO")
                        || (names.contains("SAPISID")
                            && (names.contains("SID") || names.contains("__Secure-3PSID")));
                    if logged_in {
                        thread::sleep(Duration::from_millis(750));
                        let (ck_txt, _) = netscape_from_webview(
                            &aw,
                            &["https://www.youtube.com", "https://music.youtube.com", "https://accounts.google.com"],
                        );
                        if ck_txt.len() > 100 {
                            let _ = aw.close();
                            let body = serde_json::json!({
                                "playlist_urls": [],
                                "cookies_txt": ck_txt,
                                "display_name": "YouTube Music",
                            })
                            .to_string();
                            let prof = local_http_json(port, "POST", "/api/accounts/youtube", Some(&body))
                                .and_then(|r| serde_json::from_str::<serde_json::Value>(&r).ok());
                            if let Some(p) = prof {
                                if p.get("connected").and_then(|v| v.as_bool()) == Some(true)
                                    || p.get("provider").is_some()
                                {
                                    emit_auth_event_profile(&app_clone, &pid, "connected", Some(p), None);
                                } else {
                                    let fallback = if is_en() { "Failed to connect YouTube Music." } else { "Не удалось подключить YouTube Music." };
                                    let msg = p.get("detail").and_then(|v| v.as_str()).unwrap_or(fallback);
                                    emit_auth_event(&app_clone, &pid, "error", Some(msg));
                                }
                            } else {
                                emit_auth_event(&app_clone, &pid, "error", Some(if is_en() { "Failed to connect YouTube Music." } else { "Не удалось подключить YouTube Music." }));
                            }
                            return;
                        }
                    }
                }
            }
            let sleep_ms = if pid == "yandex" || pid == "vk" { 420 } else { 850 };
            thread::sleep(Duration::from_millis(sleep_ms));
        }
        emit_auth_event(&app_clone, &pid, "cancelled", None);
    });

    Ok(serde_json::json!({ "ok": true }))
}

fn main() {
    #[cfg(windows)]
    let _single_instance_guard = match win32::acquire_single_instance() {
        Some(h) => h,
        None => return,
    };

    let boot_instant = Instant::now();
    let project_root = resolve_project_root();
    let state_dir = resolve_state_dir(&project_root);
    let saved = load_window_state(&state_dir);
    let initial_theme = if saved.theme.as_deref() == Some("dark") {
        "dark".to_string()
    } else {
        "light".to_string()
    };
    let initial_icon = if saved.icon_variant.as_deref() == Some("light") {
        "light".to_string()
    } else {
        "dark".to_string()
    };
    let initial_lang = if saved.language.as_deref() == Some("en") {
        "en".to_string()
    } else {
        "ru".to_string()
    };
    APP_LANG_EN.store(initial_lang == "en", Ordering::Relaxed);

    let env_port = std::env::var("UNISON_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok());
    let mut port = env_port.unwrap_or(DEFAULT_PORT);
    // Always spawn a fresh synchronized Python engine on an available port so we never
    // attach to a stale orphaned engine with mismatched proxy port/token or old code.
    if port_in_use(port) {
        port = pick_free_port();
    }

    let proxy_handle = audio_proxy::start(state_dir.clone(), port);

    let engine_child = spawn_python_engine(&project_root, &state_dir, port, proxy_handle.as_ref());
    let discord_handle = discord_rpc::DiscordRpcHandle::spawn(state_dir.join("discord_rpc.log"));

    let state = Arc::new(AppState {
        engine: Mutex::new(engine_child),
        port,
        state_dir: state_dir.clone(),
        theme: Mutex::new(initial_theme.clone()),
        icon_variant: Mutex::new(initial_icon.clone()),
        language: Mutex::new(initial_lang.clone()),
        tray_items: Mutex::new(None),
        mini: AtomicBool::new(false),
        maximized: AtomicBool::new(saved.maximized),
        saved_size: Mutex::new((
            saved.width.unwrap_or(1280).clamp(720, 3840),
            saved.height.unwrap_or(820).clamp(500, 2160),
        )),
        was_maximized: AtomicBool::new(saved.maximized),
        app_ready: AtomicBool::new(false),
        navigated_to_engine: AtomicBool::new(false),
        revealed: AtomicBool::new(false),
        close_to_tray: AtomicBool::new(true),
        remember_bounds: AtomicBool::new(true),
        start_maximized: AtomicBool::new(saved.maximized),
        exiting: AtomicBool::new(false),
        smtc: Mutex::new(None),
        discord: discord_handle,
        auth_seq: Mutex::new(0),
        boot_instant,
    });

    let setup_state = state.clone();
    let app = tauri::Builder::default()
        .manage(state.clone())
        .invoke_handler(tauri::generate_handler![
            get_app_version,
            download_and_install_update,
            ping_bench,
            app_ready,
            set_native_theme,
            set_app_icon,
            set_language,
            minimize_window,
            toggle_maximize,
            is_maximized,
            close_window,
            show_main_window,
            quit_app,
            set_window_prefs,
            set_global_hotkeys,
            update_media_metadata,
            start_drag,
            start_resize,
            toggle_mini,
            is_mini,
            open_external,
            open_auth_window,
            close_auth_window,
            audio_load,
            audio_play,
            audio_pause,
            audio_stop,
            audio_seek,
            audio_set_volume,
            audio_set_eq,
            audio_set_normalize,
            audio_set_fade,
            audio_set_analyser_active,
            audio_get_state,
            audio_get_spectrum,
        ])
        .setup(move |app| {
            let _ = GLOBAL_APP_HANDLE.set(app.handle().clone());

            // Initialize Windows SMTC media transport controls
            if let Ok(mut g) = setup_state.smtc.lock() {
                *g = Some(smtc::SmtcHandle::spawn(app.handle().clone()));
            }

            // Initialize System Tray icon + context menu
            let en_init = is_en();
            if let (Ok(mi_play), Ok(mi_next), Ok(mi_prev), Ok(sep1), Ok(mi_show), Ok(sep2), Ok(mi_quit)) = (
                MenuItem::with_id(app, "play_pause", if en_init { "Play / Pause" } else { "Пауза / Воспроизведение" }, true, None::<&str>),
                MenuItem::with_id(app, "next", if en_init { "Next track" } else { "Следующий трек" }, true, None::<&str>),
                MenuItem::with_id(app, "prev", if en_init { "Previous track" } else { "Предыдущий трек" }, true, None::<&str>),
                PredefinedMenuItem::separator(app),
                MenuItem::with_id(app, "show", if en_init { "Show Unison" } else { "Показать Unison" }, true, None::<&str>),
                PredefinedMenuItem::separator(app),
                MenuItem::with_id(app, "quit", if en_init { "Quit" } else { "Выход" }, true, None::<&str>),
            ) {
                if let Ok(mut g) = setup_state.tray_items.lock() {
                    *g = Some(TrayMenuItems {
                        play_pause: mi_play.clone(),
                        next: mi_next.clone(),
                        prev: mi_prev.clone(),
                        show: mi_show.clone(),
                        quit: mi_quit.clone(),
                    });
                }
                if let Ok(menu) = Menu::with_items(app, &[&mi_play, &mi_next, &mi_prev, &sep1, &mi_show, &sep2, &mi_quit]) {
                    let mut builder = TrayIconBuilder::with_id("main-tray")
                        .tooltip("Unison")
                        .menu(&menu)
                        .show_menu_on_left_click(false)
                        .on_menu_event(|app_h, ev| match ev.id().as_ref() {
                            "play_pause" => {
                                if WEBVIEW_SUSPENDED.load(Ordering::SeqCst) {
                                    let _ = audio_player::toggle_play_pause_headless();
                                } else {
                                    let _ = app_h.emit("unison-media-action", "play_pause");
                                }
                            }
                            "next" => {
                                resume_webview_for_event(app_h);
                                let _ = app_h.emit("unison-media-action", "next");
                            }
                            "prev" => {
                                resume_webview_for_event(app_h);
                                let _ = app_h.emit("unison-media-action", "prev");
                            }
                            "show" => restore_from_tray(app_h),
                            "quit" => {
                                if let Some(st) = app_h.try_state::<Arc<AppState>>() {
                                    st.exiting.store(true, Ordering::SeqCst);
                                    persist_current_window_state(app_h, &st);
                                }
                                app_h.exit(0);
                            }
                            _ => {}
                        })
                        .on_tray_icon_event(|tray, ev| {
                            if let TrayIconEvent::Click {
                                button: MouseButton::Left,
                                button_state: MouseButtonState::Up,
                                ..
                            } = ev
                            {
                                restore_from_tray(tray.app_handle());
                            }
                        });
                    let init_img = app_icon_for_variant(&setup_state.icon_variant.lock().map(|v| v.clone()).unwrap_or_else(|_| "dark".to_string()));
                    builder = builder.icon(init_img.clone());
                    let _ = builder.build(app);
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.set_icon(init_img);
                    }
                }
            }

            if let Some(win) = app.get_webview_window("main") {
                let is_dark = setup_state.theme.lock().map(|t| *t == "dark").unwrap_or(false);
                let bg = if is_dark {
                    tauri::window::Color(10, 10, 12, 255)
                } else {
                    tauri::window::Color(247, 246, 243, 255)
                };
                let _ = win.set_background_color(Some(bg));
                let w = saved.width.unwrap_or(1280).clamp(720, 3840) as u32;
                let h = saved.height.unwrap_or(820).clamp(500, 2160) as u32;
                if !saved.maximized {
                    let _ = win.set_size(tauri::PhysicalSize::new(w, h));
                    if let (Some(x), Some(y)) = (saved.x, saved.y) {
                        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
                    } else {
                        let _ = win.center();
                    }
                } else {
                    let _ = win.set_size(tauri::PhysicalSize::new(RESTORE_DEFAULT_W as u32, RESTORE_DEFAULT_H as u32));
                    let _ = win.center();
                }

                #[cfg(windows)]
                if let Some(hwnd) = hwnd_of(&win) {
                    win32::enable_native_frame(hwnd);
                    win32::apply_dwm_dark_mode(hwnd, is_dark);
                    win32::set_cloaked(hwnd, true);
                }
                // Do NOT show() while engine is still booting — avoids ghost taskbar icon!
            }

            // Wait for headless Python engine on background thread, then navigate main webview
            let handle = app.handle().clone();
            let nav_state = setup_state.clone();
            let port = setup_state.port;
            thread::spawn(move || {
                let ok = wait_for_health(port, Duration::from_secs(20));
                if ok {
                    nav_state.navigated_to_engine.store(true, Ordering::SeqCst);
                    if let Some(win) = handle.get_webview_window("main") {
                        let target = format!("http://{HOST}:{port}/");
                        if let Ok(url) = target.parse::<tauri::Url>() {
                            let _ = win.navigate(url);
                        }
                    }
                    // Give the engine page up to 2.2s to send app_ready(), then reveal regardless
                    let deadline = Instant::now() + Duration::from_millis(2200);
                    while Instant::now() < deadline {
                        if nav_state.revealed.load(Ordering::SeqCst) {
                            return;
                        }
                        thread::sleep(Duration::from_millis(40));
                    }
                }
                reveal_main_window(&handle);
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Unison Tauri shell");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(st) = app_handle.try_state::<Arc<AppState>>() {
                #[cfg(windows)]
                if let Some(win) = app_handle.get_webview_window("main") {
                    if let Some(hwnd) = hwnd_of(&win) {
                        hotkeys::clear(hwnd);
                    }
                }
                st.discord.send(discord_rpc::RpcCommand::Shutdown);
                if let Ok(mut guard) = st.engine.lock() {
                    if let Some(mut proc) = guard.take() {
                        #[cfg(windows)]
                        {
                            use std::os::windows::process::CommandExt;
                            let mut tk = Command::new("taskkill");
                            tk.args(["/PID", &proc.id().to_string(), "/T", "/F"]);
                            tk.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
                            let _ = tk.status();
                        }
                        let _ = proc.kill();
                        let _ = proc.wait();
                    }
                }
            }
        }
    });
}
