//! 本地媒体服务：把视频 / 网页壁纸 / 缩略图通过 127.0.0.1 的随机端口暴露给 WebView。
//!
//! - 支持 Range 请求（视频拖动/循环播放必需）
//! - 只暴露「已登记」的壁纸资源，网页壁纸被限制在自己的根目录内
//! - 带随机 token 前缀，避免同机其它程序扫端口读取本地文件

use crate::app::{CachedVideo, Inner};
use crate::win32;
use std::io::{BufReader, Cursor, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::UNIX_EPOCH;
use tiny_http::{Header, Method, Response, Server, StatusCode};

/// 内存视频加载上限：单文件 384 MiB，总缓存 512 MiB
const MAX_SINGLE_MEM_VIDEO: u64 = 384 * 1024 * 1024;
const MAX_TOTAL_MEM_VIDEO: u64 = 512 * 1024 * 1024;
/// 开放式 Range 请求（bytes=start-）单次最大响应长度，避免长流占满 HTTP/1.1 连接池或卡死预览
const MAX_OPEN_RANGE_PREVIEW: u64 = 2 * 1024 * 1024;
const MAX_OPEN_RANGE_STREAM: u64 = 4 * 1024 * 1024;
/// 磁盘流式读取缓冲大小，减少小块系统调用与 SMB/NAS 往返
const FILE_READ_BUF_BYTES: usize = 256 * 1024;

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

fn try_get_cached_video(inner: &Arc<Inner>, id: &str, path: &Path) -> Option<Arc<Vec<u8>>> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let len = meta.len();
    let stamp = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    inner.video_cache.lock().ok().and_then(|c| {
        c.get(id)
            .filter(|v| v.stamp == stamp && v.size == len)
            .map(|v| v.bytes.clone())
    })
}

fn serve_memory_bytes(
    bytes: Arc<Vec<u8>>,
    path: &Path,
    request: tiny_http::Request,
    cache_control: &str,
    max_open_range: Option<u64>,
) -> std::io::Result<()> {
    let len = bytes.len() as u64;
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
        let Some((start, end)) = parse_range(&range_header, len, max_open_range) else {
            headers.push(hdr("Content-Range", &format!("bytes */{len}")));
            return request.respond(
                Response::new(
                    StatusCode(416),
                    headers,
                    Box::new(std::io::empty()),
                    Some(0),
                    None,
                )
                .with_chunked_threshold(usize::MAX),
            );
        };
        let n = (end - start + 1) as usize;
        headers.push(hdr("Content-Range", &format!("bytes {start}-{end}/{len}")));
        if is_head {
            return request.respond(
                Response::new(
                    StatusCode(206),
                    headers,
                    Box::new(std::io::empty()),
                    Some(n),
                    None,
                )
                .with_chunked_threshold(usize::MAX),
            );
        }
        let reader = ArcSliceReader {
            data: bytes,
            pos: start as usize,
            end: (end as usize) + 1,
        };
        return request.respond(
            Response::new(StatusCode(206), headers, Box::new(reader), Some(n), None)
                .with_chunked_threshold(usize::MAX),
        );
    }

    let total = bytes.len();
    if is_head {
        return request.respond(
            Response::new(
                StatusCode(200),
                headers,
                Box::new(std::io::empty()),
                Some(total),
                None,
            )
            .with_chunked_threshold(usize::MAX),
        );
    }

    let reader = ArcSliceReader {
        data: bytes,
        pos: 0,
        end: total,
    };
    request.respond(
        Response::new(
            StatusCode(200),
            headers,
            Box::new(reader),
            Some(total),
            None,
        )
        .with_chunked_threshold(usize::MAX),
    )
}

