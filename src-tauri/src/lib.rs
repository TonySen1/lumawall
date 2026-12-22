//! LumaWall 主进程：命令层、托盘、运行时看门狗。

mod app;
mod audio;
mod desktop;
mod media;
mod panel;
mod screensaver;
mod smart_pause;
mod store;
mod we;
mod web_storage;
mod win32;

use app::{Inner, RuntimeInfo};
use desktop::{Desktop, MonitorInfo, Payload};
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

pub struct AppState(pub Arc<Inner>);

#[derive(serde::Serialize)]
pub struct StateOut {
    pub wallpapers: Vec<store::Wallpaper>,
    pub assignments: BTreeMap<String, String>,
    pub settings: store::Settings,
    pub media: media::MediaInfo,
    pub runtime: RuntimeInfo,
    pub monitors: Vec<MonitorInfo>,
    pub data_dir: String,
    pub version: String,
}

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperPatch {
    pub name: Option<String>,
    pub fit: Option<String>,
    pub volume: Option<f32>,
    pub audio: Option<bool>,
    #[serde(alias = "scene_params")]
    pub scene_params: Option<serde_json::Value>,
    #[serde(alias = "web_props")]
    pub web_props: Option<serde_json::Map<String, serde_json::Value>>,
    pub tags: Option<Vec<String>>,
    pub accent: Option<String>,
    pub description: Option<String>,
}

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    #[serde(alias = "screensaver_enabled")]
    pub screensaver_enabled: Option<bool>,
    #[serde(alias = "screensaver_minutes")]
    pub screensaver_minutes: Option<u32>,
    #[serde(alias = "screensaver_source")]
    pub screensaver_source: Option<String>,
    pub autostart: Option<bool>,
    #[serde(alias = "pause_on_fullscreen")]
    pub pause_on_fullscreen: Option<bool>,
    #[serde(alias = "pause_on_battery")]
    pub pause_on_battery: Option<bool>,
    #[serde(alias = "pause_on_maximized")]
    pub pause_on_maximized: Option<bool>,
    #[serde(alias = "mute_all")]
    pub mute_all: Option<bool>,
    #[serde(alias = "fps_cap")]
    pub fps_cap: Option<u32>,
    #[serde(alias = "battery_fps")]
    pub battery_fps: Option<u32>,
    #[serde(alias = "apply_on_start")]
    pub apply_on_start: Option<bool>,
    #[serde(alias = "start_hidden")]
    pub start_hidden: Option<bool>,
    #[serde(alias = "anti_aliasing")]
    pub anti_aliasing: Option<String>,
    #[serde(alias = "desktop_icon_opacity")]
    pub desktop_icon_opacity: Option<u8>,
    #[serde(alias = "fullscreen_action")]
    pub fullscreen_action: Option<String>,
    #[serde(alias = "fullscreen_audio_action")]
    pub fullscreen_audio_action: Option<String>,
    #[serde(alias = "other_audio_action")]
    pub other_audio_action: Option<String>,
    #[serde(alias = "video_load_mode")]
    pub video_load_mode: Option<String>,
    #[serde(alias = "theme_mode")]
    pub theme_mode: Option<String>,
    #[serde(alias = "theme_follow_video")]
    pub theme_follow_video: Option<bool>,
    #[serde(alias = "update_url")]
    pub update_url: Option<String>,
    #[serde(alias = "audio_input_device")]
    pub audio_input_device: Option<String>,
    #[serde(alias = "audio_recording_volume")]
    pub audio_recording_volume: Option<u16>,
    #[serde(alias = "audio_recording_threshold")]
    pub audio_recording_threshold: Option<u8>,
    #[serde(alias = "audio_reload_on_device_change")]
    pub audio_reload_on_device_change: Option<bool>,
}

fn notify(app: &AppHandle, inner: &Arc<Inner>) -> Result<(), String> {
    inner.save()?;
    desktop::request_sync(app);
    let _ = app.emit_to("main", "lw:changed", ());
    Ok(())
}

