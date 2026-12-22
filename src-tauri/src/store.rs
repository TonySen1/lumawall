//! 壁纸库与设置持久化（JSON 单文件，原子写入）。

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn short_id(prefix: &str) -> String {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let t = now_ms() as u64;
    let mixed = (t ^ seq.wrapping_mul(0x517C_C1B7_2722_0A95))
        .wrapping_mul(0x9E37_79B9_7F4A_7C15)
        >> 32;
    format!("{}-{:x}{:04x}", prefix, t & 0xFFFFF, (mixed ^ seq) & 0xFFFF)
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct SceneConfig {
    pub preset: String,
    #[serde(default)]
    pub params: serde_json::Value,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Wallpaper {
    pub id: String,
    pub name: String,
    /// video | web | scene | image
    pub kind: String,
    /// video/image: 绝对路径；web: 入口 html 绝对路径；url: 远程地址；scene: 预设 id
    #[serde(default)]
    pub source: String,
    /// web 类型允许访问的根目录（防止第三方网页读取任意本地文件）
    #[serde(default)]
    pub web_root: Option<String>,
    #[serde(default)]
    pub scene: Option<SceneConfig>,
    /// cover | contain | stretch
    #[serde(default = "default_fit")]
    pub fit: String,
    #[serde(default)]
    pub volume: f32,
    #[serde(default)]
    pub audio: bool,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub accent: Option<String>,
    #[serde(default)]
    pub has_preview: bool,
    /// 源文件丢失（外部删除）
    #[serde(default)]
    pub missing: bool,
    /// Wallpaper Engine 网页壁纸用户属性覆盖（key -> value）
    #[serde(default)]
    pub web_props: serde_json::Map<String, serde_json::Value>,
}

fn default_saver_minutes() -> u32 {
    5
}

fn default_fit() -> String {
    "cover".into()
}

fn default_anti_aliasing() -> String {
    "none".into()
}
fn default_icon_opacity() -> u8 {
    100
}
fn default_fullscreen_action() -> String {
    "pause_all".into()
}
fn default_fullscreen_audio_action() -> String {
    "mute".into()
}
fn default_other_audio_action() -> String {
    "keep".into()
}
fn default_video_load_mode() -> String {
    "disk".into()
}
fn default_theme_mode() -> String {
    "dark".into()
}
fn default_theme_follow_video() -> bool {
    false
}
fn default_audio_input_device() -> String {
    String::new()
}
fn default_audio_recording_volume() -> u16 {
    100
}
fn default_audio_recording_threshold() -> u8 {
    0
}
fn default_audio_reload_on_device_change() -> bool {
    true
}
pub const DEFAULT_UPDATE_URL: &str = "https://github.com/TonySen1/lumawall";
fn default_update_url() -> String {
    DEFAULT_UPDATE_URL.into()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Settings {
    #[serde(default)]
    pub screensaver_enabled: bool,
    #[serde(default = "default_saver_minutes")]
    pub screensaver_minutes: u32,
    #[serde(default)]
    pub screensaver_source: String,
    pub autostart: bool,
    pub pause_on_fullscreen: bool,
    pub pause_on_battery: bool,
    pub pause_on_maximized: bool,
    pub mute_all: bool,
    /// 0 = 不限制
    pub fps_cap: u32,
    pub battery_fps: u32,
    pub apply_on_start: bool,
    pub start_hidden: bool,
    /// 抗锯齿：none | msaa2 | msaa4 | msaa8
    #[serde(default = "default_anti_aliasing")]
    pub anti_aliasing: String,
    /// 桌面图标不透明度：0..=100
    #[serde(default = "default_icon_opacity")]
    pub desktop_icon_opacity: u8,
    /// 其他应用程序全屏时（画面行为）：keep | pause_per_monitor | smart | pause_all | stop
    #[serde(default = "default_fullscreen_action")]
    pub fullscreen_action: String,
    /// 其他应用程序全屏时（音频行为）：mute | keep | pause
    #[serde(default = "default_fullscreen_audio_action")]
    pub fullscreen_audio_action: String,
    /// 其他应用程序播放音频时：mute | keep | pause
    #[serde(default = "default_other_audio_action")]
    pub other_audio_action: String,
    /// 视频加载方式：disk | memory
    #[serde(default = "default_video_load_mode")]
    pub video_load_mode: String,
    /// 界面主题：dark | light
    #[serde(default = "default_theme_mode")]
    pub theme_mode: String,
    /// 是否跟随当前视频壁纸主色调
    #[serde(default = "default_theme_follow_video")]
    pub theme_follow_video: bool,
    /// 更新源地址（GitHub 仓库 owner/repo、Release URL 或 Tauri latest.json 链接）
    #[serde(default = "default_update_url")]
    pub update_url: String,
    /// 音频输入设备 ID（空字符串表示系统默认输出设备的回环录制）
    #[serde(default = "default_audio_input_device")]
    pub audio_input_device: String,
    /// 录音音量（0..=200，默认 100）
    #[serde(default = "default_audio_recording_volume")]
    pub audio_recording_volume: u16,
    /// 录音阈值（0..=100，默认 0）
    #[serde(default = "default_audio_recording_threshold")]
    pub audio_recording_threshold: u8,
    /// 更改系统默认输出设备时自动重新加载壁纸音频
    #[serde(default = "default_audio_reload_on_device_change")]
    pub audio_reload_on_device_change: bool,
}

impl Settings {
    pub fn pause_per_display(&self) -> bool {
        matches!(self.fullscreen_action.as_str(), "pause_per_monitor" | "smart")
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            screensaver_enabled: false,
            screensaver_minutes: default_saver_minutes(),
            screensaver_source: String::new(),
            autostart: false,
            pause_on_fullscreen: true,
            pause_on_battery: false,
            pause_on_maximized: false,
            mute_all: false,
            fps_cap: 60,
            battery_fps: 30,
            apply_on_start: true,
            start_hidden: false,
            anti_aliasing: default_anti_aliasing(),
            desktop_icon_opacity: default_icon_opacity(),
            fullscreen_action: default_fullscreen_action(),
            fullscreen_audio_action: default_fullscreen_audio_action(),
            other_audio_action: default_other_audio_action(),
            video_load_mode: default_video_load_mode(),
            theme_mode: default_theme_mode(),
            theme_follow_video: default_theme_follow_video(),
            update_url: default_update_url(),
            audio_input_device: default_audio_input_device(),
            audio_recording_volume: default_audio_recording_volume(),
            audio_recording_threshold: default_audio_recording_threshold(),
            audio_reload_on_device_change: default_audio_reload_on_device_change(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StoreData {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub wallpapers: Vec<Wallpaper>,
    /// 显示器 key -> 壁纸 id
    #[serde(default)]
    pub assignments: BTreeMap<String, String>,
    #[serde(default)]
    pub settings: Settings,
}

fn default_version() -> u32 {
    1
}

impl Default for StoreData {
    fn default() -> Self {
        StoreData {
            version: 1,
            wallpapers: Vec::new(),
            assignments: BTreeMap::new(),
            settings: Settings::default(),
        }
    }
}

impl StoreData {
    pub fn get(&self, id: &str) -> Option<&Wallpaper> {
        self.wallpapers.iter().find(|w| w.id == id)
    }
    pub fn get_mut(&mut self, id: &str) -> Option<&mut Wallpaper> {
        self.wallpapers.iter_mut().find(|w| w.id == id)
    }
    /// 标记源文件已丢失的壁纸（视频/网页/图片）
    pub fn mark_missing(&mut self) {
        for w in self.wallpapers.iter_mut() {
            w.missing = match w.kind.as_str() {
                "video" | "image" | "web" => {
                    !w.source.is_empty() && !std::path::Path::new(&w.source).exists()
                }
                _ => false,
            };
        }
    }
}

pub struct Store {
    pub path: PathBuf,
    pub data: StoreData,
}

impl Store {
    pub fn load(dir: &std::path::Path) -> Store {
        let path = dir.join("library.json");
        let mut data = match std::fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str::<StoreData>(&text).unwrap_or_default(),
            Err(_) => StoreData::default(),
        };
        if data.settings.update_url.trim().is_empty() {
            data.settings.update_url = default_update_url();
        }
        let mut store = Store { path, data };
        store.mark_missing();
        store
    }

    /// 标记源文件已丢失的壁纸（视频/网页/图片）
    pub fn mark_missing(&mut self) {
        for w in self.data.wallpapers.iter_mut() {
            w.missing = match w.kind.as_str() {
                "video" | "image" | "web" => {
                    !w.source.is_empty() && !std::path::Path::new(&w.source).exists()
                }
                _ => false,
            };
        }
    }

    pub fn save(&self) -> Result<(), String> {
        let json = serde_json::to_string_pretty(&self.data).map_err(|e| e.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, json).map_err(|e| format!("写入失败: {e}"))?;
        std::fs::rename(&tmp, &self.path).map_err(|e| format!("替换失败: {e}"))?;
        Ok(())
    }
}

// Library v2 adds the bundled video once. Respect removal and custom names on later starts.
pub fn seed_video(data: &mut StoreData, resources: &std::path::Path) -> bool {
    const ID: &str = "builtin-mountains";
    let path = resources.join("wallpapers").join("mountains-and-clouds.mp4");
    if !path.is_file() {
        return false;
    }
    let source = path.to_string_lossy();
    let migrate = data.version < 2;
    if let Some(w) = data.get_mut(ID) {
        if w.source == source && !migrate {
            return false;
        }
        w.source = source.into_owned();
        w.missing = false;
    } else if migrate {
        let Ok(imported) = crate::we::import(&source) else {
            return false;
        };
        let mut w = imported.wallpaper;
        w.id = ID.into();
        w.name = "高山与云".into();
        data.wallpapers.push(w);
    } else {
        return false;
    }
    data.version = data.version.max(2);
    true
}

/// 首次运行时内置的场景壁纸
pub const SEED_SCENES: &[(&str, &str, &str)] = &[
    ("snow", "落雪静冬", "#a5b4fc"),
    ("particles", "星尘粒子", "#a78bfa"),
];

pub const RETIRED_SCENES: &[&str] = &[
    "scene-aurora",
    "scene-nebula",
    "scene-rain",
    "scene-fluid",
    "scene-grid",
    "scene-waves",
];

// Library v3 prunes retired built-in scenes and adds the bundled Black Hole web wallpaper once.
pub fn seed_blackhole(
    data: &mut StoreData,
    resources: &std::path::Path,
    thumbs_dir: &std::path::Path,
) -> bool {
    const ID: &str = "builtin-blackhole";
    let migrate = data.version < 3;
    let mut changed = false;

    if migrate {
        let before = data.wallpapers.len();
        data.wallpapers
            .retain(|w| !RETIRED_SCENES.contains(&w.id.as_str()));
        if data.wallpapers.len() != before {
            changed = true;
        }
        let stale_keys: Vec<String> = data
            .assignments
            .iter()
            .filter(|(_, v)| RETIRED_SCENES.contains(&v.as_str()))
            .map(|(k, _)| k.clone())
            .collect();
        for k in stale_keys {
            data.assignments.remove(&k);
            changed = true;
        }
    }

    let dir = resources.join("wallpapers").join("blackhole");
    let entry = dir.join("index.html");
    if !entry.is_file() {
        return changed;
    }

    let source = entry.to_string_lossy().into_owned();
    let web_root = dir.to_string_lossy().into_owned();

    if let Some(w) = data.get_mut(ID) {
        if w.source != source || w.web_root.as_deref() != Some(web_root.as_str()) || w.missing {
            w.source = source;
            w.web_root = Some(web_root);
            w.missing = false;
            changed = true;
        }
        if !w.has_preview {
            if let Ok(imported) = crate::we::import(&dir.to_string_lossy()) {
                if let Some(preview) = imported.preview {
                    let ext = preview
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("jpg")
                        .to_ascii_lowercase();
                    let _ = std::fs::create_dir_all(thumbs_dir);
                    if std::fs::copy(&preview, thumbs_dir.join(format!("{ID}.{ext}"))).is_ok() {
                        w.has_preview = true;
                        changed = true;
                    }
                }
            }
        }
    } else if migrate {
        let Ok(imported) = crate::we::import(&dir.to_string_lossy()) else {
            return changed;
        };
        let mut w = imported.wallpaper;
        w.id = ID.into();
        w.name = "黑洞".into();
        w.source = source;
        w.web_root = Some(web_root);
        w.tags = vec!["网页".into(), "Wallpaper Engine".into()];
        w.description = Some("引力透镜黑洞与吸积盘实时渲染".into());
        w.has_preview = false;
        if let Some(preview) = imported.preview {
            let ext = preview
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("jpg")
                .to_ascii_lowercase();
            let _ = std::fs::create_dir_all(thumbs_dir);
            if std::fs::copy(&preview, thumbs_dir.join(format!("{ID}.{ext}"))).is_ok() {
                w.has_preview = true;
            }
        }
        let insert_idx = if data
            .wallpapers
            .first()
            .is_some_and(|first| first.id == "scene-snow")
        {
            1
        } else {
            data.wallpapers.len()
        };
        data.wallpapers.insert(insert_idx, w);
        changed = true;
    } else {
        return changed;
    }

    if data.version < 3 {
        data.version = 3;
        changed = true;
    }
    changed
}

pub fn seed(store: &mut Store) {
    if !store.data.wallpapers.is_empty() {
        return;
    }
    for (preset, name, accent) in SEED_SCENES {
        store.data.wallpapers.push(Wallpaper {
            id: format!("scene-{preset}"),
            name: (*name).to_string(),
            kind: "scene".into(),
            source: (*preset).to_string(),
            web_root: None,
            scene: Some(SceneConfig {
                preset: (*preset).to_string(),
                params: serde_json::Value::Object(Default::default()),
            }),
            fit: "cover".into(),
            volume: 0.0,
            audio: false,
            created_at: now_ms(),
            updated_at: now_ms(),
            tags: vec!["场景".into()],
            description: Some("内置场景动画".into()),
            accent: Some((*accent).to_string()),
            has_preview: false,
            missing: false,
            web_props: serde_json::Map::new(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_video_survives_upgrade_and_respects_removal() {
        let resources = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut store = Store {
            path: PathBuf::new(),
            data: StoreData::default(),
        };
        seed(&mut store);
        let data = &mut store.data;
        data.assignments.insert("display".into(), "scene-snow".into());
        assert!(!seed_video(data, &resources.join("missing")));
        assert!(seed_video(data, resources));
        assert_eq!(data.wallpapers.len(), SEED_SCENES.len() + 1);
        assert_eq!(data.assignments["display"], "scene-snow");
        assert!(!seed_video(data, resources));

        let w = data.get_mut("builtin-mountains").unwrap();
        assert_eq!(w.kind, "video");
        assert!(!w.audio);
        w.name = "Custom".into();
        w.source = "old-location.mp4".into();
        w.missing = true;
        assert!(seed_video(data, resources));
        let w = data.get("builtin-mountains").unwrap();
        assert_eq!(w.name, "Custom");
        assert!(!w.missing);
        assert!(std::path::Path::new(&w.source).is_file());

        data.wallpapers.retain(|w| w.id != "builtin-mountains");
        assert!(!seed_video(data, resources));
        assert!(data.get("builtin-mountains").is_none());
    }

    #[test]
    fn v3_migration_prunes_retired_scenes_and_bundles_blackhole() {
        let resources = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let thumbs_dir = std::env::temp_dir().join(format!(
            "lumawall-v3-test-{}-{}",
            std::process::id(),
            now_ms()
        ));
        let mut store = Store {
            path: PathBuf::new(),
            data: StoreData::default(),
        };
        seed(&mut store);
        store.data.wallpapers.push(Wallpaper {
            id: "scene-aurora".into(),
            name: "极光穹顶".into(),
            kind: "scene".into(),
            source: "aurora".into(),
            web_root: None,
            scene: None,
            fit: "cover".into(),
            volume: 0.0,
            audio: false,
            created_at: 0,
            updated_at: 0,
            tags: vec![],
            description: None,
            accent: None,
            has_preview: false,
            missing: false,
            web_props: serde_json::Map::new(),
        });
        store
            .data
            .assignments
            .insert("display1".into(), "scene-aurora".into());
        store
            .data
            .assignments
            .insert("display2".into(), "scene-snow".into());

        assert!(seed_video(&mut store.data, resources));
        assert!(seed_blackhole(&mut store.data, resources, &thumbs_dir));

        let ids: Vec<&str> = store
            .data
            .wallpapers
            .iter()
            .map(|w| w.id.as_str())
            .collect();
        assert_eq!(
            ids,
            vec![
                "scene-snow",
                "builtin-blackhole",
                "scene-particles",
                "builtin-mountains"
            ]
        );
        assert!(!store.data.assignments.contains_key("display1"));
        assert_eq!(store.data.assignments["display2"], "scene-snow");
        assert_eq!(store.data.version, 3);

        let bh = store.data.get("builtin-blackhole").unwrap();
        assert_eq!(bh.kind, "web");
        assert_eq!(bh.name, "黑洞");
        assert!(bh.has_preview);
        assert!(!seed_blackhole(&mut store.data, resources, &thumbs_dir));

        let bh_mut = store.data.get_mut("builtin-blackhole").unwrap();
        bh_mut.name = "My Black Hole".into();
        bh_mut.source = "old/index.html".into();
        bh_mut.missing = true;
        assert!(seed_blackhole(&mut store.data, resources, &thumbs_dir));
        let bh = store.data.get("builtin-blackhole").unwrap();
        assert_eq!(bh.name, "My Black Hole");
        assert!(!bh.missing);

        store.data.wallpapers.retain(|w| w.id != "builtin-blackhole");
        assert!(!seed_blackhole(&mut store.data, resources, &thumbs_dir));
        assert!(store.data.get("builtin-blackhole").is_none());

        let _ = std::fs::remove_dir_all(&thumbs_dir);
    }

    #[test]
    fn legacy_settings_deserialize_with_audio_defaults() {
        let json = r#"{
            "autostart": false,
            "pause_on_fullscreen": true,
            "pause_on_battery": false,
            "pause_on_maximized": false,
            "mute_all": true,
            "fps_cap": 60,
            "battery_fps": 30,
            "apply_on_start": true,
            "start_hidden": false
        }"#;
        let parsed: Settings = serde_json::from_str(json).expect("deserialize legacy settings");
        assert!(!parsed.screensaver_enabled);
        assert_eq!(parsed.screensaver_minutes, 5);
        assert!(parsed.screensaver_source.is_empty());
        assert!(parsed.mute_all);
        assert_eq!(parsed.audio_input_device, "");
        assert_eq!(parsed.audio_recording_volume, 100);
        assert_eq!(parsed.audio_recording_threshold, 0);
        assert!(parsed.audio_reload_on_device_change);
    }
}
