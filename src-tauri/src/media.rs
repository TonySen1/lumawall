//! 本地媒体服务：把视频 / 网页壁纸 / 缩略图通过 127.0.0.1 的随机端口暴露给 WebView。
//!
//! - 支持 Range 请求（视频拖动/循环播放必需）
//! - 只暴露「已登记」的壁纸资源，网页壁纸被限制在自己的根目录内
//! - 带随机 token 前缀，避免同机其它程序扫端口读取本地文件

use crate::app::{CachedVideo, Inner};
use crate::win32;
use std::io::{Cursor, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::UNIX_EPOCH;
use tiny_http::{Header, Method, Response, Server, StatusCode};

/// 内存视频加载上限：单文件 384 MiB，总缓存 512 MiB
const MAX_SINGLE_MEM_VIDEO: u64 = 384 * 1024 * 1024;
const MAX_TOTAL_MEM_VIDEO: u64 = 512 * 1024 * 1024;

/// 立即清空内存视频缓存，释放内存
pub fn clear_video_cache(inner: &Arc<Inner>) {
    if let Ok(mut cache) = inner.video_cache.lock() {
        cache.clear();
    }
}

/// 移除指定壁纸的内存视频缓存
pub fn evict_video_cache(inner: &Arc<Inner>, id: &str) {
    if let Ok(mut cache) = inner.video_cache.lock() {
        cache.remove(id);
    }
}

struct ArcSliceReader {
    data: Arc<Vec<u8>>,
    pos: usize,
    end: usize,
}

impl Read for ArcSliceReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.pos >= self.end {
            return Ok(0);
        }
        let avail = self.end - self.pos;
        let n = avail.min(buf.len());
        buf[..n].copy_from_slice(&self.data[self.pos..self.pos + n]);
        self.pos += n;
        Ok(n)
    }
}

fn serve_memory_video(
    inner: &Arc<Inner>,
    id: &str,
    path: &Path,
    request: tiny_http::Request,
) -> std::io::Result<()> {
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() {
        return request.respond(
            Response::from_string("not found").with_status_code(StatusCode(404)),
        );
    }
    let len = meta.len();
    if len > MAX_SINGLE_MEM_VIDEO {
        return serve_file(request, path, "no-cache");
    }
    let stamp = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    let cached_bytes: Option<Arc<Vec<u8>>> = inner
        .video_cache
        .lock()
        .ok()
        .and_then(|c| {
            c.get(id)
                .filter(|v| v.stamp == stamp && v.size == len)
                .map(|v| v.bytes.clone())
        });

    let bytes = match cached_bytes {
        Some(b) => b,
        None => {
            let raw = std::fs::read(path)?;
            let arc = Arc::new(raw);
            if let Ok(mut cache) = inner.video_cache.lock() {
                let mut total: u64 = cache.values().map(|v| v.size).sum();
                if total.saturating_add(len) > MAX_TOTAL_MEM_VIDEO {
                    cache.clear();
                    total = 0;
                }
                let _ = total;
                cache.insert(
                    id.to_string(),
                    CachedVideo {
                        stamp,
                        size: len,
                        bytes: arc.clone(),
                    },
                );
            }
            arc
        }
    };

    let ct = content_type(path);
    let is_head = matches!(request.method(), Method::Head);
    let range = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_string());

    let mut headers = cors_headers("no-cache");
    headers.push(hdr("Content-Type", ct));
    headers.push(hdr("Accept-Ranges", "bytes"));

    if let Some(range_header) = range {
        let Some((start, end)) = parse_range(&range_header, len) else {
            headers.push(hdr("Content-Range", &format!("bytes */{len}")));
            return request.respond(Response::new(
                StatusCode(416),
                headers,
                Box::new(Cursor::new(Vec::<u8>::new())),
                Some(0),
                None,
            ));
        };
        let n = (end - start + 1) as usize;
        headers.push(hdr("Content-Range", &format!("bytes {start}-{end}/{len}")));
        if is_head {
            return request.respond(Response::new(
                StatusCode(206),
                headers,
                Box::new(Cursor::new(Vec::<u8>::new())),
                Some(0),
                None,
            ));
        }
        let reader = ArcSliceReader {
            data: bytes,
            pos: start as usize,
            end: (end as usize) + 1,
        };
        return request.respond(Response::new(
            StatusCode(206),
            headers,
            Box::new(reader),
            Some(n),
            None,
        ));
    }

    if is_head {
        return request.respond(Response::new(
            StatusCode(200),
            headers,
            Box::new(Cursor::new(Vec::<u8>::new())),
            Some(0),
            None,
        ));
    }

    let total = bytes.len();
    let reader = ArcSliceReader {
        data: bytes,
        pos: 0,
        end: total,
    };
    request.respond(Response::new(
        StatusCode(200),
        headers,
        Box::new(reader),
        Some(total),
        None,
    ))
}

