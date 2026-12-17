use crate::{app::Inner, media::is_safe_id};
use std::{collections::BTreeMap, fs, io::Read, path::Path, sync::Mutex};
use tiny_http::{Method, Request};

const LIMIT: usize = 5 * 1024 * 1024;
static WRITER: Mutex<()> = Mutex::new(());
type Entries = BTreeMap<String, String>;

fn read(file: &Path) -> std::io::Result<Entries> {
    match fs::read(file) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Entries::new()),
        Err(e) => Err(e),
    }
}

fn file(inner: &Inner, id: &str) -> std::path::PathBuf {
    inner
        .data_dir
        .join("web-storage")
        .join(format!("wp-{id}.json"))
}

pub fn script(inner: &Inner, id: &str, token: &str) -> String {
    if !is_safe_id(id) {
        return String::new();
    }
    let entries = match read(&file(inner, id)) {
        Ok(values) => values,
        Err(e) => {
            inner.set_error(format!("读取网页壁纸设置失败: {e}"));
            return String::new();
        }
    };
    let json =
        crate::media::safe_inline_json(&serde_json::json!(entries.into_iter().collect::<Vec<_>>()));
    let js = include_str!("web-storage.js");
    format!(r#"<script>{js}("/{token}/storage/{id}",{json});</script>"#)
}

pub fn remove(inner: &Inner, id: &str) {
    let _guard = WRITER.lock().unwrap_or_else(|e| e.into_inner());
    if is_safe_id(id) {
        let _ = fs::remove_file(file(inner, id));
    }
}

pub fn update(inner: &Inner, id: &str, req: &mut Request) -> u16 {
    if !is_safe_id(id) || req.method() != &Method::Post {
        return 400;
    }
    let origin = format!("http://127.0.0.1:{}", inner.media.lock().unwrap().port);
    if !req
        .headers()
        .iter()
        .any(|h| h.field.equiv("Origin") && h.value.as_str() == origin)
    {
        return 403;
    }
    let mut bytes = Vec::new();
    if req
        .as_reader()
        .take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return 400;
    }
    if bytes.len() > LIMIT {
        return 413;
    }
    let Ok((key, value)) = serde_json::from_slice::<(Option<String>, Option<String>)>(&bytes)
    else {
        return 400;
    };
    let _guard = WRITER.lock().unwrap_or_else(|e| e.into_inner());
    if !inner
        .store
        .lock()
        .ok()
        .is_some_and(|s| s.get(id).is_some_and(|w| w.kind == "web"))
    {
        return 404;
    }
    let path = file(inner, id);
    let result = (|| -> std::io::Result<u16> {
        let mut entries = read(&path)?;
        match (key, value) {
            (Some(k), Some(v)) => {
                entries.insert(k, v);
            }
            (Some(k), None) => {
                entries.remove(&k);
            }
            (None, None) => entries.clear(),
            _ => return Ok(400),
        }
        let json = serde_json::to_vec(&entries)?;
        if json.len() > LIMIT {
            return Ok(413);
        }
        fs::create_dir_all(path.parent().unwrap())?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, json)?;
        fs::rename(tmp, path)?;
        Ok(200)
    })();
    result.unwrap_or_else(|e| {
        inner.set_error(format!("保存网页壁纸设置失败: {e}"));
        500
    })
}
