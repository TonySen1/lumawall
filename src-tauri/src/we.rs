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
        .or_else(|| {
            for candidate in ["preview.jpg", "preview.png", "preview.webp", "preview.gif"] {
                let p = dir.join(candidate);
                if p.is_file() {
                    return Some(p);
                }
            }
            None
        });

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
                return Ok(Imported {
                    wallpaper: w,
                    preview: None,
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