fn serve_memory_video(
    inner: &Arc<Inner>,
    id: &str,
    path: &Path,
    request: tiny_http::Request,
    cache_control: &str,
    max_open_range: Option<u64>,
) -> std::io::Result<()> {
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() {
        return request.respond(
            Response::from_string("not found").with_status_code(StatusCode(404)),
        );
    }
    let len = meta.len();
    if len > MAX_SINGLE_MEM_VIDEO {
        return serve_file(request, path, cache_control, max_open_range);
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

    serve_memory_bytes(bytes, path, request, cache_control, max_open_range)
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

pub(crate) fn safe_inline_json(v: &serde_json::Value) -> String {
    serde_json::to_string(v)
        .unwrap_or_else(|_| "{}".into())
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
        .replace('&', "\\u0026")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

/// 为本地网页壁纸注入轻量级桥接脚本：
/// - 接管 HTMLMediaElement（<audio>/<video>）与 Web Audio API（AudioContext）
/// - 桥接 Wallpaper Engine 属性监听（wallpaperPropertyListener）
/// - 模拟原生 <input type="range"> 拖动、<select> 页内浮层菜单与滚轮滚动
fn web_audio_shim(muted: bool, volume: f32, paused: bool, web_props: &serde_json::Value) -> String {
    let vol = volume.clamp(0.0, 1.0);
    let initial_props = safe_inline_json(web_props);
    format!(
        r##"<script data-lw-audio="1">(function(){{
if(window.__LW_AUDIO_HOOKED__)return;window.__LW_AUDIO_HOOKED__=true;
var st={{muted:{muted},volume:{vol:.4},paused:{paused}}};
var ctxs=new Set();
var gains=new WeakMap();
var mediaEls=new Set();
var mediaBaseVol=new WeakMap();
var audioListener=null;
var pendingWeProps={initial_props};
var weListener=window.wallpaperPropertyListener;
function applyWePropsTo(l,props){{
  if(!l||typeof l.applyUserProperties!=="function"||!props||typeof props!=="object")return;
  var keys=Object.keys(props);
  if(!keys.length)return;
  try{{l.applyUserProperties(props);}}catch(_e){{}}
}}
try{{
  Object.defineProperty(window,"wallpaperPropertyListener",{{
    configurable:true,
    enumerable:true,
    get:function(){{return weListener;}},
    set:function(v){{
      weListener=v;
      applyWePropsTo(v,pendingWeProps);
    }}
  }});
  if(weListener)applyWePropsTo(weListener,pendingWeProps);
}}catch(_e){{}}
window.wallpaperRegisterAudioListener=function(cb){{
  audioListener=typeof cb==="function"?cb:null;
  try{{window.parent.postMessage({{type:"lw:audio-subscribe",active:Boolean(audioListener)}},"*");}}catch(_e){{}}
}};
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
var activeRange=null;
var activeRangeStart=null;
var menuEl=null;
var menuSelect=null;
var suppressSelect=null;
var rangeDesc=window.HTMLInputElement&&Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value");
function closeSelectMenu(){{
  if(menuEl&&menuEl.parentNode)menuEl.parentNode.removeChild(menuEl);
  menuEl=null;
  menuSelect=null;
}}
function applyAll(){{
  if(st.paused){{
    activeRange=null;
    activeRangeStart=null;
    closeSelectMenu();
  }}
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
  try{{if(weListener&&typeof weListener.setPaused==="function")weListener.setPaused(st.paused);}}catch(_e){{}}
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
function findRange(el){{
  if(!el||el.nodeType!==1)return null;
  if(el.tagName==="INPUT"&&el.type==="range"&&!el.disabled)return el;
  return null;
}}
function updateRange(inp,clientX){{
  if(!inp||!inp.isConnected||inp.disabled)return;
  var rect=inp.getBoundingClientRect();
  if(!rect||rect.width<=0)return;
  var pad=Math.min(8,rect.height/2,rect.width/4);
  var spanPx=Math.max(1,rect.width-pad*2);
  var ratio=Math.max(0,Math.min(1,(clientX-(rect.left+pad))/spanPx));
  var min=Number(inp.min);if(!Number.isFinite(min))min=0;
  var max=Number(inp.max);if(!Number.isFinite(max))max=100;
  if(max<=min)return;
  var raw=min+ratio*(max-min);
  var stepAttr=inp.getAttribute("step");
  var val=raw;
  if(stepAttr!=="any"){{
    var step=Number(inp.step||1);
    if(Number.isFinite(step)&&step>0){{
      var steps=Math.round((raw-min)/step);
      val=min+steps*step;
      var dec=(String(step).split(".")[1]||"").length;
      if(dec>0)val=Number(val.toFixed(Math.min(8,dec)));
    }}
  }}
  val=Math.max(min,Math.min(max,val));
  var nextStr=String(val);
  if(inp.value!==nextStr){{
    if(rangeDesc&&rangeDesc.set)rangeDesc.set.call(inp,nextStr);
    else inp.value=nextStr;
    inp.dispatchEvent(new Event("input",{{bubbles:true,composed:true}}));
  }}
}}
function findSelect(el){{
  if(!el||el.nodeType!==1)return null;
  var sel=el.closest&&el.closest("select");
  if(sel&&!sel.disabled)return sel;
  var lbl=el.closest&&el.closest("label");
  if(lbl&&lbl.control&&lbl.control.tagName==="SELECT"&&!lbl.control.disabled)return lbl.control;
  return null;
}}
function openSelectMenu(sel){{
  closeSelectMenu();
  if(!sel||!sel.isConnected||sel.disabled)return;
  var rect=sel.getBoundingClientRect();
  var box=document.createElement("div");
  box.setAttribute("data-lw-select-menu","1");
  box.style.cssText="position:fixed;z-index:2147483647;min-width:"+Math.max(120,Math.round(rect.width))+"px;max-width:calc(100vw - 16px);max-height:240px;overflow-y:auto;padding:4px;background:rgba(20,18,24,0.94);color:#ece8e3;border:1px solid rgba(255,255,255,0.14);border-radius:10px;backdrop-filter:blur(18px);box-shadow:0 12px 36px rgba(0,0,0,0.55);font:12px/1.4 system-ui,-apple-system,'Microsoft YaHei',sans-serif;";
  var opts=sel.options;
  var lastGroup=null;
  for(var i=0;i<opts.length;i++){{
    var opt=opts[i];
    if(opt.hidden)continue;
    if(opt.parentElement&&opt.parentElement.tagName==="OPTGROUP"&&opt.parentElement!==lastGroup){{
      lastGroup=opt.parentElement;
      var gh=document.createElement("div");
      gh.textContent=lastGroup.label||"";
      gh.style.cssText="padding:4px 8px 2px;font-size:10.5px;color:rgba(236,232,227,0.45);";
      box.appendChild(gh);
    }}
    var row=document.createElement("div");
    row.setAttribute("data-lw-opt-idx",String(opt.index));
    row.textContent=opt.textContent||opt.label||"";
    var isSel=opt.index===sel.selectedIndex;
    var isDis=opt.disabled||(opt.parentElement&&opt.parentElement.tagName==="OPTGROUP"&&opt.parentElement.disabled);
    if(isDis)row.setAttribute("data-lw-opt-disabled","1");
    row.style.cssText="padding:6px 10px;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:"+(isDis?"default":"pointer")+";opacity:"+(isDis?"0.4":"1")+";background:"+(isSel?"rgba(240,162,104,0.22)":"transparent")+";color:"+(isSel?"#f0a268":"#ece8e3")+";";
    box.appendChild(row);
  }}
  (document.body||document.documentElement).appendChild(box);
  var br=box.getBoundingClientRect();
  var top=rect.bottom+4;
  if(top+br.height>innerHeight-8&&rect.top-br.height-4>=8)top=rect.top-br.height-4;
  var left=Math.max(8,Math.min(innerWidth-br.width-8,rect.left));
  box.style.top=Math.round(Math.max(8,top))+"px";
  box.style.left=Math.round(left)+"px";
  menuEl=box;
  menuSelect=sel;
}}
function scrollAt(target,dx,dy){{
  var el=target&&target.nodeType===1?target:document.documentElement;
  while(el&&el!==document){{
    var cs=getComputedStyle(el);
    var oy=cs.overflowY,ox=cs.overflowX;
    var canY=(oy==="auto"||oy==="scroll"||oy==="overlay")&&el.scrollHeight>el.clientHeight+1;
    var canX=(ox==="auto"||ox==="scroll"||ox==="overlay")&&el.scrollWidth>el.clientWidth+1;
    var moved=false;
    if(dy&&canY){{
      var prevY=el.scrollTop;
      el.scrollTop=prevY+dy;
      if(el.scrollTop!==prevY)moved=true;
    }}
    if(dx&&canX){{
      var prevX=el.scrollLeft;
      el.scrollLeft=prevX+dx;
      if(el.scrollLeft!==prevX)moved=true;
    }}
    if(moved)return;
    el=el.parentElement;
  }}
  var se=document.scrollingElement||document.documentElement;
  if(se){{
    if(dy)se.scrollTop+=dy;
    if(dx)se.scrollLeft+=dx;
  }}
}}
window.addEventListener("keydown",function(e){{if(e.key==="Escape")closeSelectMenu();}});
window.addEventListener("resize",closeSelectMenu);
window.addEventListener("message",function(e){{
  var d=e&&e.data;
  if(e.source!==window.parent||!d)return;
  if(d.type==="lw:we-props"){{
    if(d.props&&typeof d.props==="object"){{
      pendingWeProps=Object.assign({{}},pendingWeProps,d.props);
      applyWePropsTo(weListener,d.props);
    }}
    return;
  }}
  if(d.type==="lw:pointer"||d.type==="lw:pointerdown"||d.type==="lw:pointerup"||d.type==="lw:click"||d.type==="lw:wheel"){{
    if(st.paused||!Number.isFinite(d.x)||!Number.isFinite(d.y)||!innerWidth||!innerHeight)return;
    var x=Math.max(0,Math.min(innerWidth-1,Math.floor(d.x*innerWidth)));
    var y=Math.max(0,Math.min(innerHeight-1,Math.floor(d.y*innerHeight)));
    var target=document.elementFromPoint(x,y)||document;
    if(d.type==="lw:wheel"){{
      var we=new WheelEvent("wheel",{{bubbles:true,cancelable:true,composed:true,view:window,clientX:x,clientY:y,deltaX:Number(d.deltaX)||0,deltaY:Number(d.deltaY)||0,deltaMode:0}});
      var dispatched=target.dispatchEvent(we);
      if(dispatched)scrollAt(target,Number(d.deltaX)||0,Number(d.deltaY)||0);
      return;
    }}
    var init={{bubbles:true,cancelable:true,composed:true,view:window,clientX:x,clientY:y,
      pointerId:1,pointerType:"mouse",isPrimary:true}};
    if(d.type==="lw:pointerdown"){{
      suppressSelect=null;
      if(menuEl&&target!==document&&(!target.closest||!target.closest("[data-lw-select-menu]"))){{
        var hitSel=findSelect(target);
        if(hitSel&&hitSel===menuSelect)suppressSelect=hitSel;
        closeSelectMenu();
      }}
      var r=findRange(target);
      if(r){{
        activeRange=r;
        activeRangeStart=r.value;
        updateRange(r,x);
      }}
      init.buttons=1;
      if(window.PointerEvent)target.dispatchEvent(new PointerEvent("pointerdown",init));
      target.dispatchEvent(new MouseEvent("mousedown",init));
      return;
    }}
    if(d.type==="lw:pointerup"){{
      if(activeRange){{
        var rUp=activeRange;
        var startVal=activeRangeStart;
        activeRange=null;
        activeRangeStart=null;
        updateRange(rUp,x);
        if(rUp.isConnected&&rUp.value!==startVal)rUp.dispatchEvent(new Event("change",{{bubbles:true,composed:true}}));
      }}
      init.buttons=0;
      if(window.PointerEvent)target.dispatchEvent(new PointerEvent("pointerup",init));
      target.dispatchEvent(new MouseEvent("mouseup",init));
      if(d.click&&target!==document&&(!target.closest||!target.closest(":disabled"))){{
        var optRow=target.closest&&target.closest("[data-lw-opt-idx]");
        if(optRow&&menuSelect){{
          if(!optRow.hasAttribute("data-lw-opt-disabled")){{
            var idx=Number(optRow.getAttribute("data-lw-opt-idx"));
            var selTarget=menuSelect;
            closeSelectMenu();
            if(selTarget.isConnected&&Number.isInteger(idx)&&selTarget.selectedIndex!==idx){{
              selTarget.selectedIndex=idx;
              selTarget.dispatchEvent(new Event("input",{{bubbles:true,composed:true}}));
              selTarget.dispatchEvent(new Event("change",{{bubbles:true,composed:true}}));
            }}
          }}
          return;
        }}
        var selHit=findSelect(target);
        if(selHit){{
          if(suppressSelect===selHit){{suppressSelect=null;return;}}
          openSelectMenu(selHit);
          return;
        }}
        init.detail=1;
        if(target.isConnected)target.dispatchEvent(new MouseEvent("click",init));
      }}
      return;
    }}
    if(d.type==="lw:click"){{
      if(target===document||(target.closest&&target.closest(":disabled")))return;
      var optRow2=target.closest&&target.closest("[data-lw-opt-idx]");
      if(optRow2&&menuSelect){{
        if(!optRow2.hasAttribute("data-lw-opt-disabled")){{
          var idx2=Number(optRow2.getAttribute("data-lw-opt-idx"));
          var selTarget2=menuSelect;
          closeSelectMenu();
          if(selTarget2.isConnected&&Number.isInteger(idx2)&&selTarget2.selectedIndex!==idx2){{
            selTarget2.selectedIndex=idx2;
            selTarget2.dispatchEvent(new Event("input",{{bubbles:true,composed:true}}));
            selTarget2.dispatchEvent(new Event("change",{{bubbles:true,composed:true}}));
          }}
        }}
        return;
      }}
      var selHit2=findSelect(target);
      if(selHit2){{openSelectMenu(selHit2);return;}}
      init.detail=1;
      init.buttons=1;
      if(window.PointerEvent)target.dispatchEvent(new PointerEvent("pointerdown",init));
      target.dispatchEvent(new MouseEvent("mousedown",init));
      init.buttons=0;
      if(window.PointerEvent)target.dispatchEvent(new PointerEvent("pointerup",init));
      target.dispatchEvent(new MouseEvent("mouseup",init));
      if(target.isConnected)target.dispatchEvent(new MouseEvent("click",init));
      return;
    }}
    if(activeRange&&activeRange.isConnected)updateRange(activeRange,x);
    init.buttons=Number(d.buttons)||0;
    if(window.PointerEvent)target.dispatchEvent(new PointerEvent("pointermove",init));
    target.dispatchEvent(new MouseEvent("mousemove",init));
    return;
  }}
  if(d.type==="lw:capture-thumb"){{
    captureThumb(0);
    return;
  }}
  if(d.type==="lw:audio-spectrum"){{
    if(audioListener&&Array.isArray(d.data)){{try{{audioListener(d.data);}}catch(_e){{}}}}
    return;
  }}
  if(d.type!=="lw:audio")return;
  if(typeof d.muted==="boolean")st.muted=d.muted;
  if(typeof d.volume==="number"&&Number.isFinite(d.volume))st.volume=Math.max(0,Math.min(1,d.volume));
  if(typeof d.paused==="boolean")st.paused=d.paused;
  applyAll();
}});
function captureThumb(attempt){{
  requestAnimationFrame(function(){{
    try{{
      var src=null,sw=0,sh=0,area=0;
      var canvases=document.querySelectorAll("canvas");
      for(var i=0;i<canvases.length;i++){{
        var c=canvases[i];
        if(!c||!c.width||!c.height)continue;
        var a=c.width*c.height;
        if(a>area){{area=a;src=c;sw=c.width;sh=c.height;}}
      }}
      if(!src){{
        var videos=document.querySelectorAll("video");
        for(var j=0;j<videos.length;j++){{
          var v=videos[j];
          if(v&&v.readyState>=2&&v.videoWidth>0&&v.videoHeight>0){{src=v;sw=v.videoWidth;sh=v.videoHeight;break;}}
        }}
      }}
      if(!src){{
        var imgs=document.querySelectorAll("img");
        for(var k=0;k<imgs.length;k++){{
          var im=imgs[k];
          if(im&&im.complete&&im.naturalWidth>0&&im.naturalHeight>0){{src=im;sw=im.naturalWidth;sh=im.naturalHeight;break;}}
        }}
      }}
      if(!src||!sw||!sh){{
        if(attempt<4)setTimeout(function(){{captureThumb(attempt+1);}},800);
        return;
      }}
      var w=Math.min(640,sw),h=Math.max(1,Math.round(w*sh/sw));
      var out=document.createElement("canvas");
      out.width=w;out.height=h;
      var ctx=out.getContext("2d");
      if(!ctx)return;
      ctx.drawImage(src,0,0,w,h);
      var dark=false;
      try{{
        var px=ctx.getImageData(0,0,w,h).data;
        var step=Math.max(4,Math.floor(px.length/400)*4),bright=0;
        for(var p=0;p<px.length;p+=step){{if(px[p]>6||px[p+1]>6||px[p+2]>6){{bright=1;break;}}}}
        if(!bright)dark=true;
      }}catch(_e){{}}
      if(dark&&attempt<4){{setTimeout(function(){{captureThumb(attempt+1);}},800);return;}}
      var dataUrl=out.toDataURL("image/jpeg",0.84);
      if(dataUrl&&dataUrl.indexOf("data:image/")===0){{
        window.parent.postMessage({{type:"lw:thumb",dataUrl:dataUrl}},"*");
      }}
    }}catch(_e){{}}
  }});
}}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",applyAll);
else applyAll();
}})();</script>"##,
        muted = if muted { "true" } else { "false" },
        vol = vol,
        paused = if paused { "true" } else { "false" },
        initial_props = initial_props,
    )
}

fn serve_web_html(
    request: tiny_http::Request,
    path: &Path,
    muted: bool,
    volume: f32,
    paused: bool,
    web_props: &serde_json::Value,
    storage: String,
) -> std::io::Result<()> {
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() {
        return request.respond(
            Response::from_string("not found").with_status_code(StatusCode(404)),
        );
    }
    // 超过 2MB 或非 UTF-8 的 HTML 直接走原文件流
    if meta.len() > 2 * 1024 * 1024 {
        return serve_file(request, path, "no-cache", None);
    }
    let Ok(mut html) = std::fs::read_to_string(path) else {
        return serve_file(request, path, "no-cache", None);
    };
    let shim = storage + &web_audio_shim(muted, volume, paused, web_props);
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
    )
    .with_chunked_threshold(usize::MAX);
    request.respond(resp)
}

fn serve_file(
    request: tiny_http::Request,
    path: &Path,
    cache_control: &str,
    max_open_range: Option<u64>,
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
        let Some((start, end)) = parse_range(&range_header, len, max_open_range) else {
            headers.push(hdr("Content-Range", &format!("bytes */{len}")));
            let resp = Response::new(
                StatusCode(416),
                headers,
                Box::new(std::io::empty()),
                Some(0),
                None,
            )
            .with_chunked_threshold(usize::MAX);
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
                Box::new(std::io::empty()),
                usize::try_from(n).ok(),
                None,
            )
            .with_chunked_threshold(usize::MAX);
            return request.respond(resp);
        }
        // 流式发送 Range 区间，避免把大视频完整读入内存导致 OOM
        let mut file = std::fs::File::open(path)?;
        file.seek(SeekFrom::Start(start))?;
        let buf_cap = (FILE_READ_BUF_BYTES as u64).min(n).max(8 * 1024) as usize;
        let reader = BufReader::with_capacity(buf_cap, file).take(n);
        let resp = Response::new(
            StatusCode(206),
            headers,
            Box::new(reader),
            usize::try_from(n).ok(),
            None,
        )
        .with_chunked_threshold(usize::MAX);
        return request.respond(resp);
    }

    if is_head {
        let resp = Response::new(
            StatusCode(200),
            headers,
            Box::new(std::io::empty()),
            usize::try_from(len).ok(),
            None,
        )
        .with_chunked_threshold(usize::MAX);
        return request.respond(resp);
    }

    let file = std::fs::File::open(path)?;
    let buf_cap = (FILE_READ_BUF_BYTES as u64).min(len).max(8 * 1024) as usize;
    let reader = BufReader::with_capacity(buf_cap, file);
    let resp = Response::new(
        StatusCode(200),
        headers,
        Box::new(reader),
        usize::try_from(len).ok(),
        None,
    )
    .with_chunked_threshold(usize::MAX);
    request.respond(resp)
}

