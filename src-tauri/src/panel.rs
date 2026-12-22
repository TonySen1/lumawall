use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindowBuilder};

const GRACE: Duration = Duration::from_secs(30);

#[derive(Clone, Copy)]
struct Bounds {
    pos: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    maximized: bool,
}

#[derive(Default)]
pub struct Panel {
    generation: AtomicU64,
    bounds: Mutex<Option<Bounds>>,
    deadline: Mutex<Option<Instant>>,
    navigation: Mutex<serde_json::Value>,
}

#[tauri::command]
pub fn save_panel_navigation(
    window: tauri::WebviewWindow,
    panel: tauri::State<'_, Panel>,
    navigation: serde_json::Value,
) {
    if window.label() == "main" {
        *panel.navigation.lock().unwrap() = navigation;
    }
}

// Serialize native window work with CloseRequested and the expiry callback.
pub fn request_open(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Err(e) = open(&handle) {
            if let Some(state) = handle.try_state::<crate::AppState>() {
                state.0.set_error(e.to_string());
            }
        }
    });
}

pub fn open(app: &AppHandle) -> tauri::Result<()> {
    let panel = app.state::<Panel>();
    panel.generation.fetch_add(1, Ordering::SeqCst);
    *panel.deadline.lock().unwrap() = None;
    let window = if let Some(window) = app.get_webview_window("main") {
        window
    } else {
        let config = &app.config().app.windows[0];
        let bounds = *panel.bounds.lock().unwrap();
        let navigation = panel.navigation.lock().unwrap().to_string();
        let window = WebviewWindowBuilder::from_config(app, config)?
            .initialization_script(format!("window.__LW_NAV__ = {navigation};"))
            .build()?;
        if let Ok(hwnd) = window.hwnd() {
            crate::win32::style_as_app_window(hwnd.0 as isize);
        }
        if let Some(b) = bounds {
            if b.maximized {
                let _ = window.maximize();
            } else if app
                .monitor_from_point(b.pos.x as f64 + 50., b.pos.y as f64 + 20.)
                .ok()
                .flatten()
                .is_some()
            {
                let _ = window.set_size(b.size);
                let _ = window.set_position(b.pos);
            }
        }
        window
    };
    window.show()?;
    let _ = window.unminimize();
    let _ = app.emit_to("main", "lw:panel-visible", true);
    window.set_focus()
}

pub fn hide(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if app.tray_by_id("lumawall-tray").is_none() {
        let _ = window.minimize();
        return;
    }
    if window.hide().is_err() {
        return;
    }
    let _ = app.emit_to("main", "lw:panel-visible", false);
    let panel = app.state::<Panel>();
    panel.generation.fetch_add(1, Ordering::SeqCst);
    *panel.deadline.lock().unwrap() = Some(Instant::now() + GRACE);
}

// Reuse the watchdog rather than creating a sleeping thread on every close.
pub fn poll(handle: &AppHandle) {
    let panel = handle.state::<Panel>();
    let ticket = {
        let mut deadline = panel.deadline.lock().unwrap();
        if !deadline.is_some_and(|when| Instant::now() >= when) {
            return;
        }
        *deadline = None;
        panel.generation.load(Ordering::SeqCst)
    };
    let app = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        let panel = app.state::<Panel>();
        if panel.generation.load(Ordering::SeqCst) != ticket {
            return;
        }
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        if !matches!(window.is_visible(), Ok(false)) {
            return;
        }
        if let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) {
            *panel.bounds.lock().unwrap() = Some(Bounds {
                pos,
                size,
                maximized: window.is_maximized().unwrap_or(false),
            });
        }
        app.state::<crate::audio::AudioHub>()
            .set_meter_active(false);
        let _ = window.destroy();
    });
}
