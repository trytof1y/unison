//! Dynamic Win32 global hotkey registration (`RegisterHotKey` / `WM_HOTKEY`).

#[cfg(windows)]
mod imp {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
    };

    const BASE_ID: i32 = 0x5100;

    static REGISTRY: OnceLock<Mutex<HashMap<i32, String>>> = OnceLock::new();

    fn registry() -> &'static Mutex<HashMap<i32, String>> {
        REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn parse_vk(key: &str) -> Option<u32> {
        let k = key.trim();
        if k.len() == 1 {
            let ch = k.chars().next()?.to_ascii_uppercase();
            if ch.is_ascii_alphanumeric() {
                return Some(ch as u32);
            }
        }
        match k.to_ascii_lowercase().as_str() {
            "space" => Some(0x20),
            "enter" | "return" => Some(0x0D),
            "escape" | "esc" => Some(0x1B),
            "tab" => Some(0x09),
            "arrowleft" | "left" => Some(0x25),
            "arrowup" | "up" => Some(0x26),
            "arrowright" | "right" => Some(0x27),
            "arrowdown" | "down" => Some(0x28),
            "mediaplaypause" => Some(0xB3),
            "medianexttrack" => Some(0xB0),
            "mediaprevioustrack" => Some(0xB1),
            "mediastop" => Some(0xB2),
            "f1" => Some(0x70),
            "f2" => Some(0x71),
            "f3" => Some(0x72),
            "f4" => Some(0x73),
            "f5" => Some(0x74),
            "f6" => Some(0x75),
            "f7" => Some(0x76),
            "f8" => Some(0x77),
            "f9" => Some(0x78),
            "f10" => Some(0x79),
            "f11" => Some(0x7A),
            "f12" => Some(0x7B),
            _ => None,
        }
    }

    fn parse_combo(combo: &str) -> Option<(u32, u32)> {
        let raw = combo.trim();
        if raw.is_empty() {
            return None;
        }
        let mut mods = MOD_NOREPEAT;
        let mut vk: Option<u32> = None;
        for part in raw.split('+') {
            let p = part.trim();
            match p.to_ascii_lowercase().as_str() {
                "ctrl" | "control" => mods |= MOD_CONTROL,
                "alt" => mods |= MOD_ALT,
                "shift" => mods |= MOD_SHIFT,
                other => vk = parse_vk(other),
            }
        }
        vk.map(|code| (mods, code))
    }

    pub fn clear(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        let Ok(mut reg) = registry().lock() else {
            return;
        };
        for id in reg.keys() {
            unsafe {
                let _ = UnregisterHotKey(hwnd, *id);
            }
        }
        reg.clear();
    }

    pub fn apply(hwnd_raw: isize, enabled: bool, bindings: &HashMap<String, String>) -> Vec<String> {
        clear(hwnd_raw);
        if !enabled {
            return Vec::new();
        }
        let hwnd = hwnd_raw as HWND;
        let mut failed = Vec::new();
        let Ok(mut reg) = registry().lock() else {
            return failed;
        };
        let mut next_id = BASE_ID;
        for (action, combo) in bindings {
            let trimmed = combo.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Some((mods, vk)) = parse_combo(trimmed) else {
                failed.push(format!("{action}:{trimmed}"));
                continue;
            };
            let ok = unsafe { RegisterHotKey(hwnd, next_id, mods, vk) != 0 };
            if ok {
                reg.insert(next_id, action.clone());
                next_id += 1;
            } else {
                failed.push(format!("{action}:{trimmed}"));
            }
        }
        failed
    }

    pub fn lookup(id: i32) -> Option<String> {
        registry().lock().ok().and_then(|g| g.get(&id).cloned())
    }
}

#[cfg(windows)]
pub use imp::{apply, clear, lookup};
