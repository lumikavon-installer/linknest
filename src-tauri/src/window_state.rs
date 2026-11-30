use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{AppHandle, Manager, WebviewWindow};

#[derive(Clone, Copy, Deserialize, Serialize)]
struct SavedState {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

struct WindowState {
    saved: Mutex<SavedState>,
    maximize_on_show: AtomicBool,
}

fn path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    if std::env::var_os("LINKNEST_DATA_DIR").is_some() {
        Ok(crate::directory(app)?.join("window-state.json"))
    } else {
        Ok(app
            .path()
            .app_config_dir()
            .map_err(|error| error.to_string())?
            .join(".window-state.json"))
    }
}

fn geometry(window: &WebviewWindow) -> tauri::Result<SavedState> {
    let position = window.outer_position()?;
    let size = window.inner_size()?;
    Ok(SavedState {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized: false,
    })
}

pub fn setup(app: &AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("主窗口不可用")?;
    let saved = std::fs::read(path(app)?)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|value| serde_json::from_value::<SavedState>(value["main"].clone()).ok())
        .filter(|state| state.width > 0 && state.height > 0);
    if let Some(state) = saved {
        window
            .set_size(tauri::PhysicalSize::new(state.width, state.height))
            .map_err(|error| error.to_string())?;
        window
            .set_position(tauri::PhysicalPosition::new(state.x, state.y))
            .map_err(|error| error.to_string())?;
    }
    fit_to_screen(app, &window);
    let mut current = geometry(&window).map_err(|error| error.to_string())?;
    current.maximized = saved.is_some_and(|state| state.maximized);
    app.manage(WindowState {
        saved: Mutex::new(current),
        maximize_on_show: AtomicBool::new(current.maximized),
    });
    Ok(())
}

pub fn record(app: &AppHandle) {
    let (Some(window), Some(state)) = (
        app.get_webview_window("main"),
        app.try_state::<WindowState>(),
    ) else {
        return;
    };
    let (minimized, maximized) = display_state(&window);
    if minimized || state.maximize_on_show.load(Ordering::Relaxed) {
        return;
    }
    let current = (!maximized).then(|| geometry(&window).ok()).flatten();
    let Ok(mut saved) = state.saved.lock() else {
        return;
    };
    if maximized {
        saved.maximized = true;
    } else if let Some(current) = current {
        if current.width > 0 && current.height > 0 {
            *saved = current;
        }
    }
}

#[cfg(windows)]
fn display_state(window: &WebviewWindow) -> (bool, bool) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn IsIconic(window: isize) -> i32;
        fn IsZoomed(window: isize) -> i32;
    }
    let Ok(handle) = window.hwnd() else {
        return (true, false);
    };
    // During move/resize callbacks, Tauri's cached flags can lag the Win32 state.
    unsafe {
        (
            IsIconic(handle.0 as isize) != 0,
            IsZoomed(handle.0 as isize) != 0,
        )
    }
}

#[cfg(not(windows))]
fn display_state(window: &WebviewWindow) -> (bool, bool) {
    (
        window.is_minimized().unwrap_or(true),
        window.is_maximized().unwrap_or(false),
    )
}

pub fn save(app: &AppHandle) {
    record(app);
    let result = || -> Result<(), Box<dyn std::error::Error>> {
        let state = app.state::<WindowState>();
        let saved = *state.saved.lock().map_err(|_| "窗口状态锁异常")?;
        let path = path(app)?;
        let directory = path.parent().ok_or("窗口状态目录不可用")?;
        std::fs::create_dir_all(directory)?;
        let mut file = tempfile::NamedTempFile::new_in(directory)?;
        serde_json::to_writer_pretty(&mut file, &serde_json::json!({"main": saved}))?;
        file.as_file().sync_all()?;
        file.persist(path)?;
        Ok(())
    };
    if let Err(error) = result() {
        eprintln!("无法保存窗口状态：{error}");
    }
}

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if display_state(&window).0 {
            let _ = window.unminimize();
        }
        fit_to_screen(app, &window);
        let maximize = app
            .try_state::<WindowState>()
            .is_some_and(|state| state.maximize_on_show.swap(false, Ordering::Relaxed));
        let _ = window.show();
        // Windows commits the restored normal placement on the first show.
        if maximize {
            let _ = window.maximize();
        }
        let _ = window.set_focus();
    }
}

pub fn hide(app: &AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("主窗口不可用")?;
    save(app);
    window.hide().map_err(|error| error.to_string())
}