pub const THUMB_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif"];

/// 校验壁纸 ID 仅含安全文件名字符，防止路径穿越
pub fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[derive(serde::Serialize, Clone, Debug, Default)]
pub struct MediaInfo {
    pub base: String,
    pub port: u16,
    pub token: String,
}

fn random_token() -> String {
    let mut bytes = [0u8; 16];
    if win32::random_bytes(&mut bytes) {
        let mut out = String::with_capacity(32);
        for b in bytes {
            out.push_str(&format!("{b:02x}"));
        }
        return out;
    }
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let pid = std::process::id() as u64;
    let mut x = t ^ (pid << 32) ^ 0x9E37_79B9_7F4A_7C15;
    let mut out = String::with_capacity(32);
    for _ in 0..4 {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        out.push_str(&format!("{:08x}", (x.wrapping_mul(0x2545_F491)) as u32));
    }
    out
}

fn content_type(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" | "xhtml" => "text/html; charset=utf-8",
        "js" | "mjs" | "cjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "webmanifest" => "application/json; charset=utf-8",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "ogv" => "video/ogg",
        "mp3" => "audio/mpeg",
        "ogg" | "oga" => "audio/ogg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "m4a" | "aac" => "audio/mp4",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "txt" | "log" => "text/plain; charset=utf-8",
        "xml" => "application/xml",
        _ => "application/octet-stream",
    }
}

fn hdr(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).unwrap()
}

fn cors_headers(cache_control: &str) -> Vec<Header> {
    vec![
        hdr("Access-Control-Allow-Origin", "*"),
        hdr("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS"),
        hdr("Access-Control-Allow-Headers", "*"),
        hdr("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges"),
        hdr("Cross-Origin-Resource-Policy", "cross-origin"),
        hdr("Cache-Control", cache_control),
    ]
}

