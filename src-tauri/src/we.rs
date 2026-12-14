//! Wallpaper Engine 工程导入（视频类 / 网页类）。
//!
//! 场景类（.pkg）不解析，明确报错提示改用内置场景引擎。

use crate::store::{now_ms, short_id, SceneConfig, Wallpaper};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub struct Imported {
    pub wallpaper: Wallpaper,
    /// 工程自带的预览图，需要复制进缩略图目录
    pub preview: Option<PathBuf>,
}

const VIDEO_EXT: &[&str] = &["mp4", "webm", "mkv", "mov", "m4v", "ogv"];
const IMAGE_EXT: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"];

const ACCENTS: &[&str] = &[
    "#8b5cf6", "#22d3ee", "#f472b6", "#38bdf8", "#a3e635", "#fbbf24", "#fb7185",
];

fn accent_for(seed: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in seed.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x1000_0000_01b3);
    }
    ACCENTS[(h % ACCENTS.len() as u64) as usize].to_string()
}

fn ext_of(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn file_stem(path: &Path) -> String {
    path.file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名壁纸")
        .to_string()
}

fn new_base(kind: &str, name: &str, source: String) -> Wallpaper {
    let accent = accent_for(name);
    Wallpaper {
        id: short_id(kind),
        name: name.to_string(),
        kind: kind.to_string(),
        source,
        web_root: None,
        scene: None,
        fit: "cover".into(),
        volume: 0.8,
        audio: false,
        created_at: now_ms(),
        updated_at: now_ms(),
        tags: Vec::new(),
        description: None,
        accent: Some(accent),
        has_preview: false,
        missing: false,
        web_props: serde_json::Map::new(),
    }
}

/// 解析工程内相对路径，并保证结果不会逃逸出工程根目录（防 path traversal）
fn resolve_inside_dir(dir: &Path, rel: &str) -> Option<PathBuf> {
    let trimmed = rel.trim();
    if trimmed.is_empty() {
        return None;
    }
    let normalized = trimmed.replace('/', "\\");
    let candidate = dir.join(normalized);
    let canon_dir = std::fs::canonicalize(dir).ok()?;
    let canon_candidate = std::fs::canonicalize(&candidate).ok()?;
    if canon_candidate.starts_with(&canon_dir) {
        Some(canon_candidate)
    } else {
        None
    }
}

/// 从 project.json 中解析出可用壁纸；返回 None 表示这个工程不受支持
fn from_project_json(dir: &Path, project_file: &Path) -> Result<Imported, String> {
    let text = std::fs::read_to_string(project_file)
        .map_err(|e| format!("读取 project.json 失败: {e}"))?;
    let json: Value = serde_json::from_str(&text).map_err(|e| format!("project.json 解析失败: {e}"))?;

    let title = json
        .get("title")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| file_stem(dir));

    let we_type = json
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let content = json
        .get("file")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let content_path = resolve_inside_dir(dir, &content);

    let description = json
        .get("description")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let tags: Vec<String> = json
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|t| t.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    let preview = json
        .get("preview")
        .and_then(|v| v.as_str())
        .and_then(|p| resolve_inside_dir(dir, p))
        .filter(|p| p.is_file())
        .or_else(|| find_fallback_preview(dir));

    let mut source_path = content_path.clone();
    if source_path.as_ref().map(|p| !p.exists()).unwrap_or(true) {
        // project.json 里的 file 字段指向不存在的文件时，退回按目录内容猜测
        source_path = guess_content(dir);
    }

    let Some(target) = source_path else {
        return Err("这个工程里没有找到可用的壁纸文件".into());
    };
    let ext = ext_of(&target);

    if we_type == "scene" || ext == "pkg" {
        return Err("这是 Wallpaper Engine 的场景包（.pkg），本程序用内置场景引擎替代，暂不解析 .pkg".into());
    }
    if we_type == "application" {
        return Err("这是 Wallpaper Engine 的应用程序类壁纸，不受支持".into());
    }

    let mut wp = if VIDEO_EXT.contains(&ext.as_str()) {
        new_base("video", &title, target.to_string_lossy().to_string())
    } else if IMAGE_EXT.contains(&ext.as_str()) {
        new_base("image", &title, target.to_string_lossy().to_string())
    } else if ext == "html" || ext == "htm" {
        let root = target
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let mut w = new_base("web", &title, target.to_string_lossy().to_string());
        w.web_root = Some(root);
        w
    } else {
        return Err(format!("不支持的工程内容类型: .{ext}"));
    };

    wp.tags = tags;
    if !wp.tags.iter().any(|t| t == "Wallpaper Engine") {
        wp.tags.push("Wallpaper Engine".into());
    }
    wp.description = description;
    if let Some(p) = preview.clone() {
        wp.has_preview = true;
        wp.updated_at = now_ms();
        wp.description = wp.description.or_else(|| Some("来自 Wallpaper Engine 工程".into()));
        let _ = p;
    }

    Ok(Imported {
        wallpaper: wp,
        preview,
    })
}