pub fn toggle(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) && !display_state(&window).0 {
            if let Err(error) = hide(app) {
                eprintln!("无法隐藏窗口：{error}");
            }
        } else {
            show(app);
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Rect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl Rect {
    fn overlap(self, other: Self) -> u64 {
        let width = ((self.x as i64 + self.width as i64).min(other.x as i64 + other.width as i64)
            - (self.x as i64).max(other.x as i64))
        .max(0);
        let height = ((self.y as i64 + self.height as i64)
            .min(other.y as i64 + other.height as i64)
            - (self.y as i64).max(other.y as i64))
        .max(0);
        width as u64 * height as u64
    }

    fn fit(self, work: Self, minimum: (u32, u32)) -> Self {
        let width = self.width.clamp(minimum.0.min(work.width), work.width);
        let height = self.height.clamp(minimum.1.min(work.height), work.height);
        Self {
            x: (self.x as i64).clamp(
                work.x as i64,
                work.x as i64 + work.width as i64 - width as i64,
            ) as i32,
            y: (self.y as i64).clamp(
                work.y as i64,
                work.y as i64 + work.height as i64 - height as i64,
            ) as i32,
            width,
            height,
        }
    }
}

fn work_area(monitor: &tauri::Monitor) -> Rect {
    let area = monitor.work_area();
    Rect {
        x: area.position.x,
        y: area.position.y,
        width: area.size.width,
        height: area.size.height,
    }
}

/// Keep valid geometry; constrain bounds only when they no longer fit the monitor.
pub fn fit_to_screen(app: &AppHandle, window: &WebviewWindow) {
    let (minimized, maximized) = display_state(window);
    if maximized || minimized {
        return;
    }
    let (Ok(position), Ok(outer), Ok(inner)) = (
        window.outer_position(),
        window.outer_size(),
        window.inner_size(),
    ) else {
        return;
    };
    let current = Rect {
        x: position.x,
        y: position.y,
        width: outer.width,
        height: outer.height,
    };
    let monitors = window.available_monitors().unwrap_or_default();
    let monitor = monitors
        .into_iter()
        .max_by_key(|monitor| current.overlap(work_area(monitor)))
        .filter(|monitor| current.overlap(work_area(monitor)) > 0)
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let work = work_area(&monitor);
    if work.width == 0 || work.height == 0 {
        return;
    }
    let frame = (
        outer.width.saturating_sub(inner.width),
        outer.height.saturating_sub(inner.height),
    );
    let minimum = (
        (720.0 * monitor.scale_factor()).round() as u32,
        (560.0 * monitor.scale_factor()).round() as u32,
    );
    let _ = window.set_min_size(Some(tauri::PhysicalSize::new(
        minimum.0.min(work.width.saturating_sub(frame.0)),
        minimum.1.min(work.height.saturating_sub(frame.1)),
    )));
    let fitted = current.fit(
        work,
        (
            minimum.0.saturating_add(frame.0),
            minimum.1.saturating_add(frame.1),
        ),
    );
    if (fitted.width, fitted.height) != (current.width, current.height) {
        let _ = window.set_size(tauri::PhysicalSize::new(
            fitted.width.saturating_sub(frame.0).max(1),
            fitted.height.saturating_sub(frame.1).max(1),
        ));
    }
    if (fitted.x, fitted.y) != (current.x, current.y) {
        let _ = window.set_position(tauri::PhysicalPosition::new(fitted.x, fitted.y));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_previous_size_and_position_when_on_screen() {
        let work = Rect {
            x: 0,
            y: 0,
            width: 2560,
            height: 1500,
        };
        let previous = Rect {
            x: 271,
            y: 193,
            width: 1340,
            height: 940,
        };
        assert_eq!(previous.fit(work, (1080, 840)), previous);
    }

    #[test]
    fn preserves_a_window_on_a_monitor_left_of_the_primary() {
        let work = Rect {
            x: -1920,
            y: -200,
            width: 1920,
            height: 1040,
        };
        let previous = Rect {
            x: -1700,
            y: -100,
            width: 1200,
            height: 800,
        };
        assert_eq!(previous.overlap(work), 1200 * 800);
        assert_eq!(previous.fit(work, (720, 560)), previous);
    }

    #[test]
    fn restores_offscreen_and_oversized_bounds_to_the_available_work_area() {
        let work = Rect {
            x: 0,
            y: 30,
            width: 1024,
            height: 700,
        };
        let previous = Rect {
            x: 3800,
            y: -1400,
            width: 1920,
            height: 1260,
        };
        assert_eq!(previous.overlap(work), 0);
        assert_eq!(previous.fit(work, (1080, 840)), work);
    }
}
