//! 运行时共享状态：壁纸库、媒体服务地址、暂停/电池等运行信息。

use crate::media::MediaInfo;
use crate::store::StoreData;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// 内存视频缓存条目：(修改时间戳, 文件大小, 视频字节)
pub struct CachedVideo {
    pub stamp: u128,
    pub size: u64,
    pub bytes: Arc<Vec<u8>>,
}

#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct RuntimeInfo {
    pub paused: bool,
    pub manual_paused: bool,
    pub reason: Option<String>,
    pub on_battery: bool,
    pub fps_cap: u32,
    pub desktop_hidden: bool,
    /// 全屏策略为 "stop" 时暂时释放全部壁纸窗口
    pub fullscreen_stopped: bool,
    /// 当前被全屏程序覆盖的显示器 key（供按显示器暂停使用）
    pub fullscreen_monitors: Vec<String>,
    /// Only the continuously covered displays in smart mode.
    #[serde(skip)]
    pub released_monitors: Vec<String>,
    /// 其他应用程序正在播放音频
    pub other_audio_active: bool,
    /// 因全屏音频策略或其他程序音频策略触发的临时静音
    pub force_mute: bool,
    pub applied: u32,
    pub last_error: Option<String>,
    pub worker: Option<String>,
}

pub struct Inner {
    pub store: Mutex<StoreData>,
    pub save_lock: Mutex<()>,
    pub store_path: PathBuf,
    pub data_dir: PathBuf,
    pub thumbs_dir: PathBuf,
    pub media: Mutex<MediaInfo>,
    pub runtime: Mutex<RuntimeInfo>,
    pub video_cache: Mutex<HashMap<String, CachedVideo>>,
    pub audio_reload_seq: std::sync::atomic::AtomicU64,
}

impl Inner {
    pub fn save(&self) -> Result<(), String> {
        // 先序列化再释放 store 锁，避免磁盘 I/O 阻塞查询与媒体服务
        let json = {
            let data = self.store.lock().map_err(|e| e.to_string())?;
            serde_json::to_string_pretty(&*data).map_err(|e| e.to_string())?
        };
        let _save_guard = self
            .save_lock
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let tmp = self.store_path.with_extension("json.tmp");
        std::fs::write(&tmp, json).map_err(|e| format!("写入失败: {e}"))?;
        if let Err(e) = std::fs::rename(&tmp, &self.store_path) {
            // Windows 上偶发杀软/索引占用，短暂重试一次
            std::thread::sleep(std::time::Duration::from_millis(30));
            std::fs::rename(&tmp, &self.store_path).map_err(|_| format!("替换失败: {e}"))?;
        }
        Ok(())
    }

    pub fn media_base(&self) -> String {
        self.media.lock().map(|m| m.base.clone()).unwrap_or_default()
    }

    pub fn set_error(&self, msg: impl Into<String>) {
        if let Ok(mut rt) = self.runtime.lock() {
            rt.last_error = Some(msg.into());
        }
    }

    pub fn clear_error(&self) {
        if let Ok(mut rt) = self.runtime.lock() {
            rt.last_error = None;
        }
    }

    pub fn thumbs_file(&self, id: &str, ext: &str) -> PathBuf {
        self.thumbs_dir.join(format!("{id}.{ext}"))
    }
}