fn parse_range(value: &str, len: u64, max_open_chunk: Option<u64>) -> Option<(u64, u64)> {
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
        match max_open_chunk {
            Some(cap) if cap > 0 => start.saturating_add(cap.saturating_sub(1)).min(len - 1),
            _ => len - 1,
        }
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
                    let path = Path::new(&w.source);
                    let open_cap = Some(if is_preview {
                        MAX_OPEN_RANGE_PREVIEW
                    } else {
                        MAX_OPEN_RANGE_STREAM
                    });
                    if is_preview {
                        if let Some(bytes) = try_get_cached_video(inner, &w.id, path) {
                            let _ = serve_memory_bytes(bytes, path, request, "no-store", open_cap);
                        } else {
                            let _ = serve_file(request, path, "no-store", open_cap);
                        }
                    } else if use_memory {
                        let _ = serve_memory_video(
                            inner,
                            &w.id,
                            path,
                            request,
                            "no-store",
                            open_cap,
                        );
                    } else {
                        let _ = serve_file(request, path, "no-store", open_cap);
                    }
                }
                Some(w) if w.kind == "image" => {
                    let _ = serve_file(request, Path::new(&w.source), "no-cache", None);
                }
                _ => text_response(request, 404, "no such media"),
            }
        }
        "storage" => {
            let mut request = request;
            let code = crate::web_storage::update(inner, tail, &mut request);
            text_response(request, code, "");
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
                        let web_props = crate::we::build_we_props_payload(&w);
                        let _ = serve_web_html(
                            request,
                            &canon_target,
                            muted,
                            w.volume,
                            paused,
                            &web_props,
                            crate::web_storage::script(inner, &id, token),
                        );
                    } else {
                        let _ = serve_file(request, &canon_target, "no-cache", None);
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
                    let _ = serve_file(request, &path, "public, max-age=3600", None);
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpStream;

    // Run with Playwright on NODE_PATH and Edge installed.
    #[test]
    #[ignore = "requires Edge and Playwright"]
    fn web_panel_survives_new_media_origin() {
        use std::sync::Mutex;
        let dir = std::env::temp_dir().join(format!("lw-panel-{}", random_token()));
        std::fs::create_dir(&dir).unwrap();
        let mut wp = crate::we::import("wallpapers/blackhole").unwrap().wallpaper;
        wp.id = "builtin-blackhole".into();
        wp.web_props.insert("bhstyle".into(), serde_json::json!("pantagruel"));
        let mut data = crate::store::StoreData::default();
        data.wallpapers.push(wp.clone());
        wp.id = "web-second".into();
        data.wallpapers.push(wp);
        for phase in ["write", "read"] {
            let inner = Arc::new(Inner {
                store: Mutex::new(data.clone()),
                save_lock: Mutex::new(()),
                store_path: dir.join("library.json"),
                data_dir: dir.clone(),
                thumbs_dir: dir.clone(),
                media: Mutex::default(),
                runtime: Mutex::default(),
                video_cache: Mutex::default(),
                audio_reload_seq: Default::default(),
            });
            let info = start(inner.clone()).unwrap();
            *inner.media.lock().unwrap() = info.clone();
            let status = std::process::Command::new("node")
                .arg("../scripts/check-web-panel.cjs")
                .arg(phase)
                .env("LW_TEST_BASE", info.base)
                .status().unwrap();
            assert!(status.success(), "panel {phase} failed");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn parse_range_caps_open_ended_without_affecting_closed_or_suffix() {
        // 开放式 Range 受上限约束
        assert_eq!(
            parse_range("bytes=0-", 10 * 1024 * 1024, Some(2 * 1024 * 1024)),
            Some((0, 2 * 1024 * 1024 - 1))
        );
        // 小于上限时完整返回到末尾
        assert_eq!(
            parse_range("bytes=0-", 100 * 1024, Some(2 * 1024 * 1024)),
            Some((0, 100 * 1024 - 1))
        );
        // 显式闭区间不被截断
        assert_eq!(
            parse_range("bytes=1024-5242879", 10 * 1024 * 1024, Some(2 * 1024 * 1024)),
            Some((1024, 5_242_879))
        );
        // 后缀区间不被截断
        assert_eq!(
            parse_range("bytes=-4096", 10 * 1024 * 1024, Some(1024)),
            Some((10 * 1024 * 1024 - 4096, 10 * 1024 * 1024 - 1))
        );
        // 越界返回 None
        assert_eq!(parse_range("bytes=2000-", 1000, Some(500)), None);
    }

    #[test]
    fn serve_file_emits_content_length_without_chunked_and_handles_head() {
        let mut temp_path = std::env::temp_dir();
        temp_path.push(format!(
            "lumawall-media-test-{}-{}.mp4",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let payload = vec![0xABu8; 128 * 1024];
        std::fs::write(&temp_path, &payload).expect("write temp file");

        let server = Server::http("127.0.0.1:0").expect("bind test server");
        let port = server.server_addr().to_ip().unwrap().port();
        let path_for_srv = temp_path.clone();

        let handle = std::thread::spawn(move || {
            for _ in 0..2 {
                let req = server.recv().expect("recv req");
                serve_file(req, &path_for_srv, "no-store", Some(64 * 1024)).expect("serve_file");
            }
        });

        // 1. GET Range: bytes=0- -> 206, Content-Length: 65536, no chunked
        {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect GET");
            write!(
                stream,
                "GET /test HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nRange: bytes=0-\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            let mut raw = Vec::new();
            stream.read_to_end(&mut raw).unwrap();
            let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            let headers_str = String::from_utf8_lossy(&raw[..split]);
            let body = &raw[split + 4..];

            assert!(headers_str.starts_with("HTTP/1.1 206"), "{headers_str}");
            assert!(
                headers_str.to_ascii_lowercase().contains("content-length: 65536"),
                "{headers_str}"
            );
            assert!(
                headers_str.contains("Content-Range: bytes 0-65535/131072"),
                "{headers_str}"
            );
            assert!(headers_str.contains("Cache-Control: no-store"), "{headers_str}");
            assert!(
                !headers_str.to_ascii_lowercase().contains("transfer-encoding: chunked"),
                "{headers_str}"
            );
            assert_eq!(body.len(), 65536);
        }

        // 2. HEAD Range: bytes=0- -> 206, Content-Length: 65536, empty body
        {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect HEAD");
            write!(
                stream,
                "HEAD /test HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nRange: bytes=0-\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            let mut raw = Vec::new();
            stream.read_to_end(&mut raw).unwrap();
            let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            let headers_str = String::from_utf8_lossy(&raw[..split]);
            let body = &raw[split + 4..];

            assert!(headers_str.starts_with("HTTP/1.1 206"), "{headers_str}");
            assert!(
                headers_str.to_ascii_lowercase().contains("content-length: 65536"),
                "{headers_str}"
            );
            assert!(body.is_empty(), "HEAD body should be empty, got {}", body.len());
        }

        handle.join().unwrap();
        let _ = std::fs::remove_file(&temp_path);
    }

    #[test]
    fn inline_json_escapes_script_breakers_and_shim_contains_hooks() {
        let val = serde_json::json!({
            "msg": "</script><script>alert(1)&",
        });
        let safe = safe_inline_json(&val);
        assert!(!safe.contains("</script>"));
        assert!(safe.contains("\\u003c/script\\u003e"));
        assert!(safe.contains("\\u0026"));

        let shim = web_audio_shim(false, 0.8, false, &val);
        assert!(shim.contains("wallpaperPropertyListener"));
        assert!(shim.contains("lw:pointerdown"));
        assert!(shim.contains("lw:wheel"));
        assert!(shim.contains("data-lw-select-menu"));
        assert!(shim.contains("lw:capture-thumb"));
        assert!(shim.contains("lw:thumb"));
    }
}
