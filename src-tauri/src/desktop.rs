//! 每块显示器一个壁纸窗口，并把它挂进 Windows 桌面层（WorkerW / Progman）。

use crate::app::Inner;
use crate::store::{Settings, Wallpaper};
use crate::win32;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Serialize, Clone, Debug, Default)]
pub struct MonitorInfo {
    pub key: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub scale: f64,
    pub primary: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Slot {
    pub label: String,
    pub hwnd: isize,
    pub monitor_key: String,
    pub rect: (i32, i32, i32, i32),
    pub wallpaper_id: Option<String>,
    pub wallpaper_kind: String,
    #[serde(skip)]
    pointer_paused: bool,
    #[serde(skip)]
    last_pointer: Option<(i32, i32)>,
    pub revision: String,
}

#[derive(Default)]
pub struct Desktop {
    pub slots: Mutex<BTreeMap<String, Slot>>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Payload {
    pub monitor: String,
    pub revision: String,
    pub kind: Option<String>,
    pub wallpaper_id: Option<String>,
    pub name: Option<String>,
    pub media: String,
    pub media_url: Option<String>,
    pub web_url: Option<String>,
    pub scene_preset: Option<String>,
    pub scene_params: serde_json::Value,
    pub web_props: serde_json::Value,
    pub fit: String,
    pub muted: bool,
    pub volume: f32,
    pub paused: bool,
    pub reason: Option<String>,
    pub fps: u32,
    pub anti_aliasing: String,
    pub force_mute: bool,
    pub video_load_mode: String,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub thumbnail_hint: Option<String>,
    pub audio_reload_seq: u64,
}

pub(crate) fn encode_path(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn list_monitors(app: &AppHandle) -> Vec<MonitorInfo> {
    let mut monitors = Vec::new();
    let mons = if let Some(w) = app.get_webview_window("main") {
        w.available_monitors().unwrap_or_default()
    } else {
        app.available_monitors().unwrap_or_default()
    };
    let primary_name = app
        .primary_monitor()
        .ok()
        .flatten()
        .and_then(|m| m.name().cloned())
        .unwrap_or_default();

    for (idx, m) in mons.iter().enumerate() {
        let name = m.name().cloned().unwrap_or_else(|| format!("DISPLAY{idx}"));
        let key = if name.trim().is_empty() {
            format!("display-{idx}")
        } else {
            name.to_lowercase()
        };
        let pos = m.position();
        let size = m.size();
        monitors.push(MonitorInfo {
            key: key.clone(),
            name,
            x: pos.x,
            y: pos.y,
            width: size.width as i32,
            height: size.height as i32,
            scale: m.scale_factor(),
            primary: !primary_name.is_empty() && key == primary_name.to_lowercase(),
        });
    }
    if monitors.len() > 1 && !monitors.iter().any(|m| m.primary) {
        if let Some(first) = monitors.first_mut() {
            first.primary = true;
        }
    }
    monitors
}

fn revision_of(wp: &Wallpaper, fps: u32, muted: bool, audio_reload_seq: u64) -> String {
    let reload_tag = if matches!(wp.kind.as_str(), "video" | "web" | "url") {
        audio_reload_seq
    } else {
        0
    };
    let web_props_tag = if wp.kind == "web" {
        serde_json::to_string(&wp.web_props).unwrap_or_default()
    } else {
        String::new()
    };
    format!(
        "{}:{}:{}:{}:{}:{:.3}:{}:{}:{}",
        wp.id,
        wp.updated_at,
        if muted { "m" } else { "u" },
        fps,
        wp.fit,
        wp.volume,
        wp.scene
            .as_ref()
            .map(|s| s.params.to_string())
            .unwrap_or_default(),
        web_props_tag,
        reload_tag,
    )
}

pub fn effective_fps(settings: &Settings, on_battery: bool) -> u32 {
    if on_battery && settings.battery_fps > 0 {
        settings.battery_fps
    } else {
        settings.fps_cap
    }
}

#[allow(clippy::too_many_arguments)]
pub fn build_payload(
    inner: &Arc<Inner>,
    m: &MonitorInfo,
    wp: &Wallpaper,
    settings: &Settings,
    paused: bool,
    reason: Option<String>,
    on_battery: bool,
    force_mute: bool,
) -> Payload {
    let base = inner.media_base();
    let muted = settings.mute_all || !wp.audio;
    let fps = effective_fps(settings, on_battery);
    let audio_reload_seq = inner.audio_reload_seq.load(Ordering::Relaxed);
    let mut p = Payload {
        monitor: m.key.clone(),
        revision: revision_of(wp, fps, muted, audio_reload_seq),
        kind: Some(wp.kind.clone()),
        wallpaper_id: Some(wp.id.clone()),
        name: Some(wp.name.clone()),
        media: base.clone(),
        media_url: None,
        web_url: None,
        scene_preset: None,
        scene_params: serde_json::Value::Null,
        web_props: serde_json::Value::Null,
        fit: wp.fit.clone(),
        muted,
        volume: wp.volume,
        paused,
        reason,
        fps,
        anti_aliasing: settings.anti_aliasing.clone(),
        force_mute,
        video_load_mode: settings.video_load_mode.clone(),
        width: m.width as u32,
        height: m.height as u32,
        scale: m.scale,
        thumbnail_hint: None,
        audio_reload_seq: if matches!(wp.kind.as_str(), "video" | "web" | "url") {
            audio_reload_seq
        } else {
            0
        },
    };

    match wp.kind.as_str() {
        "video" | "image" => {
            p.media_url = Some(format!("{base}/m/{}", encode_path(&wp.id)));
        }
        "web" => {
            let rel = wp
                .web_root
                .as_ref()
                .and_then(|root| Path::new(&wp.source).strip_prefix(root).ok())
                .map(|x| x.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            let rel = if rel.is_empty() {
                "index.html".to_string()
            } else {
                rel
            };
            p.web_url = Some(format!(
                "{base}/w/{}/{}",
                encode_path(&wp.id),
                encode_path(&rel)
            ));
            p.web_props = crate::we::build_we_props_payload(wp);
        }
        "url" => {
            p.web_url = Some(wp.source.clone());
        }
        "scene" => {
            let cfg = wp.scene.clone().unwrap_or_default();
            p.scene_preset = Some(if cfg.preset.is_empty() {
                wp.source.clone()
            } else {
                cfg.preset
            });
            p.scene_params = cfg.params;
        }
        _ => {}
    }
    if wp.has_preview {
        p.thumbnail_hint = Some(format!(
            "{base}/t/{}?v={}",
            encode_path(&wp.id),
            wp.updated_at
        ));
    }
    p
}

fn create_window(
    app: &AppHandle,
    inner: &Arc<Inner>,
    m: &MonitorInfo,
    label: &str,
) -> Option<isize> {
    let url = format!(
        "index.html?view=wallpaper&monitor={}",
        encode_path(&m.key)
    );
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()))
        .title("LumaWall Wallpaper")
        .decorations(false)
        .skip_taskbar(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .closable(false)
        .shadow(false)
        .focused(false)
        .visible(false)
        .transparent(false)
        .inner_size(
            (m.width as f64 / m.scale.max(0.1)).max(64.0),
            (m.height as f64 / m.scale.max(0.1)).max(64.0),
        )
        .background_color(tauri::window::Color(8, 8, 15, 255));

    let win = match builder.build() {
        Ok(w) => w,
        Err(e) => {
            inner.set_error(format!("创建壁纸窗口失败: {e}"));
            return None;
        }
    };

    let hwnd = match win.hwnd() {
        Ok(h) => h.0 as isize,
        Err(e) => {
            inner.set_error(format!("取窗口句柄失败: {e}"));
            let _ = win.destroy();
            return None;
        }
    };

    match win32::attach_to_desktop(hwnd, m.x, m.y, m.width, m.height) {
        Ok(()) => {
            inner.clear_error();
            Some(hwnd)
        }
        Err(e) => {
            inner.set_error(format!("嵌入桌面失败: {e}"));
            let _ = win32::detach_and_hide(hwnd);
            let _ = win.destroy();
            None
        }
    }
}

fn destroy_window(app: &AppHandle, label: &str, hwnd: isize) -> Option<isize> {
    if let Some(hub) = app.try_state::<crate::audio::AudioHub>() {
        hub.remove_consumer(label);
    }
    let detached_parent = if hwnd != 0 {
        win32::detach_and_hide(hwnd)
    } else {
        None
    };
    if let Some(w) = app.get_webview_window(label) {
        let parent_from_win = if detached_parent.is_none() {
            w.hwnd()
                .ok()
                .and_then(|h| win32::detach_and_hide(h.0 as isize))
        } else {
            None
        };
        let _ = w.destroy();
        return detached_parent.or(parent_from_win);
    }
    detached_parent
}

/// 同步实际壁纸窗口状态，使其与「壁纸库 + 分配 + 设置」一致
pub fn sync_now(app: &AppHandle, inner: &Arc<Inner>, desktop: &Desktop) {
    // 先清掉上一轮可能残留的孤儿窗口，避免干扰桌面层级判断
    cleanup_orphans(desktop);
    let monitors = list_monitors(app);
    if monitors.is_empty() {
        inner.set_error("没有检测到显示器");
        return;
    }

    // 统一锁顺序：先完整读取 store 与 runtime 快照并释放锁，再操作 desktop.slots，杜绝潜在死锁
    let (mut assignments, settings, wallpaper_map) = {
        let data = match inner.store.lock() {
            Ok(d) => d,
            Err(_) => return,
        };
        let map: BTreeMap<String, Wallpaper> = data
            .wallpapers
            .iter()
            .map(|w| (w.id.clone(), w.clone()))
            .collect();
        (data.assignments.clone(), data.settings.clone(), map)
    };

    let (hidden, fullscreen_stopped, paused, reason, on_battery, force_mute, fs_monitors) = inner
        .runtime
        .lock()
        .map(|r| {
            for key in &r.released_monitors {
                assignments.remove(key);
            }
            (
                r.desktop_hidden,
                r.fullscreen_stopped,
                r.paused,
                r.reason.clone(),
                r.on_battery,
                r.force_mute,
                r.fullscreen_monitors.clone(),
            )
        })
        .unwrap_or((false, false, false, None, false, false, Vec::new()));

    let suppress_windows = hidden || fullscreen_stopped;

    let mut slots = match desktop.slots.lock() {
        Ok(s) => s,
        Err(_) => return,
    };

    let mut wanted_labels: Vec<String> = Vec::new();
    let mut detached_parents: Vec<isize> = Vec::new();
    let mut applied: u32 = 0;
    let fps = effective_fps(&settings, on_battery);
    let audio_reload_seq = inner.audio_reload_seq.load(Ordering::Relaxed);

    for (idx, m) in monitors.iter().enumerate() {
        let label = format!("lw-wall-{idx}");
        let assigned_id = if suppress_windows {
            None
        } else {
            assignments.get(&m.key).cloned()
        };
        let wallpaper = assigned_id
            .as_ref()
            .and_then(|id| wallpaper_map.get(id).cloned());

        let Some(wp) = wallpaper else {
            if let Some(old) = slots.remove(&label) {
                if let Some(p) = destroy_window(app, &label, old.hwnd) {
                    if !detached_parents.contains(&p) {
                        detached_parents.push(p);
                    }
                }
            }
            continue;
        };

        wanted_labels.push(label.clone());
        applied += 1;
        let rect = (m.x, m.y, m.width, m.height);
        let revision = revision_of(&wp, fps, settings.mute_all || !wp.audio, audio_reload_seq);
        let mon_paused = paused
            || (settings.pause_per_display()
                && fs_monitors.contains(&m.key));
        let payload = build_payload(
            inner,
            m,
            &wp,
            &settings,
            mon_paused,
            reason.clone(),
            on_battery,
            force_mute,
        );

        match slots.get_mut(&label) {
            Some(slot) if slot.hwnd != 0 && win32::is_attached(slot.hwnd) => {
                let rect_changed = slot.rect != rect;
                if rect_changed || !win32::desktop_parent_alive(slot.hwnd) {
                    let _ = win32::attach_to_desktop(slot.hwnd, m.x, m.y, m.width, m.height);
                } else {
                    // 让桌面重绘/Explorer 重排后，壁纸仍保持在图标层之下
                    win32::ensure_below_icons(slot.hwnd);
                }
                slot.rect = rect;
                slot.monitor_key = m.key.clone();
                slot.wallpaper_id = Some(wp.id.clone());
                slot.wallpaper_kind = wp.kind.clone();
                let changed = slot.revision != revision || (rect_changed && wp.kind == "scene");
                slot.pointer_paused = mon_paused;
                if changed || rect_changed || mon_paused {
                    slot.last_pointer = None;
                }
                slot.revision = revision;
                if changed {
                    let _ = app.emit_to(&label, "lw:payload", payload);
                }
            }
            _ => {
                // 旧窗口没了（Explorer 重启 / 首次创建）→ 重建
                let had_old = if let Some(old) = slots.remove(&label) {
                    destroy_window(app, &label, old.hwnd);
                    true
                } else if app.get_webview_window(&label).is_some() {
                    destroy_window(app, &label, 0);
                    true
                } else {
                    false
                };
                if had_old {
                    std::thread::sleep(std::time::Duration::from_millis(120));
                }
                match create_window(app, inner, m, &label) {
                    Some(hwnd) => {
                        // 页面 ready 后由前端回调显示；这里再挂一个 4 秒兜底
                        schedule_show_fallback(app, label.clone());
                        slots.insert(
                            label.clone(),
                            Slot {
                                label: label.clone(),
                                hwnd,
                                monitor_key: m.key.clone(),
                                rect,
                                wallpaper_id: Some(wp.id.clone()),
                                wallpaper_kind: wp.kind.clone(),
                                pointer_paused: mon_paused,
                                last_pointer: None,
                                revision,
                            },
                        );
                    }
                    None => {
                        applied -= 1;
                    }
                }
            }
        }
    }

    // 多余的窗口（显示器数量减少）
    let stale: Vec<String> = slots
        .keys()
        .filter(|k| !wanted_labels.contains(k))
        .cloned()
        .collect();
    for label in stale {
        if let Some(old) = slots.remove(&label) {
            if let Some(p) = destroy_window(app, &label, old.hwnd) {
                if !detached_parents.contains(&p) {
                    detached_parents.push(p);
                }
            }
        }
    }

    drop(slots);

    // 若移除了窗口（如还原桌面、取消分配或全屏停止释放内存），仅重绘背景 WorkerW 层，不触碰图标层
    if !detached_parents.is_empty() {
        win32::repaint_wallpaper_layers(&detached_parents);
    }

    if hidden {
        win32::restore_desktop_icon_opacity();
    } else if !fullscreen_stopped {
        win32::set_desktop_icon_opacity(settings.desktop_icon_opacity);
    }

    if let Ok(mut rt) = inner.runtime.lock() {
        rt.applied = applied;
        rt.fps_cap = fps;
        rt.worker = win32::ensure_wallpaper_parent()
            .ok()
            .map(|h| format!("0x{h:x}"));
    }
}

/// 把暂停 / 静音 / 抗锯齿 / 电量等运行状态按显示器精确推给壁纸窗口
pub fn broadcast_runtime(app: &AppHandle, inner: &Arc<Inner>, desktop: &Desktop) {
    let (settings, rt) = {
        let settings = inner
            .store
            .lock()
            .map(|d| d.settings.clone())
            .unwrap_or_default();
        let rt = match inner.runtime.lock() {
            Ok(r) => r.clone(),
            Err(_) => return,
        };
        (settings, rt)
    };
    let fps = effective_fps(&settings, rt.on_battery);
    let per_monitor_fs = settings.pause_per_display();
    let slot_list: Vec<_> = desktop
        .slots
        .lock()
        .map(|mut slots| {
            slots
                .values_mut()
                .map(|slot| {
                    let fs_hit =
                        per_monitor_fs && rt.fullscreen_monitors.contains(&slot.monitor_key);
                    slot.pointer_paused = rt.paused || fs_hit;
                    if slot.pointer_paused {
                        slot.last_pointer = None;
                    }
                    (slot.label.clone(), fs_hit, slot.pointer_paused)
                })
                .collect()
        })
        .unwrap_or_default();

    for (label, fs_hit, slot_paused) in slot_list {
        let slot_reason = if rt.paused {
            rt.reason.clone()
        } else if fs_hit {
            Some("fullscreen".into())
        } else {
            None
        };
        let value = serde_json::json!({
            "paused": slot_paused,
            "reason": slot_reason,
            "forceMute": rt.force_mute,
            "onBattery": rt.on_battery,
            "fps": fps,
            "antiAliasing": settings.anti_aliasing,
            "videoLoadMode": settings.video_load_mode,
        });
        let _ = app.emit_to(&label, "lw:runtime", value);
    }

    let main_value = serde_json::json!({
        "paused": rt.paused,
        "reason": rt.reason,
        "forceMute": rt.force_mute,
        "onBattery": rt.on_battery,
        "fps": fps,
        "fullscreenStopped": rt.fullscreen_stopped,
        "fullscreenMonitors": rt.fullscreen_monitors,
        "otherAudioActive": rt.other_audio_active,
        "antiAliasing": settings.anti_aliasing,
        "videoLoadMode": settings.video_load_mode,
    });
    let _ = app.emit_to("main", "lw:runtime", main_value);
}

// 本地网页仅接收自己屏幕内的坐标。内置场景保留原来的边缘钳制范围。
fn pointer_position(
    kind: &str,
    (x, y, w, h): (i32, i32, i32, i32),
    (cx, cy): (i32, i32),
) -> Option<(f64, f64)> {
    if w <= 0 || h <= 0 {
        return None;
    }
    let nx = (cx - x) as f64 / w as f64;
    let ny = (cy - y) as f64 / h as f64;
    match kind {
        "web" if (0.0..1.0).contains(&nx) && (0.0..1.0).contains(&ny) => Some((nx, ny)),
        "scene" if (-0.5..=1.5).contains(&nx) && (-0.5..=1.5).contains(&ny) => {
            Some((nx.clamp(0.0, 1.0), ny.clamp(0.0, 1.0)))
        }
        _ => None,
    }
}

fn clamped_position((x, y, w, h): (i32, i32, i32, i32), (cx, cy): (i32, i32)) -> Option<(f64, f64)> {
    if w <= 0 || h <= 0 {
        return None;
    }
    let nx = ((cx - x) as f64 / w as f64).clamp(0.0, 1.0);
    let ny = ((cy - y) as f64 / h as f64).clamp(0.0, 1.0);
    Some((nx, ny))
}

#[derive(Debug, PartialEq)]
enum DesktopPointerEvent {
    Down { label: String, x: f64, y: f64 },
    Up { label: String, x: f64, y: f64, click: bool },
}

struct ActivePress {
    start: (i32, i32),
    label: String,
    revision: String,
    dragged: bool,
}

#[derive(Default)]
struct DesktopPointerState {
    down: bool,
    press: Option<ActivePress>,
}

impl DesktopPointerState {
    fn active_drag_label(&self) -> Option<&str> {
        self.press.as_ref().map(|p| p.label.as_str())
    }

    fn sample(
        &mut self,
        down: bool,
        pos: (i32, i32),
        desktop: &Desktop,
        background: impl FnOnce((i32, i32)) -> bool,
    ) -> Option<DesktopPointerEvent> {
        if let Some(press) = &mut self.press {
            if press.start.0.abs_diff(pos.0) > 4 || press.start.1.abs_diff(pos.1) > 4 {
                press.dragged = true;
            }
        }
        if self.down == down {
            return None;
        }
        self.down = down;
        if down {
            let (label, revision, (x, y)) = {
                let slots = desktop.slots.lock().ok()?;
                slots.values().find_map(|slot| {
                    if slot.pointer_paused || slot.wallpaper_kind != "web" {
                        return None;
                    }
                    let pt = pointer_position("web", slot.rect, pos)?;
                    Some((slot.label.clone(), slot.revision.clone(), pt))
                })?
            };
            if !background(pos) {
                return None;
            }
            self.press = Some(ActivePress {
                start: pos,
                label: label.clone(),
                revision,
                dragged: false,
            });
            return Some(DesktopPointerEvent::Down { label, x, y });
        }

        let press = self.press.take()?;
        let (rect, valid) = {
            let slots = desktop.slots.lock().ok()?;
            let Some(slot) = slots.get(&press.label) else {
                return None;
            };
            let ok = !slot.pointer_paused
                && slot.wallpaper_kind == "web"
                && slot.revision == press.revision;
            (slot.rect, ok)
        };
        if !valid {
            return None;
        }
        let (x, y) = clamped_position(rect, pos)?;
        let click =
            !press.dragged && pointer_position("web", rect, pos).is_some() && background(pos);
        Some(DesktopPointerEvent::Up {
            label: press.label,
            x,
            y,
            click,
        })
    }
}

pub fn spawn_pointer_loop(app: AppHandle) -> std::io::Result<()> {
    let wheel_rx = win32::start_wheel_hook();
    std::thread::Builder::new()
        .name("lumawall-pointer".into())
        .spawn(move || {
            win32::init_com_multithreaded();
            let mut pointer_state = DesktopPointerState {
                down: true,
                press: None,
            };
            let desktop = app.state::<Desktop>();
            let mut targets = Vec::new();
            loop {
                let mut active = false;
                let mut web_cursor = None;
                let drag_label = pointer_state.active_drag_label().map(str::to_owned);
                if let Ok(mut slots) = desktop.slots.lock() {
                    let mut cursor = None;
                    for slot in slots.values_mut() {
                        if slot.pointer_paused
                            || !matches!(slot.wallpaper_kind.as_str(), "scene" | "web")
                        {
                            continue;
                        }
                        active = true;
                        let Some(pos) = *cursor.get_or_insert_with(win32::cursor_pos) else {
                            break;
                        };
                        if slot.wallpaper_kind == "web" {
                            web_cursor = Some(pos);
                        }
                        let dragging_this = drag_label.as_deref() == Some(slot.label.as_str());
                        if slot.last_pointer == Some(pos) && !dragging_this {
                            continue;
                        }
                        if slot.last_pointer != Some(pos) {
                            slot.last_pointer = Some(pos);
                            let pt = if dragging_this && slot.wallpaper_kind == "web" {
                                clamped_position(slot.rect, pos)
                            } else {
                                pointer_position(&slot.wallpaper_kind, slot.rect, pos)
                            };
                            if let Some((x, y)) = pt {
                                targets.push((
                                    slot.label.clone(),
                                    x,
                                    y,
                                    if dragging_this { 1 } else { 0 },
                                ));
                            }
                        }
                    }
                }
                win32::set_wheel_hook_active(web_cursor.is_some());
                for (label, x, y, buttons) in targets.drain(..) {
                    let _ = app.emit_to(
                        &label,
                        "lw:pointer",
                        serde_json::json!({ "x": x, "y": y, "buttons": buttons }),
                    );
                }
                if let Some(pos) = web_cursor {
                    if let Some(ev) = pointer_state.sample(
                        win32::left_down(),
                        pos,
                        &desktop,
                        win32::desktop_background,
                    ) {
                        match ev {
                            DesktopPointerEvent::Down { label, x, y } => {
                                let _ = app.emit_to(
                                    &label,
                                    "lw:pointerdown",
                                    serde_json::json!({ "x": x, "y": y }),
                                );
                            }
                            DesktopPointerEvent::Up { label, x, y, click } => {
                                let _ = app.emit_to(
                                    &label,
                                    "lw:pointerup",
                                    serde_json::json!({ "x": x, "y": y, "click": click }),
                                );
                            }
                        }
                    }
                } else {
                    pointer_state = DesktopPointerState {
                        down: true,
                        press: None,
                    };
                }
                if let Some(rx) = &wheel_rx {
                    let mut wheel_v: i32 = 0;
                    let mut wheel_h: i32 = 0;
                    let mut wheel_pos: Option<(i32, i32)> = None;
                    while let Ok(w) = rx.try_recv() {
                        wheel_pos = Some((w.x, w.y));
                        if w.horizontal {
                            wheel_h = wheel_h.saturating_add(w.delta);
                        } else {
                            wheel_v = wheel_v.saturating_add(w.delta);
                        }
                    }
                    if (wheel_v != 0 || wheel_h != 0) && !win32::ctrl_down() {
                        if let Some((wx, wy)) = wheel_pos {
                            let hit = desktop.slots.lock().ok().and_then(|slots| {
                                slots.values().find_map(|slot| {
                                    if slot.pointer_paused || slot.wallpaper_kind != "web" {
                                        return None;
                                    }
                                    let pt = pointer_position("web", slot.rect, (wx, wy))?;
                                    Some((slot.label.clone(), pt))
                                })
                            });
                            if let Some((label, (nx, ny))) = hit {
                                if win32::desktop_background((wx, wy)) {
                                    let dy = -(wheel_v as f64) / 120.0 * 100.0;
                                    let dx = (wheel_h as f64) / 120.0 * 100.0;
                                    let _ = app.emit_to(
                                        &label,
                                        "lw:wheel",
                                        serde_json::json!({ "x": nx, "y": ny, "deltaX": dx, "deltaY": dy }),
                                    );
                                }
                            }
                        }
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(if active {
                    16
                } else {
                    200
                }));
            }
        })?;
    Ok(())
}

#[cfg(test)]
mod pointer_tests {
    use super::{
        clamped_position, pointer_position, Desktop, DesktopPointerEvent, DesktopPointerState, Slot,
    };

    #[test]
    fn pointer_handles_click_drag_and_edge_clamp() {
        let desktop = Desktop::default();
        desktop.slots.lock().unwrap().insert(
            "screen".into(),
            Slot {
                label: "screen".into(),
                hwnd: 1,
                monitor_key: "screen".into(),
                rect: (0, 0, 100, 100),
                wallpaper_id: Some("test".into()),
                wallpaper_kind: "web".into(),
                revision: "1".into(),
                pointer_paused: false,
                last_pointer: None,
            },
        );
        let mut st = DesktopPointerState::default();

        // 原地按下与抬起 -> Down + Up(click: true)
        assert_eq!(
            st.sample(true, (20, 50), &desktop, |_| true),
            Some(DesktopPointerEvent::Down {
                label: "screen".into(),
                x: 0.2,
                y: 0.5,
            })
        );
        assert_eq!(st.active_drag_label(), Some("screen"));
        assert_eq!(
            st.sample(false, (20, 50), &desktop, |_| true),
            Some(DesktopPointerEvent::Up {
                label: "screen".into(),
                x: 0.2,
                y: 0.5,
                click: true,
            })
        );
        assert_eq!(st.active_drag_label(), None);

        // 非桌面背景按下 -> 忽略
        assert_eq!(st.sample(true, (20, 50), &desktop, |_| false), None);
        assert_eq!(st.sample(false, (20, 50), &desktop, |_| true), None);

        // 拖动超过 4px 且拖出图标/边缘 -> Up(click: false) 仍发送以结束拖动
        assert!(matches!(
            st.sample(true, (20, 50), &desktop, |_| true),
            Some(DesktopPointerEvent::Down { .. })
        ));
        assert_eq!(st.sample(true, (120, 50), &desktop, |_| true), None);
        assert_eq!(
            st.sample(false, (120, 50), &desktop, |_| false),
            Some(DesktopPointerEvent::Up {
                label: "screen".into(),
                x: 1.0,
                y: 0.5,
                click: false,
            })
        );

        // 原地按下但移到图标上松开 -> click: false
        assert!(matches!(
            st.sample(true, (20, 50), &desktop, |_| true),
            Some(DesktopPointerEvent::Down { .. })
        ));
        assert_eq!(
            st.sample(false, (20, 50), &desktop, |_| false),
            Some(DesktopPointerEvent::Up {
                label: "screen".into(),
                x: 0.2,
                y: 0.5,
                click: false,
            })
        );

        // revision 变化 -> 取消抬起事件
        assert!(matches!(
            st.sample(true, (20, 50), &desktop, |_| true),
            Some(DesktopPointerEvent::Down { .. })
        ));
        desktop
            .slots
            .lock()
            .unwrap()
            .get_mut("screen")
            .unwrap()
            .revision = "2".into();
        assert_eq!(st.sample(false, (20, 50), &desktop, |_| true), None);
        assert_eq!(clamped_position((0, 0, 100, 100), (-10, 150)), Some((0.0, 1.0)));
    }

    #[test]
    fn local_web_monitor_bounds() {
        let rect = (-1920, 100, 1920, 1080);
        assert_eq!(pointer_position("web", rect, (-960, 640)), Some((0.5, 0.5)));
        assert_eq!(
            pointer_position("web", rect, (-1920, 100)),
            Some((0.0, 0.0))
        );
        assert_eq!(pointer_position("web", rect, (0, 640)), None);
        assert_eq!(pointer_position("web", rect, (-1, 1180)), None);
        assert_eq!(pointer_position("url", rect, (-960, 640)), None);
        assert_eq!(pointer_position("scene", rect, (1, 640)), Some((1.0, 0.5)));
    }
}

/// 壁纸页面画出第一帧后回调：此时才真正显示窗口，避免创建瞬间的白屏闪烁。
pub fn mark_ready(app: &AppHandle, label: &str) {
    let label = label.to_string();
    let app2 = app.clone();
    std::thread::spawn(move || {
        let found = app2.try_state::<Desktop>().and_then(|d| {
            d.slots.lock().ok().and_then(|mut s| {
                s.get_mut(&label).map(|v| {
                    v.last_pointer = None;
                    (v.hwnd, v.rect)
                })
            })
        });
        if let Some((hwnd, (x, y, w, h))) = found {
            win32::show_child(hwnd, x, y, w, h);
        }
    });
}

/// 兜底：创建一段时间后仍未收到 ready 也要显示（避免页面异常时永久黑屏）
pub fn schedule_show_fallback(app: &AppHandle, label: String) {
    let app2 = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(4));
        let slot = app2.try_state::<Desktop>().and_then(|d| {
            d.slots
                .lock()
                .ok()
                .and_then(|s| s.get(&label).map(|v| (v.hwnd, v.rect)))
        });
        if let Some((hwnd, (x, y, w, h))) = slot {
            if !win32::is_window_visible(hwnd) {
                win32::show_child(hwnd, x, y, w, h);
            }
        }
    });
}

/// 清理孤儿窗口：本进程创建、已挂到桌面层，但不在 slots 里的残留窗口。
pub fn cleanup_orphans(desktop: &Desktop) {
    let owned: Vec<isize> = desktop
        .slots
        .lock()
        .map(|s| s.values().map(|v| v.hwnd).collect())
        .unwrap_or_default();
    for hwnd in win32::own_desktop_children() {
        if !owned.contains(&hwnd) {
            win32::destroy_window(hwnd);
        }
    }
}

pub fn needs_resync(monitors: &[MonitorInfo], inner: &Arc<Inner>, desktop: &Desktop) -> bool {
    let (assignments, suppress) = {
        let data = match inner.store.lock() {
            Ok(d) => d,
            Err(_) => return false,
        };
        let mut assignments = data.assignments.clone();
        let suppress = inner
            .runtime
            .lock()
            .map(|r| {
                for key in &r.released_monitors {
                    assignments.remove(key);
                }
                r.desktop_hidden || r.fullscreen_stopped
            })
            .unwrap_or(false);
        (assignments, suppress)
    };
    let slots = match desktop.slots.lock() {
        Ok(s) => s,
        Err(_) => return false,
    };
    if suppress {
        return !slots.is_empty();
    }
    for (idx, m) in monitors.iter().enumerate() {
        let label = format!("lw-wall-{idx}");
        let assigned = assignments.get(&m.key).cloned();
        match slots.get(&label) {
            None => {
                if assigned.is_some() {
                    return true;
                }
            }
            Some(slot) => {
                if assigned.is_none() || slot.hwnd == 0 || !win32::is_attached(slot.hwnd) {
                    return true;
                }
                if slot.rect != (m.x, m.y, m.width, m.height) {
                    return true;
                }
                if slot.wallpaper_id != assigned {
                    return true;
                }
            }
        }
    }
    slots.keys().any(|k| {
        k.strip_prefix("lw-wall-")
            .and_then(|s| s.parse::<usize>().ok())
            .map(|i| i >= monitors.len())
            .unwrap_or(false)
    })
}

/// 幂等退出清理：同步隐藏并把所有壁纸窗口从 WorkerW 脱离后再销毁，
/// 且仅重绘壁纸背景层 WorkerW（绝不触发 SHELLDLL_DefView / SysListView32 重绘，
/// 彻底避免退出后桌面整理软件的图标布局被刷乱）。
pub fn shutdown_all(app: &AppHandle, desktop: &Desktop) {
    win32::stop_wheel_hook();
    let items: Vec<(String, isize)> = desktop
        .slots
        .lock()
        .map(|mut s| {
            let drained: Vec<(String, isize)> = s
                .iter()
                .map(|(k, v)| (k.clone(), v.hwnd))
                .collect();
            s.clear();
            drained
        })
        .unwrap_or_default();

    let mut parents: Vec<isize> = Vec::new();
    for (label, hwnd) in &items {
        if let Some(p) = destroy_window(app, label, *hwnd) {
            if !parents.contains(&p) {
                parents.push(p);
            }
        }
    }

    // 同步清理可能残留的本进程桌面子窗口
    for hwnd in win32::own_desktop_children() {
        if let Some(p) = win32::detach_and_hide(hwnd) {
            if !parents.contains(&p) {
                parents.push(p);
            }
        }
        win32::destroy_window(hwnd);
    }

    if !parents.is_empty() {
        win32::repaint_wallpaper_layers(&parents);
    } else if !items.is_empty() {
        win32::repaint_desktop();
    }

    // 退出时始终恢复桌面图标 100% 不透明并释放内存视频缓存
    win32::restore_desktop_icon_opacity();
    if let Some(hub) = app.try_state::<crate::audio::AudioHub>() {
        hub.clear_consumers();
    }
    if let Some(state) = app.try_state::<crate::AppState>() {
        crate::media::clear_video_cache(&state.0);
    }
}

/// 周期性校验所有壁纸窗口都在图标层之下（Explorer 重排、主题切换时兜底）
pub fn enforce_z_order(inner: &Arc<Inner>, desktop: &Desktop) {
    let hwnds: Vec<isize> = desktop
        .slots
        .lock()
        .map(|s| s.values().map(|v| v.hwnd).collect())
        .unwrap_or_default();
    if hwnds.is_empty() {
        return;
    }
    for hwnd in &hwnds {
        win32::ensure_below_icons(*hwnd);
    }

    // 副屏（125%/150% 缩放）上子窗口尺寸会被 DPI 折算，周期性实测纠偏
    let slots: Vec<(isize, i32, i32, i32, i32)> = desktop
        .slots
        .lock()
        .map(|s| {
            s.values()
                .map(|v| (v.hwnd, v.rect.0, v.rect.1, v.rect.2, v.rect.3))
                .collect()
        })
        .unwrap_or_default();
    for (hwnd, x, y, w, h) in slots {
        win32::fit_window_rect(hwnd, x, y, w, h);
    }
    let _ = inner;
}

/// 合并高频 sync 请求：同一时间最多跑一个同步线程，避免滑块拖动产生线程风暴
pub fn request_sync(app: &AppHandle) {
    static SYNC_RUNNING: AtomicBool = AtomicBool::new(false);
    static SYNC_DIRTY: AtomicBool = AtomicBool::new(false);

    SYNC_DIRTY.store(true, Ordering::SeqCst);
    if SYNC_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    let app2 = app.clone();
    if std::thread::Builder::new()
        .name("lumawall-sync".into())
        .spawn(move || loop {
            SYNC_DIRTY.store(false, Ordering::SeqCst);
            let inner = app2.state::<crate::AppState>().0.clone();
            if let Some(desktop) = app2.try_state::<Desktop>() {
                sync_now(&app2, &inner, &desktop);
                let _ = app2.emit_to("main", "lw:applied", ());
            }
            if !SYNC_DIRTY.swap(false, Ordering::SeqCst) {
                SYNC_RUNNING.store(false, Ordering::SeqCst);
                if SYNC_DIRTY.load(Ordering::SeqCst)
                    && SYNC_RUNNING
                        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
                {
                    continue;
                }
                break;
            }
        })
        .is_err()
    {
        SYNC_RUNNING.store(false, Ordering::SeqCst);
    }
}