/// 把 URL 里的相对路径安全地解析到 root 内
fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel = percent_decode(rel);
    let mut out = PathBuf::from(root);
    for comp in Path::new(&rel).components() {
        match comp {
            Component::Normal(seg) => out.push(seg),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(h) = hex {
                if let Ok(v) = u8::from_str_radix(h, 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// 为本地网页壁纸注入轻量级音频桥接脚本：
/// 统一接管 HTMLMediaElement（<audio>/<video>）与 Web Audio API（AudioContext），
/// 支持初始静音/音量（首毫秒不炸音）及父窗口 postMessage 实时调节音量/静音/暂停。
fn web_audio_shim(muted: bool, volume: f32, paused: bool) -> String {
    let vol = volume.clamp(0.0, 1.0);
    format!(
        r#"<script data-lw-audio="1">(function(){{
if(window.__LW_AUDIO_HOOKED__)return;window.__LW_AUDIO_HOOKED__=true;
var st={{muted:{muted},volume:{vol:.4},paused:{paused}}};
var ctxs=new Set();
var gains=new WeakMap();
var mediaEls=new Set();
var mediaBaseVol=new WeakMap();
function effVol(){{return(st.muted||st.paused)?0:Math.max(0,Math.min(1,st.volume));}}
function trackMedia(el){{if(el&&typeof el.volume==="number")mediaEls.add(el);}}
function applyMedia(el){{
  if(!el||typeof el.volume!=="number")return;
  trackMedia(el);
  if(!mediaBaseVol.has(el))mediaBaseVol.set(el,Number.isFinite(el.volume)?el.volume:1);
  var base=mediaBaseVol.get(el);
  try{{
    el.muted=st.muted||st.paused||st.volume<=0.001;
    el.volume=el.__lwWebAudio?base:Math.max(0,Math.min(1,base*effVol()));
    if(st.paused&&!el.paused){{el.__lwPaused=true;el.pause();}}
    else if(!st.paused&&el.__lwPaused){{el.__lwPaused=false;var p=el.play();if(p&&p.catch)p.catch(function(){{}});}}
  }}catch(_e){{}}
}}
function applyAll(){{
  var v=effVol();
  ctxs.forEach(function(ctx){{
    var g=gains.get(ctx);
    if(g){{try{{g.gain.setTargetAtTime(v,ctx.currentTime,0.015);}}catch(_e){{try{{g.gain.value=v;}}catch(_e2){{}}}}}}
    try{{
      if(st.paused&&ctx.state==="running")ctx.suspend().catch(function(){{}});
      else if(!st.paused&&ctx.state==="suspended")ctx.resume().catch(function(){{}});
    }}catch(_e){{}}
  }});
  try{{document.querySelectorAll("audio,video").forEach(trackMedia);}}catch(_e){{}}
  mediaEls.forEach(applyMedia);
  try{{if(window.wallpaperPropertyListener&&typeof window.wallpaperPropertyListener.setPaused==="function")window.wallpaperPropertyListener.setPaused(st.paused);}}catch(_e){{}}
}}
var AC=window.AudioContext||window.webkitAudioContext;
if(AC&&AC.prototype&&AC.prototype.createMediaElementSource){{
  var origMES=AC.prototype.createMediaElementSource;
  AC.prototype.createMediaElementSource=function(el){{
    if(el){{el.__lwWebAudio=true;trackMedia(el);}}
    return origMES.apply(this,arguments);
  }};
}}
var origConnect=window.AudioNode&&window.AudioNode.prototype&&window.AudioNode.prototype.connect;
if(origConnect){{
  window.AudioNode.prototype.connect=function(dest){{
    var ctx=this&&this.context;
    if(ctx&&dest===ctx.destination){{
      var master=gains.get(ctx);
      if(!master){{
        master=ctx.createGain();
        master.gain.value=effVol();
        origConnect.call(master,ctx.destination);
        gains.set(ctx,master);
        ctxs.add(ctx);
        if(st.paused&&ctx.state==="running")ctx.suspend().catch(function(){{}});
      }}
      var args=Array.prototype.slice.call(arguments,1);
      args.unshift(master);
      return origConnect.apply(this,args);
    }}
    return origConnect.apply(this,arguments);
  }};
}}
var origPlay=window.HTMLMediaElement&&window.HTMLMediaElement.prototype&&window.HTMLMediaElement.prototype.play;
if(origPlay){{
  window.HTMLMediaElement.prototype.play=function(){{
    applyMedia(this);
    if(st.paused){{this.__lwPaused=true;return Promise.resolve();}}
    return origPlay.apply(this,arguments);
  }};
}}
var OrigAudio=window.Audio;
if(OrigAudio){{
  window.Audio=function(src){{
    var a=arguments.length?new OrigAudio(src):new OrigAudio();
    applyMedia(a);
    return a;
  }};
  window.Audio.prototype=OrigAudio.prototype;
}}
document.addEventListener("play",function(e){{if(e.target)applyMedia(e.target);}},true);
if(typeof MutationObserver==="function"){{
  new MutationObserver(function(muts){{
    for(var i=0;i<muts.length;i++){{
      var nodes=muts[i].addedNodes;
      for(var j=0;j<nodes.length;j++){{
        var n=nodes[j];
        if(n&&n.nodeType===1){{
          if(n.tagName==="AUDIO"||n.tagName==="VIDEO")applyMedia(n);
          else if(n.querySelectorAll)n.querySelectorAll("audio,video").forEach(applyMedia);
        }}
      }}
    }}
  }}).observe(document.documentElement||document,{{childList:true,subtree:true}});
}}
window.addEventListener("message",function(e){{
  var d=e&&e.data;
  if(!d||d.type!=="lw:audio")return;
  if(typeof d.muted==="boolean")st.muted=d.muted;
  if(typeof d.volume==="number"&&Number.isFinite(d.volume))st.volume=Math.max(0,Math.min(1,d.volume));
  if(typeof d.paused==="boolean")st.paused=d.paused;
  applyAll();
}});
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",applyAll);
else applyAll();
}})();</script>"#,
        muted = if muted { "true" } else { "false" },
        vol = vol,
        paused = if paused { "true" } else { "false" },
    )
}

fn serve_web_html(
    request: tiny_http::Request,
    path: &Path,
    muted: bool,
    volume: f32,
    paused: bool,
) -> std::io::Result<()> {
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() {
        return request.respond(
            Response::from_string("not found").with_status_code(StatusCode(404)),
        );
    }
    // 超过 2MB 或非 UTF-8 的 HTML 直接走原文件流
    if meta.len() > 2 * 1024 * 1024 {
        return serve_file(request, path, "no-cache");
    }
    let Ok(mut html) = std::fs::read_to_string(path) else {
        return serve_file(request, path, "no-cache");
    };
    let shim = web_audio_shim(muted, volume, paused);
    let lower = html.to_ascii_lowercase();
    if let Some(head_pos) = lower.find("<head") {
        if let Some(rel_end) = lower[head_pos..].find('>') {
            html.insert_str(head_pos + rel_end + 1, &shim);
        } else {
            html.insert_str(0, &shim);
        }
    } else {
        html.insert_str(0, &shim);
    }

    let mut headers = cors_headers("no-cache");
    headers.push(hdr("Content-Type", "text/html; charset=utf-8"));
    let is_head = matches!(request.method(), Method::Head);
    let bytes = html.into_bytes();
    let len = bytes.len();
    let resp = Response::new(
        StatusCode(200),
        headers,
        Box::new(Cursor::new(if is_head { Vec::new() } else { bytes })),
        Some(if is_head { 0 } else { len }),
        None,
    );
    request.respond(resp)
}

fn serve_file(
    request: tiny_http::Request,
    path: &Path,
    cache_control: &str,
) -> std::io::Result<()> {
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() {
        return request.respond(
            Response::from_string("not found").with_status_code(StatusCode(404)),
        );
    }
    let len = meta.len();
    let ct = content_type(path);
    let is_head = matches!(request.method(), Method::Head);
    let range = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_string());

    let mut headers = cors_headers(cache_control);
    headers.push(hdr("Content-Type", ct));
    headers.push(hdr("Accept-Ranges", "bytes"));

    if let Some(range_header) = range {
        let Some((start, end)) = parse_range(&range_header, len) else {
            headers.push(hdr("Content-Range", &format!("bytes */{len}")));
            let resp = Response::new(
                StatusCode(416),
                headers,
                Box::new(Cursor::new(Vec::<u8>::new())),
                Some(0),
                None,
            );
            return request.respond(resp);
        };
        let n = end - start + 1;
        headers.push(hdr(
            "Content-Range",
            &format!("bytes {start}-{end}/{len}"),
        ));
        if is_head {
            let resp = Response::new(
                StatusCode(206),
                headers,
                Box::new(Cursor::new(Vec::<u8>::new())),
                Some(0),
                None,
            );
            return request.respond(resp);
        }
        // 流式发送 Range 区间，避免把大视频完整读入内存导致 OOM
        let mut file = std::fs::File::open(path)?;
        file.seek(SeekFrom::Start(start))?;
        let limited = file.take(n);
        let resp = Response::new(
            StatusCode(206),
            headers,
            Box::new(limited),
            usize::try_from(n).ok(),
            None,
        );
        return request.respond(resp);
    }

    if is_head {
        let resp = Response::new(
            StatusCode(200),
            headers,
            Box::new(Cursor::new(Vec::<u8>::new())),
            Some(0),
            None,
        );
        return request.respond(resp);
    }

    let file = std::fs::File::open(path)?;
    let resp = Response::new(
        StatusCode(200),
        headers,
        Box::new(file),
        usize::try_from(len).ok(),
        None,
    );
    request.respond(resp)
}