fn decode_base64(input: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits = 0u32;
    for c in input.bytes() {
        if c == b'=' {
            break;
        }
        let Some(v) = val(c) else { continue };
        buf = (buf << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Some(out)
}

// ---------------------------------------------------------------- 查询类命令

#[tauri::command]
fn get_state(app: AppHandle, state: State<'_, AppState>) -> StateOut {
    let inner = state.0.clone();
    let mut data = inner.store.lock().map(|d| d.clone()).unwrap_or_default();
    data.mark_missing();
    let media = inner.media.lock().map(|m| m.clone()).unwrap_or_default();
    let runtime = inner.runtime.lock().map(|r| r.clone()).unwrap_or_default();
    StateOut {
        wallpapers: data.wallpapers.clone(),
        assignments: data.assignments.clone(),
        settings: data.settings.clone(),
        media,
        runtime,
        monitors: desktop::list_monitors(&app),
        data_dir: inner.data_dir.to_string_lossy().to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command]
fn get_monitors(app: AppHandle) -> Vec<MonitorInfo> {
    desktop::list_monitors(&app)
}

#[tauri::command]
fn get_payload(
    window: tauri::Window,
    app: AppHandle,
    state: State<'_, AppState>,
    monitor: String,
) -> Option<Payload> {
    let saver = window.label().starts_with("lw-saver-");
    let inner = state.0.clone();
    let monitors = desktop::list_monitors(&app);
    let m = monitors.iter().find(|x| x.key == monitor)?;
    let (settings, wallpaper) = {
        let data = inner.store.lock().ok()?;
        let source = &data.settings.screensaver_source;
        let selected = if saver && !source.is_empty() {
            data.get(source).filter(|wp| !wp.missing)
        } else {
            None
        };
        let wp = selected.or_else(|| data.get(data.assignments.get(&monitor)?))?;
        (data.settings.clone(), wp.clone())
    };
    let (paused, reason, on_battery, force_mute, fs_monitors) = inner
        .runtime
        .lock()
        .map(|r| {
            (
                r.paused,
                r.reason.clone(),
                r.on_battery,
                r.force_mute,
                r.fullscreen_monitors.clone(),
            )
        })
        .unwrap_or((false, None, false, false, Vec::new()));
    if saver {
        return Some(desktop::build_payload(
            &inner, m, &wallpaper, &settings, false, None, on_battery, true,
        ));
    }
    let mon_paused = paused
        || (settings.pause_per_display()
            && fs_monitors.contains(&monitor));
    Some(desktop::build_payload(
        &inner,
        m,
        &wallpaper,
        &settings,
        mon_paused,
        reason,
        on_battery,
        force_mute,
    ))
}

/// 壁纸窗口首帧已经画好 → 可以显示了（消除创建时的白屏闪烁）
#[tauri::command]
fn wallpaper_ready(app: AppHandle, window: tauri::Window) {
    desktop::mark_ready(&app, window.label());
}

#[tauri::command]
fn get_runtime(state: State<'_, AppState>) -> RuntimeInfo {
    state.0.runtime.lock().map(|r| r.clone()).unwrap_or_default()
}

#[tauri::command]
fn get_media(state: State<'_, AppState>) -> media::MediaInfo {
    state.0.media.lock().map(|m| m.clone()).unwrap_or_default()
}

#[tauri::command]
fn get_web_properties(state: State<'_, AppState>, id: String) -> Vec<we::WeProperty> {
    let wp = state
        .0
        .store
        .lock()
        .ok()
        .and_then(|d| d.get(&id).cloned());
    match wp {
        Some(w) => we::read_web_properties(&w),
        None => Vec::new(),
    }
}

// ---------------------------------------------------------------- 壁纸库命令

#[tauri::command]
fn import_path(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<store::Wallpaper, String> {
    let inner = state.0.clone();
    let imported = we::import(&path)?;
    let mut wp = imported.wallpaper;

    if let Some(preview) = imported.preview {
        let ext = preview
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("jpg")
            .to_ascii_lowercase();
        if std::fs::copy(&preview, inner.thumbs_file(&wp.id, &ext)).is_ok() {
            wp.has_preview = true;
            wp.updated_at = store::now_ms();
        }
    }

    {
        let mut data = inner.store.lock().map_err(|e| e.to_string())?;
        data.wallpapers.push(wp.clone());
    }
    notify(&app, &inner)?;
    Ok(wp)
}

#[tauri::command]
fn import_many(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<store::Wallpaper>, String> {
    let inner = state.0.clone();
    let mut added = Vec::new();
    let mut errors = Vec::new();
    for path in paths {
        match we::import(&path) {
            Ok(imported) => {
                let mut wp = imported.wallpaper;
                if let Some(preview) = imported.preview {
                    let ext = preview
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("jpg")
                        .to_ascii_lowercase();
                    if std::fs::copy(&preview, inner.thumbs_file(&wp.id, &ext)).is_ok() {
                        wp.has_preview = true;
                        wp.updated_at = store::now_ms();
                    }
                }
                added.push(wp);
            }
            Err(e) => errors.push(format!("{path}: {e}")),
        }
    }
    if !added.is_empty() {
        {
            let mut data = inner.store.lock().map_err(|e| e.to_string())?;
            data.wallpapers.extend(added.iter().cloned());
        }
        notify(&app, &inner)?;
    }
    if added.is_empty() && !errors.is_empty() {
        return Err(errors.join("\n"));
    }
    Ok(added)
}

#[tauri::command]
fn add_url(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
) -> Result<store::Wallpaper, String> {
    let inner = state.0.clone();
    let trimmed = url.trim();
    if trimmed.len() > 2048 || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("网址格式不正确".into());
    }
    let after_scheme = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .ok_or_else(|| "请填写以 http:// 或 https:// 开头的网址".to_string())?;
    let host = after_scheme.split('/').next().unwrap_or("");
    if host.is_empty() || host.starts_with('.') {
        return Err("请输入完整的域名或地址".into());
    }
    let wp = we::new_url_wallpaper(trimmed);
    {
        let mut data = inner.store.lock().map_err(|e| e.to_string())?;
        data.wallpapers.push(wp.clone());
    }
    notify(&app, &inner)?;
    Ok(wp)
}

#[tauri::command]
fn add_scene(
    app: AppHandle,
    state: State<'_, AppState>,
    preset: String,
    name: String,
    accent: Option<String>,
) -> Result<store::Wallpaper, String> {
    let inner = state.0.clone();
    let id = format!("scene-{preset}");
    if let Ok(data) = inner.store.lock() {
        if let Some(existing) = data.get(&id) {
            return Ok(existing.clone());
        }
    }
    let wp = store::Wallpaper {
        id,
        name,
        kind: "scene".into(),
        source: preset.clone(),
        web_root: None,
        scene: Some(store::SceneConfig {
            preset,
            params: serde_json::Value::Object(Default::default()),
        }),
        fit: "cover".into(),
        volume: 0.0,
        audio: false,
        created_at: store::now_ms(),
        updated_at: store::now_ms(),
        tags: vec!["场景".into()],
        description: None,
        accent,
        has_preview: false,
        missing: false,
        web_props: serde_json::Map::new(),
    };
    {
        let mut data = inner.store.lock().map_err(|e| e.to_string())?;
        data.wallpapers.push(wp.clone());
    }
    notify(&app, &inner)?;
    Ok(wp)
}

#[tauri::command]
fn update_wallpaper(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    patch: WallpaperPatch,
) -> Result<(), String> {
    let inner = state.0.clone();
    {
        let mut data = inner.store.lock().map_err(|e| e.to_string())?;
        let wp = data.get_mut(&id).ok_or_else(|| "壁纸不存在".to_string())?;
        if let Some(v) = patch.name {
            wp.name = v;
        }
        if let Some(v) = patch.fit {
            wp.fit = v;
        }
        if let Some(v) = patch.volume {
            wp.volume = v.clamp(0.0, 1.0);
        }
        if let Some(v) = patch.audio {
            wp.audio = v;
        }
        if let Some(v) = patch.tags {
            wp.tags = v;
        }
        if let Some(v) = patch.accent {
            wp.accent = Some(v);
        }
        if let Some(v) = patch.description {
            wp.description = Some(v);
        }
        if let Some(v) = patch.scene_params {
            match wp.scene.as_mut() {
                Some(scene) => scene.params = v,
                None => {
                    wp.scene = Some(store::SceneConfig {
                        preset: wp.source.clone(),
                        params: v,
                    })
                }
            }
        }
        if let Some(v) = patch.web_props {
            wp.web_props = v;
        }
        wp.updated_at = store::now_ms();
    }
    notify(&app, &inner)
}

#[tauri::command]
fn remove_wallpaper(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    if !media::is_safe_id(&id) {
        return Err("壁纸 ID 非法".into());
    }
    let inner = state.0.clone();
    {
        let mut data = inner.store.lock().map_err(|e| e.to_string())?;
        data.wallpapers.retain(|w| w.id != id);
        if data.settings.screensaver_source == id {
            data.settings.screensaver_source.clear();
        }
        let keys: Vec<String> = data
            .assignments
            .iter()
            .filter(|(_, v)| **v == id)
            .map(|(k, _)| k.clone())
            .collect();
        for k in keys {
            data.assignments.remove(&k);
        }
    }
    for ext in media::THUMB_EXTS {
        let _ = std::fs::remove_file(inner.thumbs_file(&id, ext));
    }
    web_storage::remove(&inner, &id);
    media::evict_video_cache(&inner, &id);
    notify(&app, &inner)
}

#[tauri::command]
fn assign(
    app: AppHandle,
    state: State<'_, AppState>,
    monitor: String,
    wallpaper_id: Option<String>,
) -> Result<(), String> {
    let inner = state.0.clone();
    {
        let mut data = inner.store.lock().map_err(|e| e.to_string())?;
        match wallpaper_id {
            Some(id) => {
                if data.get(&id).is_none() {
                    return Err("壁纸不存在".into());
                }
                data.assignments.insert(monitor, id);
            }
            None => {
                data.assignments.remove(&monitor);
            }
        }
        // 重新应用时如果桌面被「还原」过，需要恢复
    }
    if let Ok(mut rt) = inner.runtime.lock() {
        rt.desktop_hidden = false;
    }
    notify(&app, &inner)
}

#[tauri::command]
fn assign_all(
    app: AppHandle,
    state: State<'_, AppState>,
    wallpaper_id: String,
) -> Result<(), String> {
    let inner = state.0.clone();
    let monitors = desktop::list_monitors(&app);
    {
        let mut data = inner.store.lock().map_err(|e| e.to_string())?;
        if data.get(&wallpaper_id).is_none() {
            return Err("壁纸不存在".into());
        }
        for m in monitors {
            data.assignments.insert(m.key, wallpaper_id.clone());
        }
    }
    if let Ok(mut rt) = inner.runtime.lock() {
        rt.desktop_hidden = false;
    }
    notify(&app, &inner)
}

#[tauri::command]
fn save_thumbnail(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    data_url: String,
) -> Result<(), String> {
    if !media::is_safe_id(&id) {
        return Err("缩略图 ID 非法".into());
    }
    let inner = state.0.clone();
    let exists = inner
        .store
        .lock()
        .map(|d| d.get(&id).is_some())
        .unwrap_or(false);
    if !exists {
        return Err("壁纸不存在".into());
    }
    let (header, payload) = data_url
        .split_once("base64,")
        .ok_or_else(|| "缩略图格式不正确".to_string())?;
    // 限制缩略图大小（原始不超过 4MB）
    if payload.len() > 6 * 1024 * 1024 {
        return Err("缩略图体积过大".into());
    }
    let bytes = decode_base64(payload).ok_or_else(|| "缩略图解码失败".to_string())?;
    if bytes.is_empty() || bytes.len() > 4 * 1024 * 1024 {
        return Err("缩略图为空或体积超限".into());
    }
    let header_lower = header.to_ascii_lowercase();
    let ext = if header_lower.contains("image/jpeg") || header_lower.contains("image/jpg") {
        "jpg"
    } else if header_lower.contains("image/webp") {
        "webp"
    } else {
        "png"
    };
    std::fs::create_dir_all(&inner.thumbs_dir).map_err(|e| e.to_string())?;
    for old_ext in media::THUMB_EXTS {
        if *old_ext != ext {
            let _ = std::fs::remove_file(inner.thumbs_file(&id, old_ext));
        }
    }
    let file = inner.thumbs_file(&id, ext);
    std::fs::write(&file, bytes).map_err(|e| format!("写入缩略图失败: {e}"))?;
    {
        let mut data = inner.store.lock().map_err(|e| e.to_string())?;
        if let Some(wp) = data.get_mut(&id) {
            wp.has_preview = true;
            wp.updated_at = store::now_ms();
        }
    }
    let _ = inner.save();
    let _ = app.emit_to("main", "lw:changed", ());
    Ok(())
}

// ---------------------------------------------------------------- 运行控制命令

/// 零开销实时预览桌面图标不透明度（0.0..=100.0）：仅做单次 DWM SetLayeredWindowAttributes，
/// 不写盘、不触发同步、不重渲染，实现与 Wallpaper Engine 同级的 60-144Hz 丝滑拖拽。
#[tauri::command]
fn preview_desktop_icon_opacity(state: State<'_, AppState>, opacity: f32) {
    let hidden = state
        .0
        .runtime
        .lock()
        .map(|r| r.desktop_hidden)
        .unwrap_or(false);
    if !hidden {
        win32::set_desktop_icon_opacity_f32(opacity);
    }
}

#[tauri::command]
fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: SettingsPatch,
) -> Result<(), String> {
    let inner = state.0.clone();
    let only_ui_or_opacity = patch.autostart.is_none()
        && patch.pause_on_fullscreen.is_none()
        && patch.pause_on_battery.is_none()
        && patch.pause_on_maximized.is_none()
        && patch.mute_all.is_none()
        && patch.fps_cap.is_none()
        && patch.battery_fps.is_none()
        && patch.apply_on_start.is_none()
        && patch.start_hidden.is_none()
        && patch.anti_aliasing.is_none()
        && patch.fullscreen_action.is_none()
        && patch.fullscreen_audio_action.is_none()
        && patch.other_audio_action.is_none()
        && patch.video_load_mode.is_none();

    let mut clear_cache = false;
    let mut new_opacity: Option<u8> = None;
    let settings_snapshot: store::Settings;
    {
        let mut data = inner.store.lock().map_err(|e| e.to_string())?;
        let s = &mut data.settings;
        if let Some(v) = patch.screensaver_enabled {
            s.screensaver_enabled = v;
        }
        if let Some(v) = patch.screensaver_minutes {
            s.screensaver_minutes = v.clamp(1, 120);
        }
        if let Some(v) = patch.screensaver_source {
            s.screensaver_source = v;
        }
        if let Some(v) = patch.autostart {
            s.autostart = v;
        }
        if let Some(v) = patch.pause_on_fullscreen {
            s.pause_on_fullscreen = v;
            if patch.fullscreen_action.is_none() {
                s.fullscreen_action = if v {
                    "pause_all".into()
                } else {
                    "keep".into()
                };
            }
        }
        if let Some(v) = patch.pause_on_battery {
            s.pause_on_battery = v;
        }
        if let Some(v) = patch.pause_on_maximized {
            s.pause_on_maximized = v;
        }
        if let Some(v) = patch.mute_all {
            s.mute_all = v;
        }
        if let Some(v) = patch.fps_cap {
            s.fps_cap = v;
        }
        if let Some(v) = patch.battery_fps {
            s.battery_fps = v;
        }
        if let Some(v) = patch.apply_on_start {
            s.apply_on_start = v;
        }
        if let Some(v) = patch.start_hidden {
            s.start_hidden = v;
        }
        if let Some(v) = patch.anti_aliasing {
            if matches!(v.as_str(), "none" | "msaa2" | "msaa4" | "msaa8") {
                s.anti_aliasing = v;
            }
        }
        if let Some(v) = patch.desktop_icon_opacity {
            let clamped = v.min(100);
            s.desktop_icon_opacity = clamped;
            new_opacity = Some(clamped);
        }
        if let Some(v) = patch.fullscreen_action {
            if matches!(
                v.as_str(),
                "keep" | "pause_per_monitor" | "smart" | "pause_all" | "stop"
            ) {
                s.pause_on_fullscreen = v != "keep";
                s.fullscreen_action = v;
            }
        }
        if let Some(v) = patch.fullscreen_audio_action {
            if matches!(v.as_str(), "mute" | "keep" | "pause") {
                s.fullscreen_audio_action = v;
            }
        }
        if let Some(v) = patch.other_audio_action {
            if matches!(v.as_str(), "mute" | "keep" | "pause") {
                s.other_audio_action = v;
            }
        }
        if let Some(v) = patch.video_load_mode {
            if matches!(v.as_str(), "disk" | "memory") {
                if v == "disk" {
                    clear_cache = true;
                }
                s.video_load_mode = v;
            }
        }
        if let Some(v) = patch.theme_mode {
            if matches!(v.as_str(), "dark" | "light") {
                s.theme_mode = v;
            }
        }
        if let Some(v) = patch.theme_follow_video {
            s.theme_follow_video = v;
        }
        if let Some(v) = patch.update_url {
            let trimmed = v.trim();
            s.update_url = if trimmed.is_empty() {
                store::DEFAULT_UPDATE_URL.into()
            } else {
                trimmed.to_string()
            };
        }
        if let Some(v) = patch.audio_input_device {
            s.audio_input_device = v;
        }
        if let Some(v) = patch.audio_recording_volume {
            s.audio_recording_volume = v.min(200);
        }
        if let Some(v) = patch.audio_recording_threshold {
            s.audio_recording_threshold = v.min(100);
        }
        if let Some(v) = patch.audio_reload_on_device_change {
            s.audio_reload_on_device_change = v;
        }
        settings_snapshot = s.clone();
    }

    if let Some(hub) = app.try_state::<audio::AudioHub>() {
        hub.apply_settings(&settings_snapshot);
    }

    if clear_cache {
        media::clear_video_cache(&inner);
    }
    if let Some(opacity) = new_opacity {
        let hidden = inner
            .runtime
            .lock()
            .map(|r| r.desktop_hidden)
            .unwrap_or(false);
        if !hidden {
            win32::set_desktop_icon_opacity(opacity);
        }
    }

    // 开机自启
    if let Some(enabled) = patch.autostart {
        #[cfg(desktop)]
        {
            use tauri_plugin_autostart::ManagerExt;
            let launcher = app.autolaunch();
            let ok = if enabled {
                launcher.enable().is_ok()
            } else {
                launcher.disable().is_ok()
            };
            if ok {
                let _ = app.emit_to("main", "lw:autostart", enabled);
            }
        }
    }

    if only_ui_or_opacity {
        inner.save()?;
        let _ = app.emit_to("main", "lw:changed", ());
        return Ok(());
    }

    notify(&app, &inner)?;
    desktop::broadcast_runtime(&app, &inner, &app.state::<Desktop>());
    Ok(())
}

#[tauri::command]
fn set_desktop_hidden(app: AppHandle, state: State<'_, AppState>, hidden: bool) -> Result<(), String> {
    let inner = state.0.clone();
    if let Ok(mut rt) = inner.runtime.lock() {
        rt.desktop_hidden = hidden;
    }
    if hidden {
        win32::restore_desktop_icon_opacity();
        media::clear_video_cache(&inner);
    }
    desktop::request_sync(&app);
    let _ = app.emit_to("main", "lw:changed", ());
    Ok(())
}

#[tauri::command]
fn set_paused(app: AppHandle, state: State<'_, AppState>, paused: bool) -> Result<(), String> {
    let inner = state.0.clone();
    if let Ok(mut rt) = inner.runtime.lock() {
        rt.manual_paused = paused;
        rt.paused = paused || rt.reason.is_some();
    }
    desktop::broadcast_runtime(&app, &inner, &app.state::<Desktop>());
    let _ = app.emit_to("main", "lw:changed", ());
    Ok(())
}

#[tauri::command]
fn reapply(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let inner = state.0.clone();
    if let Ok(mut rt) = inner.runtime.lock() {
        rt.desktop_hidden = false;
    }
    inner.clear_error();
    desktop::request_sync(&app);
    let _ = app.emit_to("main", "lw:changed", ());
    Ok(())
}

#[tauri::command]
fn reveal_data_dir(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.0.data_dir.clone();
    tauri_plugin_opener::open_path(dir.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn reveal_wallpaper_source(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let source = state
        .0
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .get(&id)
        .map(|w| (w.kind.clone(), w.source.clone(), w.web_root.clone()))
        .ok_or_else(|| "壁纸不存在".to_string())?;
    match source.0.as_str() {
        "video" | "image" | "web" => {
            let p = std::path::Path::new(&source.1);
            let target = if p.is_dir() {
                p.to_path_buf()
            } else {
                p.parent()
                    .map(|x| x.to_path_buf())
                    .or_else(|| source.2.map(std::path::PathBuf::from))
                    .ok_or_else(|| "找不到源文件目录".to_string())?
            };
            if !target.exists() {
                return Err("源文件目录已不存在".into());
            }
            tauri_plugin_opener::open_path(target.to_string_lossy().to_string(), None::<&str>)
                .map_err(|e| e.to_string())?;
            Ok(())
        }
        "url" => tauri_plugin_opener::open_url(&source.1, None::<&str>).map_err(|e| e.to_string()),
        _ => Err("内置场景没有本地源文件".into()),
    }
}

#[derive(serde::Serialize, Clone, Debug)]
struct UpdateCheckResult {
    current_version: String,
    latest_version: String,
    has_update: bool,
    notes: Option<String>,
    pub_date: Option<String>,
    download_url: Option<String>,
    release_url: Option<String>,
    checked_at: i64,
}

fn normalize_update_endpoint(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("请先填写更新源地址（支持 GitHub 仓库或 latest.json 链接）".into());
    }
    if let Some(rest) = trimmed.strip_prefix("https://github.com/").or_else(|| trimmed.strip_prefix("http://github.com/")) {
        let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
        if parts.len() == 2
            || (parts.len() == 3 && parts[2] == "releases")
            || (parts.len() == 4 && parts[2] == "releases" && parts[3] == "latest")
        {
            return Ok(format!(
                "https://api.github.com/repos/{}/{}/releases/latest",
                parts[0], parts[1]
            ));
        }
    }
    if !trimmed.contains("://") && !trimmed.contains(' ') {
        let parts: Vec<&str> = trimmed.split('/').filter(|s| !s.is_empty()).collect();
        if parts.len() == 2 {
            return Ok(format!(
                "https://api.github.com/repos/{}/{}/releases/latest",
                parts[0], parts[1]
            ));
        }
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Ok(trimmed.to_string());
    }
    Err("更新源格式不正确，请输入 http(s):// 链接或 owner/repo".into())
}

fn parse_semver(v: &str) -> Option<(Vec<u64>, bool)> {
    let clean = v.trim().trim_start_matches(['v', 'V']);
    if clean.is_empty() {
        return None;
    }
    let (core, pre) = match clean.split_once('-') {
        Some((c, p)) => (c, !p.is_empty()),
        None => (clean, false),
    };
    let core = core.split('+').next().unwrap_or(core);
    let nums: Vec<u64> = core
        .split('.')
        .map(|part| part.parse::<u64>().ok())
        .collect::<Option<Vec<_>>>()?;
    if nums.is_empty() {
        return None;
    }
    Some((nums, pre))
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    let Some((l_nums, l_pre)) = parse_semver(latest) else {
        return false;
    };
    let Some((c_nums, c_pre)) = parse_semver(current) else {
        return false;
    };
    let len = l_nums.len().max(c_nums.len());
    for i in 0..len {
        let lv = *l_nums.get(i).unwrap_or(&0);
        let cv = *c_nums.get(i).unwrap_or(&0);
        if lv != cv {
            return lv > cv;
        }
    }
    !l_pre && c_pre
}

fn parse_update_manifest(body: &str, current_version: &str) -> Result<UpdateCheckResult, String> {
    let val: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("更新清单 JSON 解析失败: {e}"))?;
    let obj = val
        .as_object()
        .ok_or_else(|| "更新清单格式不正确".to_string())?;

    // 1. Tauri latest.json 格式
    if let Some(ver) = obj.get("version").and_then(|v| v.as_str()) {
        let latest_version = ver.trim().trim_start_matches(['v', 'V']).to_string();
        let notes = obj
            .get("notes")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let pub_date = obj
            .get("pub_date")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let platform_url = obj.get("platforms").and_then(|p| {
            ["windows-x86_64", "windows-x86_64-nsis", "win64"]
                .iter()
                .find_map(|k| p.get(*k).and_then(|entry| entry.get("url")).and_then(|u| u.as_str()))
        });
        let download_url = platform_url
            .or_else(|| obj.get("url").and_then(|u| u.as_str()))
            .or_else(|| obj.get("download_url").and_then(|u| u.as_str()))
            .map(|s| s.to_string());
        let release_url = obj
            .get("release_url")
            .and_then(|u| u.as_str())
            .map(|s| s.to_string())
            .or_else(|| download_url.clone());

        return Ok(UpdateCheckResult {
            current_version: current_version.to_string(),
            has_update: is_newer_version(&latest_version, current_version),
            latest_version,
            notes,
            pub_date,
            download_url,
            release_url,
            checked_at: store::now_ms(),
        });
    }

    // 2. GitHub Releases API 格式
    if let Some(tag) = obj.get("tag_name").and_then(|v| v.as_str()) {
        let latest_version = tag.trim().trim_start_matches(['v', 'V']).to_string();
        let notes = obj
            .get("body")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let pub_date = obj
            .get("published_at")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let release_url = obj
            .get("html_url")
            .and_then(|u| u.as_str())
            .map(|s| s.to_string());
        let assets = obj.get("assets").and_then(|a| a.as_array());
        let pick_asset = |suffix: &str| {
            assets.and_then(|list| {
                list.iter().find_map(|item| {
                    let name = item.get("name").and_then(|n| n.as_str())?.to_ascii_lowercase();
                    if name.ends_with(suffix) {
                        item.get("browser_download_url")
                            .and_then(|u| u.as_str())
                            .map(|s| s.to_string())
                    } else {
                        None
                    }
                })
            })
        };
        let download_url = pick_asset("-setup.exe")
            .or_else(|| pick_asset(".exe"))
            .or_else(|| pick_asset(".msi"))
            .or_else(|| release_url.clone());

        return Ok(UpdateCheckResult {
            current_version: current_version.to_string(),
            has_update: is_newer_version(&latest_version, current_version),
            latest_version,
            notes,
            pub_date,
            download_url,
            release_url,
            checked_at: store::now_ms(),
        });
    }

    Err("无法识别的更新清单格式（需要 version 或 tag_name 字段）".into())
}

#[tauri::command]
async fn check_update(
    state: State<'_, AppState>,
    url: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let raw_url = match url {
        Some(u) if !u.trim().is_empty() => u,
        _ => {
            let saved = state
                .0
                .store
                .lock()
                .map(|d| d.settings.update_url.clone())
                .unwrap_or_default();
            if saved.trim().is_empty() {
                store::DEFAULT_UPDATE_URL.to_string()
            } else {
                saved
            }
        }
    };
    let endpoint = normalize_update_endpoint(&raw_url)?;
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let user_agent = format!("LumaWall/{current_version}");

    let (status, body) = tauri::async_runtime::spawn_blocking(move || {
        win32::http_get_text(&endpoint, &user_agent, 2 * 1024 * 1024)
    })
    .await
    .map_err(|e| format!("更新检测任务异常: {e}"))??;

    if !(200..300).contains(&status) {
        return Err(format!("更新服务器返回 HTTP {status}"));
    }
    parse_update_manifest(&body, &current_version)
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("仅支持打开 http:// 或 https:// 链接".into());
    }
    tauri_plugin_opener::open_url(trimmed, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    if let Some(desktop) = app.try_state::<Desktop>() {
        desktop::shutdown_all(&app, &desktop);
    }
    app.exit(0);
}

#[tauri::command]
async fn show_panel(app: AppHandle) -> Result<(), String> {
    panel::request_open(&app);
    Ok(())
}

#[tauri::command]
fn get_audio_devices() -> Vec<audio::AudioDevice> {
    audio::list_audio_devices()
}

#[tauri::command]
fn preview_audio_params(
    hub: State<'_, audio::AudioHub>,
    recording_volume: u16,
    recording_threshold: u8,
) {
    hub.preview_params(recording_volume, recording_threshold);
}

#[tauri::command]
fn set_audio_consumer(window: tauri::Window, hub: State<'_, audio::AudioHub>, active: bool) {
    hub.set_consumer(window.label(), active);
}

#[tauri::command]
fn set_audio_meter_active(hub: State<'_, audio::AudioHub>, active: bool) {
    hub.set_meter_active(active);
}

// ---------------------------------------------------------------- 运行时看门狗

fn spawn_watchdog(app: AppHandle) {
    std::thread::Builder::new()
        .name("lumawall-watchdog".into())
        .spawn(move || {
            win32::init_com_multithreaded();
            let mut saver = screensaver::Controller::default();
            let mut tick: u64 = 0;
            let mut on_battery = win32::on_battery();
            let mut fg_state = win32::ForegroundState::default();
            let mut other_audio = false;

            let mut last_paused = false;
            let mut last_reason: Option<String> = None;
            let mut last_battery = on_battery;
            let mut last_fs_monitors: Vec<String> = Vec::new();
            let mut last_fs_stopped = false;
            let mut smart = smart_pause::Timer::default();
            let mut last_released = Vec::new();
            let mut last_force_mute = false;
            let mut last_other_audio = false;
            let mut cached_monitors: Vec<MonitorInfo> = Vec::new();

            loop {
                std::thread::sleep(Duration::from_millis(200));
                tick += 1;
                panel::poll(&app);

                let inner = match app.try_state::<AppState>() {
                    Some(s) => s.0.clone(),
                    None => continue,
                };
                let Some(desktop) = app.try_state::<Desktop>() else {
                    continue;
                };
                let (settings, manual_paused) = {
                    let data = match inner.store.lock() {
                        Ok(d) => d,
                        Err(_) => continue,
                    };
                    let manual = inner
                        .runtime
                        .lock()
                        .map(|r| r.manual_paused)
                        .unwrap_or(false);
                    (data.settings.clone(), manual)
                };

                if tick % 25 == 0 {
                    on_battery = win32::on_battery();
                }

                // 每 ~1s 更新一次显示器缓存
                if tick % 5 == 0 || cached_monitors.is_empty() {
                    cached_monitors = desktop::list_monitors(&app);
                }

                let need_fs = settings.screensaver_enabled
                    || settings.fullscreen_action != "keep"
                    || settings.fullscreen_audio_action != "keep";
                if tick == 1 || tick % 5 == 0 {
                    if need_fs || settings.pause_on_maximized {
                        let rects: Vec<(String, i32, i32, i32, i32)> = cached_monitors
                            .iter()
                            .map(|m| (m.key.clone(), m.x, m.y, m.width, m.height))
                            .collect();
                        fg_state = win32::detect_foreground_state(
                            &rects,
                            need_fs,
                            settings.pause_on_maximized,
                        );
                    } else {
                        fg_state = win32::ForegroundState::default();
                    }
                }

                saver.poll(
                    &app,
                    &settings,
                    &cached_monitors,
                    !fg_state.fullscreen_monitors.is_empty()
                        || (on_battery && settings.pause_on_battery),
                );

                // 每 ~600ms 探测一次是否有其他程序正在输出音频（仅开启策略时执行）
                if settings.other_audio_action != "keep" {
                    if tick % 3 == 0 {
                        other_audio = win32::other_app_playing_audio();
                    }
                } else {
                    other_audio = false;
                }

                let any_fs = !fg_state.fullscreen_monitors.is_empty();
                let fullscreen_stopped = any_fs && settings.fullscreen_action == "stop";

                let mut force_mute = false;
                if any_fs && settings.fullscreen_audio_action == "mute" {
                    force_mute = true;
                }
                if other_audio && settings.other_audio_action == "mute" {
                    force_mute = true;
                }

                let mut reason: Option<String> = None;
                if fullscreen_stopped {
                    reason = Some("fullscreen-stopped".into());
                } else if any_fs && settings.fullscreen_action == "pause_all" {
                    reason = fg_state
                        .fullscreen_reason
                        .clone()
                        .or_else(|| Some("fullscreen".into()));
                } else if any_fs && settings.fullscreen_audio_action == "pause" {
                    reason = Some("fullscreen-audio".into());
                } else if settings.pause_on_maximized && fg_state.maximized {
                    reason = Some("maximized".into());
                } else if other_audio && settings.other_audio_action == "pause" {
                    reason = Some("other-audio".into());
                } else if settings.pause_on_battery && on_battery {
                    reason = Some("battery".into());
                }

                let paused = manual_paused || reason.is_some();

                let fs_monitors = if any_fs {
                    fg_state.fullscreen_monitors.clone()
                } else {
                    Vec::new()
                };

                let released = smart.update(
                    settings.fullscreen_action == "smart",
                    &fs_monitors,
                    std::time::Instant::now(),
                );
                if tick % 5 == 0 {
                    smart.trim_video_cache(&inner, std::time::Instant::now());
                }
                let release_changed = released != last_released;
                let stop_toggled = fullscreen_stopped != last_fs_stopped;
                let changed = paused != last_paused
                    || reason != last_reason
                    || on_battery != last_battery
                    || fs_monitors != last_fs_monitors
                    || release_changed
                    || stop_toggled
                    || force_mute != last_force_mute
                    || other_audio != last_other_audio;

                if changed {
                    last_paused = paused;
                    last_reason = reason.clone();
                    last_battery = on_battery;
                    last_fs_monitors = fs_monitors.clone();
                    last_fs_stopped = fullscreen_stopped;
                    last_released.clone_from(&released);
                    last_force_mute = force_mute;
                    last_other_audio = other_audio;
                    if let Ok(mut rt) = inner.runtime.lock() {
                        rt.paused = paused;
                        rt.reason = reason.clone();
                        rt.on_battery = on_battery;
                        rt.fullscreen_monitors = fs_monitors;
                        rt.released_monitors = released;
                        rt.fullscreen_stopped = fullscreen_stopped;
                        rt.force_mute = force_mute;
                        rt.other_audio_active = other_audio;
                    }
                    if stop_toggled || release_changed {
                        if fullscreen_stopped {
                            media::clear_video_cache(&inner);
                        }
                        desktop::request_sync(&app);
                    }
                    desktop::broadcast_runtime(&app, &inner, &desktop);
                }

                if tick % 10 == 0 && desktop::needs_resync(&cached_monitors, &inner, &desktop) {
                    desktop::request_sync(&app);
                }

                // 每 ~2s 校验一次：壁纸窗口必须一直在桌面图标层之下，否则图标会被盖住
                if tick % 10 == 0 {
                    desktop::enforce_z_order(&inner, &desktop);
                }
            }
        })
        .ok();
}

fn tray_menu(app: &AppHandle, labels: &[String; 6]) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "open", &labels[0], true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "pause", &labels[1], true, None::<&str>)?;
    let reapply = MenuItem::with_id(app, "reapply", &labels[2], true, None::<&str>)?;
    let restore = MenuItem::with_id(app, "restore", &labels[3], true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", &labels[4], true, None::<&str>)?;
    Menu::with_items(
        app,
        &[
            &open,
            &PredefinedMenuItem::separator(app)?,
            &toggle,
            &reapply,
            &restore,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )
}

// 只接受受支持的语言，菜单文案与控制面板共享同一份本地词表。
fn ui_labels(locale: &str) -> [String; 6] {
    let keys = [
        "打开控制面板",
        "暂停 / 继续动画",
        "重新应用壁纸",
        "还原桌面壁纸",
        "退出 LumaWall",
        "LumaWall 动态壁纸",
    ];
    let column = match locale {
        "zh-TW" => 0,
        "en" => 1,
        "ja" => 2,
        _ => return keys.map(str::to_owned),
    };
    let messages: serde_json::Value = serde_json::from_str(include_str!("../../src/lib/messages.json"))
        .expect("invalid language catalog");
    keys.map(|key| messages[key][column].as_str().unwrap_or(key).to_owned())
}

#[tauri::command]
async fn set_ui_language(
    app: AppHandle,
    window: tauri::WebviewWindow,
    locale: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Invalid window".into());
    }
    if let Ok(dir) = app.path().app_data_dir() {
        if matches!(locale.as_str(), "zh-CN" | "zh-TW" | "en" | "ja") {
            let _ = std::fs::write(dir.join("tray-locale"), &locale);
        }
    }
    let labels = ui_labels(&locale);
    window.set_title(&labels[5]).map_err(|e| e.to_string())?;
    if let Some(icon) = app.tray_by_id("lumawall-tray") {
        let menu = tray_menu(&app, &labels).map_err(|e| e.to_string())?;
        icon.set_menu(Some(menu)).map_err(|e| e.to_string())?;
        icon.set_tooltip(Some(&labels[5])).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let locale = app.path().app_data_dir().ok()
        .and_then(|dir| std::fs::read_to_string(dir.join("tray-locale")).ok())
        .unwrap_or_default();
    let labels = ui_labels(&locale);
    let menu = tray_menu(app, &labels)?;
    let mut builder = TrayIconBuilder::with_id("lumawall-tray")
        .tooltip(&labels[5])
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                panel::request_open(app);
            }
            "pause" => {
                if let Some(state) = app.try_state::<AppState>() {
                    let inner = state.0.clone();
                    let next = inner
                        .runtime
                        .lock()
                        .map(|r| !r.manual_paused)
                        .unwrap_or(true);
                    if let Ok(mut rt) = inner.runtime.lock() {
                        rt.manual_paused = next;
                        rt.paused = next || rt.reason.is_some();
                    }
                    if let Some(desktop) = app.try_state::<Desktop>() {
                        desktop::broadcast_runtime(app, &inner, &desktop);
                    }
                    let _ = app.emit_to("main", "lw:changed", ());
                }
            }
            "reapply" => {
                if let Some(state) = app.try_state::<AppState>() {
                    if let Ok(mut rt) = state.0.runtime.lock() {
                        rt.desktop_hidden = false;
                    }
                }
                desktop::request_sync(app);
            }
            "restore" => {
                if let Some(state) = app.try_state::<AppState>() {
                    if let Ok(mut rt) = state.0.runtime.lock() {
                        rt.desktop_hidden = true;
                    }
                    let _ = state.0.save();
                }
                desktop::request_sync(app);
                let _ = app.emit_to("main", "lw:changed", ());
            }
            "quit" => {
                if let Some(desktop) = app.try_state::<Desktop>() {
                    desktop::shutdown_all(app, &desktop);
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                panel::request_open(app);
            }
        });

    let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))
        .ok()
        .or_else(|| app.default_window_icon().cloned());
    if let Some(icon) = tray_icon {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(panel::Panel::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|arg| arg == "--hidden") {
                panel::request_open(app);
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .setup(|app| {
            let handle = app.handle().clone();

            // 数据目录
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("无法定位数据目录: {e}"))?;
            let thumbs_dir = data_dir.join("thumbs");
            std::fs::create_dir_all(&thumbs_dir).ok();

            let mut store = store::Store::load(&data_dir);
            let empty = store.data.wallpapers.is_empty();
            if empty {
                store::seed(&mut store);
            }
            let resources = app.path().resource_dir()?;
            let seeded_video = store::seed_video(&mut store.data, &resources);
            let seeded_bh = store::seed_blackhole(&mut store.data, &resources, &thumbs_dir);
            if seeded_video || seeded_bh || empty {
                store.save()?;
            }
            let store_path = store.path.clone();

            let start_hidden_setting = store.data.settings.start_hidden;
            let initial_settings = store.data.settings.clone();

            let inner = Arc::new(Inner {
                store: Mutex::new(store.data),
                save_lock: Mutex::new(()),
                store_path,
                data_dir: data_dir.clone(),
                thumbs_dir,
                media: Mutex::new(media::MediaInfo::default()),
                runtime: Mutex::new(RuntimeInfo::default()),
                video_cache: Mutex::new(HashMap::new()),
                audio_reload_seq: std::sync::atomic::AtomicU64::new(0),
            });

            if let Ok(info) = media::start(inner.clone()) {
                if let Ok(mut m) = inner.media.lock() {
                    *m = info;
                }
            }

            app.manage(AppState(inner.clone()));
            app.manage(Desktop::default());
            app.manage(audio::AudioHub::new(&initial_settings));

            let hidden = start_hidden_setting || std::env::args().any(|a| a == "--hidden");
            // No panel on silent startup unless the tray failed to initialize.
            if tray(&handle).is_err() || !hidden {
                panel::open(&handle)?;
            }

            // 首次应用
            let should_apply = inner
                .store
                .lock()
                .map(|d| d.settings.apply_on_start)
                .unwrap_or(true);
            if should_apply {
                let handle2 = handle.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(900));
                    desktop::request_sync(&handle2);
                });
            }

            desktop::spawn_pointer_loop(handle.clone())?;
            spawn_watchdog(handle.clone());
            audio::spawn_audio_loop(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    panel::hide(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            get_monitors,
            get_payload,
            get_runtime,
            wallpaper_ready,
            get_media,
            get_web_properties,
            import_path,
            import_many,
            add_url,
            add_scene,
            update_wallpaper,
            remove_wallpaper,
            assign,
            assign_all,
            save_thumbnail,
            screensaver::preview_screensaver,
            screensaver::open_system_screensaver,
            preview_desktop_icon_opacity,
            update_settings,
            set_ui_language,
            set_desktop_hidden,
            set_paused,
            reapply,
            reveal_data_dir,
            reveal_wallpaper_source,
            check_update,
            open_external_url,
            quit_app,
            show_panel,
            panel::save_panel_navigation,
            get_audio_devices,
            preview_audio_params,
            set_audio_consumer,
            set_audio_meter_active,
        ])
        .build(tauri::generate_context!())
        .expect("LumaWall 启动失败")
        .run(|app, event| {
            // A tray-only process may legitimately have zero windows.
            if let tauri::RunEvent::ExitRequested { api, code: None, .. } = &event {
                api.prevent_exit();
            }
            if let tauri::RunEvent::Exit = event {
                if let Some(desktop) = app.try_state::<Desktop>() {
                    desktop::shutdown_all(app, &desktop);
                }
            }
        });
}
