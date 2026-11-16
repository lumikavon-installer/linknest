mod config_sync;
mod ipc;
mod model;
mod storage;

use serde_json::Value;
use std::{path::PathBuf, sync::Mutex};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const DEFAULT_TOGGLE_SHORTCUT: &str = "Alt+Shift+B";

#[derive(Default)]
struct StorageState {
    // The single-instance plugin prevents competing processes; this mutex
    // serializes all loads/saves within the one application process.
    inner: Mutex<Option<String>>,
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("LINKNEST_DATA_DIR") {
        let path = PathBuf::from(path);
        return if path.is_absolute() {
            Ok(path)
        } else {
            Err("LINKNEST_DATA_DIR 必须是绝对路径".into())
        };
    }
    app.path()
        .app_data_dir()
        .map_err(|error| format!("无法获取本机数据目录：{error}"))
}

#[tauri::command]
fn load_data(app: AppHandle, state: State<'_, StorageState>) -> Result<Value, String> {
    let mut warning = state
        .inner
        .lock()
        .map_err(|_| "数据锁异常，请重启应用".to_string())?;
    let result = storage::load(&directory(&app)?)?;
    if result.warning.is_some() {
        *warning = result.warning;
    }
    let data = result.data.unwrap_or(Value::Null);
    Ok(serde_json::json!({"revision": ai_config_sync::digest(&data)?, "data": data}))
}

#[tauri::command]
fn save_data(
    app: AppHandle,
    state: State<'_, StorageState>,
    data: Value,
    expected_revision: String,
) -> Result<String, String> {
    let mut warning = state
        .inner
        .lock()
        .map_err(|_| "数据锁异常，请重启应用".to_string())?;
    let directory = directory(&app)?;
    let (revision, recovered) = storage::save_revision(&directory, data, &expected_revision)?;
    if recovered.is_some() {
        *warning = recovered;
    }
    drop(warning);
    config_sync::local_changed(&app);
    Ok(revision)
}

#[tauri::command]
fn data_location(app: AppHandle) -> Result<String, String> {
    Ok(directory(&app)?
        .join(storage::DATA_FILENAME)
        .to_string_lossy()
        .into_owned())
}

#[tauri::command]
fn storage_warning(state: State<'_, StorageState>) -> Result<Option<String>, String> {
    let warning = state
        .inner
        .lock()
        .map_err(|_| "数据锁异常，请重启应用".to_string())?;
    Ok(warning.clone())
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|error| error.to_string())
    } else {
        manager.disable().map_err(|error| error.to_string())
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Toggle the WebView2 inspector. Only compiled in debug builds, matching
/// Tauri's own `open_devtools`/`close_devtools` availability.
///
/// On Windows wry's `close_devtools` is a no-op, so the opened DevTools window
/// is tracked and closed with `WM_CLOSE` instead; otherwise the shortcut could
/// only ever open the inspector.
#[cfg(all(windows, debug_assertions))]
#[tauri::command]
fn toggle_devtools(window: tauri::WebviewWindow) -> Result<bool, String> {
    use std::sync::Mutex;
    use std::time::Duration;

    static HANDLE: Mutex<Option<isize>> = Mutex::new(None);

    #[link(name = "user32")]
    unsafe extern "system" {
        fn EnumWindows(
            lp_enum_func: unsafe extern "system" fn(isize, isize) -> i32,
            l_param: isize,
        ) -> i32;
        fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, max_count: i32) -> i32;
        fn IsWindowVisible(hwnd: isize) -> i32;
        fn IsWindow(hwnd: isize) -> i32;
        fn PostMessageW(hwnd: isize, msg: u32, w_param: usize, l_param: isize) -> i32;
    }

    unsafe extern "system" fn collect(hwnd: isize, lparam: isize) -> i32 {
        if IsWindowVisible(hwnd) != 0 {
            let mut buffer = [0u16; 512];
            let length = GetWindowTextW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32);
            if length > 0 {
                let title = String::from_utf16_lossy(&buffer[..length as usize]);
                if title.starts_with("DevTools - ") || title.starts_with("开发者工具 - ") {
                    unsafe { (*(lparam as *mut Vec<isize>)).push(hwnd) };
                }
            }
        }
        1
    }

    fn devtools_windows() -> Vec<isize> {
        let mut found = Vec::new();
        unsafe {
            EnumWindows(collect, &mut found as *mut Vec<isize> as isize);
        }
        found
    }

    const WM_CLOSE: u32 = 0x0010;

    let mut tracked = HANDLE
        .lock()
        .map_err(|_| "开发者工具状态锁异常".to_string())?;
    if let Some(hwnd) = *tracked {
        if unsafe { IsWindow(hwnd) != 0 && IsWindowVisible(hwnd) != 0 } {
            unsafe { PostMessageW(hwnd, WM_CLOSE, 0, 0) };
            *tracked = None;
            return Ok(false);
        }
        *tracked = None;
    }
    let before = devtools_windows();
    window.open_devtools();
    std::thread::spawn(move || {
        for _ in 0..60 {
            std::thread::sleep(Duration::from_millis(50));
            if let Some(hwnd) = devtools_windows()
                .into_iter()
                .find(|candidate| !before.contains(candidate))
            {
                if let Ok(mut slot) = HANDLE.lock() {
                    *slot = Some(hwnd);
                }
                return;
            }
        }
    });
    Ok(true)
}