fn parse_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let v = value.trim();
    let v = v.strip_prefix("bytes=")?;
    // 仅处理首段 range
    let first = v.split(',').next()?.trim();
    let (a, b) = first.split_once('-')?;
    if len == 0 {
        return None;
    }
    if a.is_empty() {
        // 后缀范围 bytes=-500
        let suffix: u64 = b.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = len.saturating_sub(suffix);
        return Some((start, len - 1));
    }
    let start: u64 = a.parse().ok()?;
    if start >= len {
        return None;
    }
    let end: u64 = if b.is_empty() {
        len - 1
    } else {
        b.parse::<u64>().ok()?.min(len - 1)
    };
    if start > end {
        return None;
    }
    Some((start, end))
}

fn text_response(request: tiny_http::Request, code: u16, body: &str) {
    let mut headers = cors_headers("no-cache");
    headers.push(hdr("Content-Type", "text/plain; charset=utf-8"));
    let _ = request.respond(
        Response::new(
            StatusCode(code),
            headers,
            Box::new(Cursor::new(body.as_bytes().to_vec())),
            Some(body.len()),
            None,
        ),
    );
}

fn handle(inner: &Arc<Inner>, token: &str, request: tiny_http::Request) {
    if matches!(request.method(), Method::Options) {
        let _ = request.respond(Response::new(
            StatusCode(204),
            cors_headers("no-cache"),
            Box::new(Cursor::new(Vec::<u8>::new())),
            Some(0),
            None,
        ));
        return;
    }

    let raw_url = request.url().to_string();
    let (url_path, query) = match raw_url.split_once('?') {
        Some((p, q)) => (p, q),
        None => (raw_url.as_str(), ""),
    };
    let is_preview = query.split('&').any(|kv| kv == "preview=1");
    let Some(rest) = url_path.strip_prefix('/') else {
        return text_response(request, 404, "bad request");
    };
    let Some(rest) = rest.strip_prefix(&format!("{token}/")) else {
        return text_response(request, 403, "forbidden");
    };
    let mut parts = rest.splitn(2, '/');
    let kind = parts.next().unwrap_or("");
    let tail = parts.next().unwrap_or("");

    match kind {
        // 媒体文件：视频 / 图片（视频支持按设置选择「磁盘流式」或「内存常驻」）
        "m" => {
            let id = percent_decode(tail);
            let (snapshot, use_memory) = inner
                .store
                .lock()
                .ok()
                .map(|data| {
                    (
                        data.get(&id).cloned(),
                        data.settings.video_load_mode == "memory",
                    )
                })
                .unwrap_or((None, false));
            match snapshot {
                Some(w) if w.kind == "video" => {
                    if use_memory && !is_preview {
                        let _ = serve_memory_video(inner, &w.id, Path::new(&w.source), request);
                    } else {
                        let _ = serve_file(request, Path::new(&w.source), "no-cache");
                    }
                }
                Some(w) if w.kind == "image" => {
                    let _ = serve_file(request, Path::new(&w.source), "no-cache");
                }
                _ => text_response(request, 404, "no such media"),
            }
        }
        // 网页壁纸：/w/<id>/<相对路径>
        "w" => {
            let (raw_id, rel) = match tail.split_once('/') {
                Some((a, b)) => (a, b),
                None => (tail, ""),
            };
            let id = percent_decode(raw_id);
            let snapshot = inner
                .store
                .lock()
                .ok()
                .and_then(|data| data.get(&id).cloned());
            match snapshot {
                Some(w) if w.kind == "web" => {
                    let root = w
                        .web_root
                        .clone()
                        .or_else(|| {
                            Path::new(&w.source)
                                .parent()
                                .map(|p| p.to_string_lossy().to_string())
                        })
                        .unwrap_or_default();
                    if root.is_empty() {
                        return text_response(request, 404, "no web root");
                    }
                    let root_path = Path::new(&root);
                    let mut target = match safe_join(root_path, rel) {
                        Some(t) => t,
                        None => return text_response(request, 400, "bad path"),
                    };
                    if target.is_dir() {
                        target = target.join("index.html");
                    }
                    // 越界检查（防止 .. 与符号链接逃逸）
                    let canon_root = std::fs::canonicalize(root_path).unwrap_or_default();
                    let canon_target = std::fs::canonicalize(&target).unwrap_or_default();
                    if canon_root.as_os_str().is_empty()
                        || !canon_target.starts_with(&canon_root)
                    {
                        return text_response(request, 403, "outside root");
                    }
                    if content_type(&canon_target).starts_with("text/html") {
                        let mute_all = inner
                            .store
                            .lock()
                            .map(|d| d.settings.mute_all)
                            .unwrap_or(true);
                        let (paused, force_mute) = inner
                            .runtime
                            .lock()
                            .map(|r| (r.paused, r.force_mute))
                            .unwrap_or((false, false));
                        let muted = mute_all || force_mute || !w.audio;
                        let _ = serve_web_html(request, &canon_target, muted, w.volume, paused);
                    } else {
                        let _ = serve_file(request, &canon_target, "no-cache");
                    }
                }
                _ => text_response(request, 404, "no such web wallpaper"),
            }
        }
        // 缩略图：校验 ID 安全 + 支持所有缩略图扩展名（png/jpg/jpeg/webp/gif）
        "t" => {
            let id = percent_decode(tail);
            if !is_safe_id(&id) {
                return text_response(request, 400, "bad thumb id");
            }
            let Ok(canon_dir) = std::fs::canonicalize(&inner.thumbs_dir) else {
                return text_response(request, 404, "no thumb");
            };
            let found = THUMB_EXTS.iter().find_map(|ext| {
                let candidate = inner.thumbs_file(&id, ext);
                if !candidate.is_file() {
                    return None;
                }
                let canon = std::fs::canonicalize(&candidate).ok()?;
                if canon.starts_with(&canon_dir) {
                    Some(canon)
                } else {
                    None
                }
            });
            match found {
                Some(path) => {
                    let _ = serve_file(request, &path, "public, max-age=3600");
                }
                None => text_response(request, 404, "no thumb"),
            }
        }
        "health" => text_response(request, 200, "ok"),
        _ => text_response(request, 404, "unknown route"),
    }
}

pub fn start(inner: Arc<Inner>) -> Result<MediaInfo, String> {
    let server = Server::http("127.0.0.1:0").map_err(|e| format!("媒体服务启动失败: {e}"))?;
    let port = server
        .server_addr()
        .to_ip()
        .map(|a| a.port())
        .ok_or_else(|| "无法获取端口".to_string())?;
    let token = random_token();
    let server = Arc::new(server);
    let token_for_thread = token.clone();
    let inner_for_thread = inner.clone();

    std::thread::Builder::new()
        .name("lumawall-media".into())
        .spawn(move || {
            while let Ok(request) = server.recv() {
                let inner = inner_for_thread.clone();
                let token = token_for_thread.clone();
                std::thread::spawn(move || handle(&inner, &token, request));
            }
        })
        .map_err(|e| format!("媒体线程启动失败: {e}"))?;

    Ok(MediaInfo {
        base: format!("http://127.0.0.1:{port}/{token}"),
        port,
        token,
    })
}