fn find_fallback_preview(dir: &Path) -> Option<PathBuf> {
    for stem in ["preview", "thumbnail", "cover", "thumb"] {
        for ext in ["jpg", "jpeg", "png", "webp", "gif"] {
            let p = dir.join(format!("{stem}.{ext}"));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    let thumbs_dir = dir.join("thumbs");
    if thumbs_dir.is_dir() {
        let mut pics: Vec<PathBuf> = std::fs::read_dir(&thumbs_dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file() && IMAGE_EXT.contains(&ext_of(p).as_str()))
            .collect();
        pics.sort();
        if let Some(first) = pics.into_iter().next() {
            return Some(first);
        }
    }
    None
}

fn guess_content(dir: &Path) -> Option<PathBuf> {
    // 常见结构：<dir>/web/index.html 或 <dir>/index.html
    let candidates = [
        "web/index.html",
        "index.html",
        "web/index.htm",
    ];
    for c in candidates {
        let p = dir.join(c.replace('/', "\\"));
        if p.is_file() {
            return Some(p);
        }
    }
    // 目录里唯一的视频文件
    let mut videos: Vec<PathBuf> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_file() && VIDEO_EXT.contains(&ext_of(&p).as_str()) {
                videos.push(p);
            }
        }
    }
    if videos.len() == 1 {
        return videos.pop();
    }
    None
}

/// 导入任意路径：WE 工程目录、单个视频、单个网页、图片
pub fn import(path: &str) -> Result<Imported, String> {
    let p = PathBuf::from(path);
    if !p.exists() {
        return Err(format!("路径不存在: {path}"));
    }

    if p.is_dir() {
        let project = p.join("project.json");
        if project.is_file() {
            return from_project_json(&p, &project);
        }
        // 没有 project.json 的裸网页工程
        if let Some(html) = guess_content(&p) {
            let ext = ext_of(&html);
            if ext == "html" || ext == "htm" {
                let root = html
                    .parent()
                    .map(|x| x.to_string_lossy().to_string())
                    .unwrap_or_default();
                let mut w = new_base("web", &file_stem(&p), html.to_string_lossy().to_string());
                w.web_root = Some(root);
                w.tags = vec!["网页".into()];
                let preview = find_fallback_preview(&p);
                if preview.is_some() {
                    w.has_preview = true;
                }
                return Ok(Imported {
                    wallpaper: w,
                    preview,
                });
            }
            let mut w = new_base("video", &file_stem(&p), html.to_string_lossy().to_string());
            w.tags = vec!["视频".into()];
            return Ok(Imported {
                wallpaper: w,
                preview: None,
            });
        }
        return Err("这个文件夹里没有 project.json，也没有 index.html 或视频文件".into());
    }

    let ext = ext_of(&p);
    if ext == "pkg" {
        return Err("这是场景包（.pkg），本程序用内置场景引擎替代，暂不解析 .pkg".into());
    }
    if ext == "json" {
        let dir = p.parent().map(|x| x.to_path_buf()).unwrap_or_default();
        return from_project_json(&dir, &p);
    }
    if VIDEO_EXT.contains(&ext.as_str()) {
        let mut w = new_base("video", &file_stem(&p), p.to_string_lossy().to_string());
        w.tags = vec!["视频".into()];
        return Ok(Imported {
            wallpaper: w,
            preview: None,
        });
    }
    if IMAGE_EXT.contains(&ext.as_str()) {
        let mut w = new_base("image", &file_stem(&p), p.to_string_lossy().to_string());
        w.tags = vec!["图片".into()];
        return Ok(Imported {
            wallpaper: w,
            preview: None,
        });
    }
    if ext == "html" || ext == "htm" {
        let root = p
            .parent()
            .map(|x| x.to_string_lossy().to_string())
            .unwrap_or_default();
        let mut w = new_base("web", &file_stem(&p), p.to_string_lossy().to_string());
        w.web_root = Some(root);
        w.tags = vec!["网页".into()];
        return Ok(Imported {
            wallpaper: w,
            preview: None,
        });
    }
    Err(format!("不支持的文件类型: .{ext}"))
}