#[cfg(all(not(windows), debug_assertions))]
#[tauri::command]
fn toggle_devtools(window: tauri::WebviewWindow) -> Result<bool, String> {
    if window.is_devtools_open() {
        window.close_devtools();
        Ok(false)
    } else {
        window.open_devtools();
        Ok(true)
    }
}

/// Release builds have no inspector; keep the same command surface so the
/// frontend can call it unconditionally without losing its permission.
#[cfg(not(debug_assertions))]
#[tauri::command]
fn toggle_devtools(_window: tauri::WebviewWindow) -> Result<bool, String> {
    Err("开发者工具只在开发构建中可用".to_string())
}

fn startup_flags(app: &AppHandle) -> (bool, bool) {
    // (silent_start, auto_start); older files simply lack the keys. Read the
    // raw file so a corrupt primary is still handled (and reported) by the
    // frontend's normal load path instead of being recovered here.
    let Ok(directory) = directory(app) else {
        return (false, false);
    };
    let Ok(text) = std::fs::read_to_string(directory.join(storage::DATA_FILENAME)) else {
        return (false, false);
    };
    let Ok(data) = serde_json::from_str::<Value>(&text) else {
        return (false, false);
    };
    let settings = data.get("settings");
    let read = |key: &str| {
        settings
            .and_then(|value| value.get(key))
            .and_then(Value::as_bool)
            .unwrap_or(false)
    };
    (read("silentStart"), read("autoStart"))
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        clamp_to_work_area(app, &window);
        let _ = window.show();
        let _ = window.unminimize();
        // A hidden window can report no monitor, so re-clamp once visible.
        clamp_to_work_area(app, &window);
        let _ = window.set_focus();
    }
}

/// Hide the focused window, or bring a hidden/background/minimized one forward.
fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        let focused = window.is_focused().unwrap_or(false);
        if visible && !minimized && focused {
            let _ = window.hide();
        } else {
            show_main_window(app);
        }
    }
}

fn register_toggle_shortcut(app: &AppHandle, value: &str) -> Result<(), String> {
    let manager = app.global_shortcut();
    if manager.is_registered(value) {
        return Ok(());
    }
    manager
        .on_shortcut(value, move |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_main_window(app);
            }
        })
        .map_err(|error| format!("无法注册全局快捷键 {value}：{error}"))
}

/// The settings recorder pauses the hotkey while capturing, so pressing the
/// current chord cannot hide the window mid-recording.
#[tauri::command]
fn set_toggle_shortcut_paused(
    app: AppHandle,
    paused: bool,
    shortcut: String,
) -> Result<(), String> {
    if paused {
        app.global_shortcut()
            .unregister_all()
            .map_err(|error| format!("无法暂停全局快捷键：{error}"))
    } else {
        register_toggle_shortcut(&app, &shortcut)
    }
}

/// Called by the frontend when the binding changes. The previous chord is
/// restored if the new one cannot be claimed by the OS.
#[tauri::command]
fn set_toggle_shortcut(
    app: AppHandle,
    shortcut: String,
    previous: Option<String>,
) -> Result<(), String> {
    if previous.as_deref() == Some(shortcut.as_str()) {
        return Ok(());
    }
    let manager = app.global_shortcut();
    if let Err(error) = manager.unregister_all() {
        return Err(format!("无法释放旧快捷键：{error}"));
    }
    match register_toggle_shortcut(&app, &shortcut) {
        Ok(()) => Ok(()),
        Err(error) => {
            if let Some(previous) = previous {
                if let Err(fallback) = register_toggle_shortcut(&app, &previous) {
                    eprintln!("{fallback}");
                }
            }
            Err(error)
        }
    }
}

