#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::{LogicalSize, Manager, RunEvent};

struct EngineProcess(Mutex<Option<Child>>);

fn spawn_python_engine() -> Option<Child> {
    let exe = std::env::current_dir().ok()?;
    let py = exe.join("engine").join(".venv").join("Scripts").join("python.exe");
    let script = exe.join("engine").join("run_desktop.py");
    if !py.exists() || !script.exists() {
        return None;
    }
    let mut cmd = Command::new(py);
    cmd.arg(script).arg("--headless");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd.spawn().ok()
}

#[tauri::command]
fn set_mini_mode(window: tauri::WebviewWindow, enable: bool) -> Result<(), String> {
    if enable {
        window
            .set_size(LogicalSize::new(400.0, 178.0))
            .map_err(|e| e.to_string())?;
        window.set_always_on_top(true).map_err(|e| e.to_string())?;
    } else {
        window.set_always_on_top(false).map_err(|e| e.to_string())?;
        window
            .set_size(LogicalSize::new(1280.0, 820.0))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn main() {
    let child = spawn_python_engine();
    let app = tauri::Builder::default()
        .manage(EngineProcess(Mutex::new(child)))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![set_mini_mode])
        .build(tauri::generate_context!())
        .expect("error while building Unison Tauri shell");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<EngineProcess>() {
                if let Ok(mut guard) = state.0.lock() {
                    if let Some(mut proc) = guard.take() {
                        let _ = proc.kill();
                    }
                }
            }
        }
    });
}
