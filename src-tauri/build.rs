fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "load_data",
            "config_sync",
            "save_data",
            "data_location",
            "storage_warning",
            "set_autostart",
            "set_toggle_shortcut",
            "set_toggle_shortcut_paused",
            "quit_app",
            "hide_main_window",
            "toggle_devtools",
        ]),
    ))
    .expect("Unable to prepare Tauri build");
}
