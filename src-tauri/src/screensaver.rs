use crate::{
    desktop::{encode_path, MonitorInfo},
    store::Settings,
    win32, AppState,
};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

static PREVIEW: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn preview_screensaver() {
    PREVIEW.store(true, Ordering::Release);
}

#[tauri::command]
pub fn open_system_screensaver() -> Result<(), String> {
    let system =
        std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("Missing SystemRoot")?)
            .join("System32");
    std::process::Command::new(system.join("control.exe"))
        .arg("desk.cpl,,@screensaver")
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[derive(Default)]
pub struct Controller {
    // Only start once per idle period, including after a window creation failure.
    started_at_input: Option<u32>,
    windows: Vec<tauri::WebviewWindow>,
    preview: bool,
}

fn due(settings: &Settings, idle_ms: u32, blocked: bool) -> bool {
    settings.screensaver_enabled
        && !blocked
        && idle_ms >= settings.screensaver_minutes.clamp(1, 120) * 60_000
}

impl Controller {
    fn close(&mut self, app: &AppHandle) {
        for window in self.windows.drain(..) {
            app.state::<crate::audio::AudioHub>()
                .remove_consumer(window.label());
            let _ = window.hide();
            let _ = window.destroy();
        }
    }

    pub fn poll(
        &mut self,
        app: &AppHandle,
        settings: &Settings,
        monitors: &[MonitorInfo],
        blocked: bool,
    ) {
        let preview = PREVIEW.swap(false, Ordering::AcqRel);
        if !preview && !settings.screensaver_enabled && self.windows.is_empty() {
            return;
        }
        let Some((input, idle)) = win32::last_input() else {
            self.close(app);
            return;
        };
        if self.started_at_input != Some(input) {
            self.close(app);
            self.started_at_input = None;
        }
        if !self.windows.is_empty() {
            if (!self.preview && !settings.screensaver_enabled)
                || self.windows.len() != monitors.len()
                || self
                    .windows
                    .iter()
                    .any(|w| app.get_webview_window(w.label()).is_none())
            {
                self.close(app);
            }
            return;
        }
        if monitors.is_empty()
            || (!preview && (self.started_at_input.is_some() || !due(settings, idle, blocked)))
        {
            return;
        }
        self.started_at_input = Some(input);
        self.preview = preview;
        if let Err(e) = self.show(app, monitors, input) {
            self.close(app);
            app.state::<AppState>()
                .0
                .set_error(format!("屏保启动失败: {e}"));
        }
    }

    fn show(&mut self, app: &AppHandle, monitors: &[MonitorInfo], input: u32) -> tauri::Result<()> {
        for (idx, m) in monitors.iter().enumerate() {
            let url = format!(
                "index.html?view=wallpaper&saver=1&monitor={}",
                encode_path(&m.key)
            );
            let window = WebviewWindowBuilder::new(
                app,
                format!("lw-saver-{idx}"),
                WebviewUrl::App(url.into()),
            )
            .title("LumaWall")
            .visible(false)
            .decorations(false)
            .resizable(false)
            .shadow(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .background_color(tauri::window::Color(0, 0, 0, 255))
            .build()?;
            self.windows.push(window.clone());
            window.set_position(PhysicalPosition::new(m.x, m.y))?;
            window.set_size(PhysicalSize::new(m.width as u32, m.height as u32))?;
            window.set_cursor_visible(false)?;
        }
        if win32::last_input().map(|p| p.0) != Some(input) {
            self.close(app);
            return Ok(());
        }
        for w in &self.windows {
            w.show()?;
        }
        self.windows[0].set_focus()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_round_trip_and_accept_ui_patch() {
        let patch: crate::SettingsPatch = serde_json::from_str(
            r#"{"screensaver_enabled":true,"screensaver_minutes":15,"screensaver_source":"scene-snow"}"#,
        ).unwrap();
        let settings = Settings {
            screensaver_enabled: patch.screensaver_enabled.unwrap(),
            screensaver_minutes: patch.screensaver_minutes.unwrap(),
            screensaver_source: patch.screensaver_source.unwrap(),
            ..Settings::default()
        };
        let saved = serde_json::to_string(&settings).unwrap();
        let loaded: Settings = serde_json::from_str(&saved).unwrap();
        assert!(loaded.screensaver_enabled);
        assert_eq!(loaded.screensaver_minutes, 15);
        assert_eq!(loaded.screensaver_source, "scene-snow");
    }

    #[test]
    fn automatic_start_respects_threshold_and_inhibitors() {
        let mut settings = Settings::default();
        assert!(!due(&settings, u32::MAX, false));
        settings.screensaver_enabled = true;
        assert!(!due(&settings, 299_999, false));
        assert!(due(&settings, 300_000, false));
        assert!(!due(&settings, 300_000, true));
        settings.screensaver_minutes = 0;
        assert!(!due(&settings, 59_999, false));
    }
}
