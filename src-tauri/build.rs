fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "get_app_version",
                "download_and_install_update",
                "ping_bench",
                "app_ready",
                "set_native_theme",
                "minimize_window",
                "toggle_maximize",
                "is_maximized",
                "close_window",
                "start_drag",
                "start_resize",
                "toggle_mini",
                "is_mini",
                "open_external",
                "open_auth_window",
                "close_auth_window",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