/// Read the persisted binding without validating the whole document; corrupt
/// data is still reported by the normal load path.
fn saved_toggle_shortcut(app: &AppHandle) -> String {
    let read = || -> Option<String> {
        let directory = directory(app).ok()?;
        let text = std::fs::read_to_string(directory.join(storage::DATA_FILENAME)).ok()?;
        let data = serde_json::from_str::<Value>(&text).ok()?;
        let settings = data.get("settings")?;
        // `devtoolsShortcut` is the pre-1.1 field that used the same chord.
        settings
            .get("toggleShortcut")
            .or_else(|| settings.get("devtoolsShortcut"))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    read().unwrap_or_else(|| DEFAULT_TOGGLE_SHORTCUT.to_string())
}

fn setup_tray(app: &mut tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "tray-show", "显示主窗口", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "tray-hide", "隐藏主窗口", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", "退出拾页", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &hide, &separator, &quit])?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("拾页 LinkNest")
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-show" => show_main_window(app),
            "tray-hide" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "tray-quit" => {
                // Let the webview flush pending saves before exiting.
                let _ = app.emit("linknest://quit", ());
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

fn clamp_to_work_area(app: &AppHandle, window: &tauri::WebviewWindow) {
    // A fixed logical size (1280x840) can exceed the physical screen on a
    // 150%/200% display. Compute everything in physical pixels against the
    // monitor work area, then place the window fully inside it. Calling
    // center() alone can leave the window partly off-screen because the
    // configured size is interpreted in logical units.
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let scale = monitor.scale_factor();
    let work = monitor.work_area();
    let work_width = work.size.width as f64;
    let work_height = work.size.height as f64;
    let margin = 12.0 * scale;
    let min_width = 720.0 * scale;
    let min_height = 560.0 * scale;
    let width = (1280.0 * scale)
        .min(work_width - margin * 2.0)
        .max(min_width);
    let height = (840.0 * scale)
        .min(work_height - margin * 2.0)
        .max(min_height);
    let x = work.position.x + ((work_width - width) / 2.0).round() as i32;
    let y = work.position.y + ((work_height - height) / 2.0).round() as i32;
    let _ = window.set_size(tauri::PhysicalSize::new(
        width.round() as u32,
        height.round() as u32,
    ));
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(StorageState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            if let Some(window) = app.get_webview_window("main") {
                clamp_to_work_area(&handle, &window);
            }
            let tray_ready = match setup_tray(app) {
                Ok(()) => true,
                Err(error) => {
                    eprintln!("无法创建系统托盘：{error}");
                    false
                }
            };
            let (silent_start, auto_start) = startup_flags(&handle);
            let autolaunch = handle.autolaunch();
            let result = if auto_start {
                autolaunch.enable()
            } else {
                autolaunch.disable()
            };
            if let Err(error) = result {
                eprintln!("无法同步开机自启动状态：{error}");
            }
            let shortcut = saved_toggle_shortcut(&handle);
            if let Err(error) = register_toggle_shortcut(&handle, &shortcut) {
                eprintln!("{error}");
                if shortcut != DEFAULT_TOGGLE_SHORTCUT {
                    if let Err(fallback) =
                        register_toggle_shortcut(&handle, DEFAULT_TOGGLE_SHORTCUT)
                    {
                        eprintln!("{fallback}");
                    }
                }
            }
            if !silent_start || !tray_ready {
                show_main_window(&handle);
            }
            config_sync::start(&handle);
            match ipc::start(&handle) {
                Ok(server) => {
                    eprintln!("LinkNest CLI socket: {}", server.path().display());
                    app.manage(server);
                }
                Err(error) => eprintln!("无法启动 LinkNest CLI socket：{error}"),
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            config_sync::config_sync,
            load_data,
            save_data,
            data_location,
            storage_warning,
            set_autostart,
            set_toggle_shortcut,
            set_toggle_shortcut_paused,
            quit_app,
            toggle_devtools
        ])
        .build(tauri::generate_context!())
        .expect("无法启动拾页 LinkNest")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                ipc::stop(app);
                config_sync::stop(app);
            }
        });
}
