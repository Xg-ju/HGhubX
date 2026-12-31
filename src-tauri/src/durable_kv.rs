//! 关键前端数据的可靠落盘镜像。
//!
//! 历史/进度/收藏等数据在前端存 localStorage；iOS WKWebView 的
//! localStorage 落盘是异步的，杀后台可能丢最近写入（用户实测历史丢失）。
//! 前端把白名单键的每次写入同步镜像到这里，落到 app_data_dir 的文件
//! （临时文件 + fsync + rename 原子替换），启动时再水合回 localStorage。
//! 凭据/Cookie 类键不进这里（前端白名单与此处校验双重拦截）。

use once_cell::sync::Lazy;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

static KV_PATH: Lazy<Mutex<Option<PathBuf>>> = Lazy::new(|| Mutex::new(None));
static KV_LOCK: Mutex<()> = Mutex::new(());

const MAX_VALUE_BYTES: usize = 16 * 1024 * 1024;

pub fn bind(data_dir: &Path) {
    if let Ok(mut slot) = KV_PATH.lock() {
        *slot = Some(data_dir.join("durable-kv.json"));
    }
}

fn kv_path() -> Option<PathBuf> {
    KV_PATH.lock().ok().and_then(|slot| slot.clone())
}

fn key_allowed(key: &str) -> bool {
    key.starts_with("hghubx_")
        && key.len() <= 128
        && !key.contains("credential")
        && !key.contains("cookie")
        && !key.contains("token")
}

fn read_all(path: &Path) -> HashMap<String, String> {
    let Ok(text) = std::fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, String>>(&text).unwrap_or_default()
}

fn write_all(path: &Path, map: &HashMap<String, String>) -> Result<(), String> {
    let text = serde_json::to_string(map).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    {
        let mut file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
        file.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
    }
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        if let Some(dir) = path.parent() {
            if let Ok(dir_file) = std::fs::File::open(dir) {
                let _ = dir_file.sync_all();
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn durable_kv_get_all() -> HashMap<String, String> {
    let _guard = KV_LOCK.lock();
    match kv_path() {
        Some(path) => read_all(&path),
        None => HashMap::new(),
    }
}

#[tauri::command]
pub fn durable_kv_set(key: String, value: Option<String>) -> Result<(), String> {
    if !key_allowed(&key) {
        return Err("key not allowed".to_string());
    }
    if let Some(v) = &value {
        if v.len() > MAX_VALUE_BYTES {
            return Err("value too large".to_string());
        }
    }
    let _guard = KV_LOCK.lock();
    let Some(path) = kv_path() else {
        return Err("durable kv not bound".to_string());
    };
    let mut map = read_all(&path);
    match value {
        Some(v) => {
            if map.get(&key) == Some(&v) {
                return Ok(());
            }
            map.insert(key, v);
        }
        None => {
            if map.remove(&key).is_none() {
                return Ok(());
            }
        }
    }
    write_all(&path, &map)
}