pub fn new_url_wallpaper(url: &str) -> Wallpaper {
    let name = url
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or("网页壁纸")
        .to_string();
    let mut w = new_base("url", &name, url.to_string());
    w.tags = vec!["网页".into(), "在线".into()];
    w.web_root = None;
    w.scene = None as Option<SceneConfig>;
    w
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub struct WePropertyOption {
    pub label: String,
    pub value: serde_json::Value,
    #[serde(default)]
    pub localized_label: std::collections::BTreeMap<String, String>,
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub struct WeProperty {
    pub key: String,
    #[serde(rename = "type")]
    pub prop_type: String,
    pub text: String,
    #[serde(default)]
    pub localized_text: std::collections::BTreeMap<String, String>,
    pub value: serde_json::Value,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub precision: Option<u32>,
    pub options: Vec<WePropertyOption>,
    pub order: i64,
}

fn find_project_json(wp: &Wallpaper) -> Option<PathBuf> {
    if wp.kind != "web" {
        return None;
    }
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(root) = &wp.web_root {
        let p = PathBuf::from(root);
        dirs.push(p.clone());
        if let Some(parent) = p.parent() {
            dirs.push(parent.to_path_buf());
        }
    }
    if let Some(parent) = Path::new(&wp.source).parent() {
        dirs.push(parent.to_path_buf());
        if let Some(grand) = parent.parent() {
            dirs.push(grand.to_path_buf());
        }
    }
    for d in dirs {
        let candidate = d.join("project.json");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn strip_simple_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn map_we_locale(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "zh-chs" | "zh-cn" | "zh_cn" => Some("zh-CN"),
        "zh-cht" | "zh-tw" | "zh_tw" | "zh-hk" | "zh_hk" => Some("zh-TW"),
        "en-us" | "en-gb" | "en_us" | "en_gb" | "en" => Some("en"),
        "ja-jp" | "ja_jp" | "ja" => Some("ja"),
        _ => None,
    }
}

fn collect_localization_tables(
    json: &Value,
) -> Vec<(&'static str, &serde_json::Map<String, Value>)> {
    let Some(loc) = json
        .get("general")
        .and_then(|g| g.get("localization"))
        .and_then(|l| l.as_object())
    else {
        return Vec::new();
    };
    let mut tables = Vec::new();
    for (lang, val) in loc {
        if let (Some(mapped), Some(map)) = (map_we_locale(lang), val.as_object()) {
            tables.push((mapped, map));
        }
    }
    tables
}

fn resolve_localization_map(
    tables: &[(&'static str, &serde_json::Map<String, Value>)],
    raw_key: &str,
) -> std::collections::BTreeMap<String, String> {
    let mut out = std::collections::BTreeMap::new();
    for (lang, map) in tables {
        if let Some(s) = map.get(raw_key).and_then(|v| v.as_str()) {
            let cleaned = strip_simple_html(s);
            if !cleaned.is_empty() {
                out.insert((*lang).to_string(), cleaned);
            }
        }
    }
    out
}

fn parse_we_properties_from_json(json: &Value) -> Vec<WeProperty> {
    let Some(props) = json
        .get("general")
        .and_then(|g| g.get("properties"))
        .and_then(|p| p.as_object())
    else {
        return Vec::new();
    };
    let loc_tables = collect_localization_tables(json);

    let mut items: Vec<(i64, i64, String, WeProperty)> = Vec::new();
    for (key, raw) in props {
        let Some(obj) = raw.as_object() else {
            continue;
        };
        let prop_type = obj
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(
            prop_type.as_str(),
            "slider" | "bool" | "combo" | "color" | "text"
        ) {
            continue;
        }
        let raw_text = obj
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or(key.as_str());
        let localized_text = resolve_localization_map(&loc_tables, raw_text);
        let clean_text = strip_simple_html(raw_text);
        let text = if clean_text.is_empty() {
            key.clone()
        } else {
            clean_text
        };
        let order = obj.get("order").and_then(|v| v.as_i64()).unwrap_or(i64::MAX);
        let index = obj.get("index").and_then(|v| v.as_i64()).unwrap_or(i64::MAX);

        match prop_type.as_str() {
            "slider" => {
                let min = obj.get("min").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let max = obj.get("max").and_then(|v| v.as_f64()).unwrap_or(1.0);
                let (min, max) = if max >= min { (min, max) } else { (max, min) };
                let precision = obj
                    .get("precision")
                    .and_then(|v| v.as_u64())
                    .map(|p| p.min(6) as u32);
                let step = obj
                    .get("step")
                    .and_then(|v| v.as_f64())
                    .filter(|s| *s > 0.0)
                    .or_else(|| {
                        precision.map(|p| 10f64.powi(-(p as i32)).clamp(1e-6, (max - min).max(1e-6)))
                    })
                    .or_else(|| Some(if max - min <= 5.0 { 0.01 } else { 1.0 }));
                let val = obj
                    .get("value")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(min)
                    .clamp(min, max);
                items.push((
                    order,
                    index,
                    key.clone(),
                    WeProperty {
                        key: key.clone(),
                        prop_type,
                        text,
                        localized_text,
                        value: Value::from(val),
                        min: Some(min),
                        max: Some(max),
                        step,
                        precision,
                        options: Vec::new(),
                        order,
                    },
                ));
            }
            "bool" => {
                let val = obj.get("value").and_then(|v| v.as_bool()).unwrap_or(false);
                items.push((
                    order,
                    index,
                    key.clone(),
                    WeProperty {
                        key: key.clone(),
                        prop_type,
                        text,
                        localized_text,
                        value: Value::Bool(val),
                        min: None,
                        max: None,
                        step: None,
                        precision: None,
                        options: Vec::new(),
                        order,
                    },
                ));
            }
            "combo" => {
                let options: Vec<WePropertyOption> = obj
                    .get("options")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|item| {
                                let raw_label = item
                                    .get("label")
                                    .and_then(|l| l.as_str())
                                    .unwrap_or_default();
                                let localized_label =
                                    resolve_localization_map(&loc_tables, raw_label);
                                let label = strip_simple_html(raw_label);
                                let value = item.get("value")?.clone();
                                Some(WePropertyOption {
                                    label: if label.is_empty() {
                                        value.to_string()
                                    } else {
                                        label
                                    },
                                    value,
                                    localized_label,
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                let val = obj
                    .get("value")
                    .cloned()
                    .or_else(|| options.first().map(|o| o.value.clone()))
                    .unwrap_or(Value::Null);
                items.push((
                    order,
                    index,
                    key.clone(),
                    WeProperty {
                        key: key.clone(),
                        prop_type,
                        text,
                        localized_text,
                        value: val,
                        min: None,
                        max: None,
                        step: None,
                        precision: None,
                        options,
                        order,
                    },
                ));
            }
            "color" => {
                let val = obj
                    .get("value")
                    .and_then(|v| v.as_str())
                    .unwrap_or("1 1 1")
                    .to_string();
                items.push((
                    order,
                    index,
                    key.clone(),
                    WeProperty {
                        key: key.clone(),
                        prop_type,
                        text,
                        localized_text,
                        value: Value::String(val),
                        min: None,
                        max: None,
                        step: None,
                        precision: None,
                        options: Vec::new(),
                        order,
                    },
                ));
            }
            "text" => {
                let Some(val) = obj.get("value").and_then(|v| v.as_str()) else {
                    continue;
                };
                items.push((
                    order,
                    index,
                    key.clone(),
                    WeProperty {
                        key: key.clone(),
                        prop_type,
                        text,
                        localized_text,
                        value: Value::String(val.to_string()),
                        min: None,
                        max: None,
                        step: None,
                        precision: None,
                        options: Vec::new(),
                        order,
                    },
                ));
            }
            _ => {}
        }
    }

    items.sort_by(|a, b| (a.0, a.1, &a.2).cmp(&(b.0, b.1, &b.2)));
    items.into_iter().map(|(_, _, _, p)| p).collect()
}

pub fn read_web_properties(wp: &Wallpaper) -> Vec<WeProperty> {
    let Some(path) = find_project_json(wp) else {
        return Vec::new();
    };
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(json) = serde_json::from_str::<Value>(&text) else {
        return Vec::new();
    };
    parse_we_properties_from_json(&json)
}

pub fn build_we_props_payload(wp: &Wallpaper) -> Value {
    let mut out = serde_json::Map::new();
    let props = read_web_properties(wp);
    for prop in props {
        let val = wp
            .web_props
            .get(&prop.key)
            .cloned()
            .unwrap_or(prop.value);
        out.insert(prop.key, serde_json::json!({ "value": val }));
    }
    for (k, v) in &wp.web_props {
        if !out.contains_key(k) {
            out.insert(k.clone(), serde_json::json!({ "value": v }));
        }
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_we_properties_and_applies_overrides() {
        let json: Value = serde_json::json!({
            "general": {
                "properties": {
                    "b_slider": {
                        "type": "slider",
                        "order": 102,
                        "index": 2,
                        "min": 0,
                        "max": 1,
                        "precision": 3,
                        "text": "<b>Brightness</b>",
                        "value": 0.5
                    },
                    "a_combo": {
                        "type": "combo",
                        "order": 100,
                        "index": 0,
                        "text": "Look",
                        "options": [
                            { "label": "Gargantua", "value": "gargantua" },
                            { "label": "Pantagruel", "value": "pantagruel" }
                        ],
                        "value": "gargantua"
                    },
                    "c_bool": {
                        "type": "bool",
                        "order": 101,
                        "index": 1,
                        "text": "Parallax",
                        "value": false
                    },
                    "d_color": {
                        "type": "color",
                        "order": 0,
                        "text": "ui_browse_properties_scheme_color",
                        "value": "0.1 0.2 0.3"
                    },
                    "ignored_label": {
                        "type": "text",
                        "order": 103,
                        "text": "Header only without value"
                    }
                },
                "localization": {
                    "zh-chs": {
                        "Look": "风格",
                        "Gargantua": "卡冈图雅"
                    },
                    "en-us": {
                        "Look": "Look",
                        "Gargantua": "Gargantua"
                    },
                    "ja-jp": {
                        "Look": "スタイル"
                    }
                }
            }
        });

        let props = parse_we_properties_from_json(&json);
        let keys: Vec<&str> = props.iter().map(|p| p.key.as_str()).collect();
        assert_eq!(keys, vec!["d_color", "a_combo", "c_bool", "b_slider"]);
        assert_eq!(props[3].text, "Brightness");
        assert_eq!(props[3].step, Some(0.001));
        assert_eq!(props[1].options.len(), 2);
        assert_eq!(props[1].localized_text.get("zh-CN").map(String::as_str), Some("风格"));
        assert_eq!(props[1].localized_text.get("ja").map(String::as_str), Some("スタイル"));
        assert_eq!(
            props[1].options[0].localized_label.get("zh-CN").map(String::as_str),
            Some("卡冈图雅")
        );

        let dir = std::env::temp_dir().join(format!(
            "lumawall-we-test-{}-{}",
            std::process::id(),
            now_ms()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let proj = dir.join("project.json");
        std::fs::write(&proj, serde_json::to_string(&json).unwrap()).unwrap();

        let mut wp = new_base("web", "test", dir.join("index.html").to_string_lossy().into());
        wp.web_root = Some(dir.to_string_lossy().into());
        wp.web_props.insert("b_slider".into(), Value::from(0.8));

        let payload = build_we_props_payload(&wp);
        assert_eq!(payload["b_slider"]["value"], Value::from(0.8));
        assert_eq!(payload["a_combo"]["value"], Value::from("gargantua"));
        assert_eq!(payload["c_bool"]["value"], Value::Bool(false));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
