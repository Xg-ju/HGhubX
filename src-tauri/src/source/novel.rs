//! 小说源：与视频源同一包格式（`SourcePackage` v1，`manifest.kind = "novel"`）。
//!
//! 小说源与视频源共用 manifest 结构、QuickJS 沙箱、host API、图片路由与
//! 导入输入形状（远程 URL、包 JSON、`hghubx-src://` 分享码、多源包、
//! 订阅清单），区别只在方法集（home/category/search/detail/pages）与
//! 管理列表分开：小说包存 `<app_data_dir>/novel_sources/<id>.json`，
//! 不进视频源注册表，视频源安装路径也会拒绝小说包（见 `store.rs`）。
//! 旧 iDuanJu 插件格式已移除：升级后旧格式文件在列举时清理，不留僵尸条目；
//! 书架/进度在前端按源 id 保存，新源沿用旧 id 即可续上。

use super::manifest::{
    decode_package_input, is_safe_id, validate_package, SourcePackage,
    MAX_IMPORT_PAYLOAD_BYTES,
};
use super::runtime::{host_http_request, invoke_source_with_ctx, no_cache_headers};
use super::store::SourceMediaPolicy;
use super::store_arc;
use once_cell::sync::Lazy;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

static NOVEL_DIR: RwLock<Option<PathBuf>> = RwLock::new(None);

/// 同一源串行调用：源脚本有模块级镜像/预算状态，并发会互相踩。
static CALL_LOCKS: Lazy<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

const MAX_SUBSCRIPTION_SOURCES: usize = 64;
const NOVEL_METHODS: [&str; 5] = ["home", "category", "search", "detail", "pages"];

pub(crate) fn bind(app_data_dir: &Path) {
    let dir = app_data_dir.join("novel_sources");
    if let Ok(mut guard) = NOVEL_DIR.write() {
        *guard = Some(dir);
    }
}

fn novel_dir() -> Option<PathBuf> {
    NOVEL_DIR.read().ok().and_then(|guard| guard.clone())
}

#[derive(Debug, Clone, Serialize)]
pub struct NovelSourceInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub adult: bool,
    pub description: String,
    pub tags: Vec<String>,
    pub origins: Vec<String>,
    #[serde(rename = "updateUrls")]
    pub update_urls: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct NovelImportResult {
    pub imported: Vec<NovelSourceInfo>,
    pub skipped: usize,
}

fn info_of(package: &SourcePackage) -> NovelSourceInfo {
    NovelSourceInfo {
        id: package.manifest.id.clone(),
        name: package.manifest.name.trim().to_string(),
        version: package.manifest.version.clone(),
        adult: package.manifest.adult,
        description: package.manifest.description.clone(),
        tags: package.manifest.tags.clone(),
        origins: package.manifest.network.origins.clone(),
        update_urls: package.update_urls.clone(),
    }
}

fn package_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.json"))
}

/// 校验并确认是小说包：与视频源同一 `validate_package`，再查 kind。
fn ensure_novel_package(package: &SourcePackage) -> Result<(), String> {
    validate_package(package)?;
    if !package.manifest.is_novel() || !package.manifest.capabilities.novel {
        return Err(crate::i18n_err::key("error.novelImportInvalid"));
    }
    Ok(())
}

fn store_package(package: &SourcePackage) -> Result<(), String> {
    let dir = novel_dir().ok_or_else(|| crate::i18n_err::key("error.novelSourceNotFound"))?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = package_path(&dir, &package.manifest.id);
    let tmp = dir.join(format!(".{}.json.tmp", package.manifest.id));
    let text = serde_json::to_string(package).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

fn load_package(id: &str) -> Result<Arc<SourcePackage>, String> {
    if !is_safe_id(id) {
        return Err(crate::i18n_err::key("error.novelSourceNotFound"));
    }
    let dir = novel_dir().ok_or_else(|| crate::i18n_err::key("error.novelSourceNotFound"))?;
    let text = std::fs::read_to_string(package_path(&dir, id))
        .map_err(|_| crate::i18n_err::key("error.novelSourceNotFound"))?;
    let package: SourcePackage =
        serde_json::from_str(&text).map_err(|_| crate::i18n_err::key("error.novelImportInvalid"))?;
    ensure_novel_package(&package)?;
    Ok(Arc::new(package))
}

/// 列举已装小说源；旧 iDuanJu 插件格式文件顺手清理（格式已移除）。
fn list_packages() -> Vec<Arc<SourcePackage>> {
    let Some(dir) = novel_dir() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut packages = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        match serde_json::from_str::<SourcePackage>(&text) {
            Ok(package) if ensure_novel_package(&package).is_ok() => {
                packages.push(Arc::new(package));
            }
            _ => {
                /* 旧格式或损坏文件：删掉，避免僵尸条目与反复解析失败。 */
                let _ = std::fs::remove_file(&path);
            }
        }
    }
    packages.sort_by(|a, b| a.manifest.name.cmp(&b.manifest.name));
    packages
}

/// `/img?sid=<小说源 id>` 的图片策略：与视频源同一构造（manifest.media）。
pub(crate) fn media_policy(source_id: &str) -> Option<Arc<SourceMediaPolicy>> {
    let package = load_package(source_id).ok()?;
    Some(Arc::new(SourceMediaPolicy::from_package(&package)))
}

async fn fetch_text(url: &str) -> Result<String, String> {
    let resp = host_http_request(
        "GET",
        url,
        &no_cache_headers(),
        None,
        None,
        MAX_IMPORT_PAYLOAD_BYTES,
        30,
    )
    .await?;
    let status = resp.get("status").and_then(Value::as_u64).unwrap_or(0);
    if !(200..300).contains(&status) {
        return Err(crate::i18n_err::fmt1("error.novelImportFetchFailed", status));
    }
    Ok(resp
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string())
}

fn as_str(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string()
}

/// 从一份已取到的文本里收集小说包：单包 / 分享码 / 多源包 / 订阅清单。
/// 订阅清单形状与视频源订阅对照：`{sources: [{url, kind?, ...}]}`，
/// 也接受裸 URL 数组；非小说条目计入 skipped。
async fn collect_packages(
    text: &str,
    depth: usize,
    progress: Option<&tauri::ipc::Channel<Value>>,
) -> Result<(Vec<SourcePackage>, usize), String> {
    let trimmed = text.trim();
    /* 单包 JSON 或 hghubx-src:// 分享码（与视频源同一解码路径）。 */
    if let Ok(package) = decode_package_input(trimmed) {
        ensure_novel_package(&package)?;
        return Ok((vec![package], 0));
    }
    let parsed: Value = serde_json::from_str(trimmed)
        .map_err(|_| crate::i18n_err::key("error.novelImportInvalid"))?;

    /* 多源包：{bundleVersion, sources: [SourcePackage, ...]}，只取小说包。 */
    if parsed.get("bundleVersion").is_some() {
        let entries = parsed
            .get("sources")
            .and_then(Value::as_array)
            .cloned()
            .ok_or_else(|| crate::i18n_err::key("error.novelImportInvalid"))?;
        if entries.len() > MAX_SUBSCRIPTION_SOURCES {
            return Err(crate::i18n_err::key("error.novelImportInvalid"));
        }
        let mut packages = Vec::new();
        let mut skipped = 0usize;
        for entry in entries {
            match serde_json::from_value::<SourcePackage>(entry) {
                Ok(package) if ensure_novel_package(&package).is_ok() => packages.push(package),
                _ => skipped += 1,
            }
        }
        if let Some(channel) = progress {
            let total = packages.len() + skipped;
            let _ = channel.send(json!({ "done": total, "total": total }));
        }
        return Ok((packages, skipped));
    }

    /* 订阅清单：{sources: [{url, kind}]} 或裸数组，只跟一层链接。 */
    let entries = match parsed.get("sources").and_then(Value::as_array) {
        Some(list) => list.clone(),
        None => match parsed.as_array() {
            Some(list) => list.clone(),
            None => return Err(crate::i18n_err::key("error.novelImportInvalid")),
        },
    };
    if entries.len() > MAX_SUBSCRIPTION_SOURCES || depth > 0 {
        return Err(crate::i18n_err::key("error.novelImportInvalid"));
    }
    let mut packages = Vec::new();
    let mut skipped = 0usize;
    let mut first_error: Option<String> = None;
    if let Some(channel) = progress {
        let _ = channel.send(json!({ "done": 0, "total": entries.len() }));
    }
    for (index, entry) in entries.iter().enumerate() {
        let (url, kind) = if let Some(raw) = entry.as_str() {
            (raw.trim().to_string(), String::new())
        } else {
            (
                as_str(entry.get("url").or_else(|| entry.get("manifest"))),
                as_str(entry.get("kind").or_else(|| entry.get("type"))),
            )
        };
        if (!kind.is_empty() && !kind.eq_ignore_ascii_case("novel"))
            || (!url.starts_with("https://") && !url.starts_with("http://"))
        {
            skipped += 1;
        } else match fetch_text(&url).await {
            Ok(package_text) => match Box::pin(collect_packages(&package_text, depth + 1, None)).await {
                Ok((mut found, inner_skipped)) => {
                    packages.append(&mut found);
                    skipped += inner_skipped;
                }
                Err(err) => {
                    if first_error.is_none() {
                        first_error = Some(err);
                    }
                }
            },
            Err(err) => {
                if first_error.is_none() {
                    first_error = Some(err);
                }
            }
        }
        if let Some(channel) = progress {
            let _ = channel.send(json!({ "done": index + 1, "total": entries.len() }));
        }
    }
    if packages.is_empty() {
        if let Some(err) = first_error {
            return Err(err);
        }
        return Err(crate::i18n_err::key("error.novelNoSourcesInSubscription"));
    }
    Ok((packages, skipped))
}

#[tauri::command]
pub async fn novel_list_sources() -> Result<Vec<NovelSourceInfo>, String> {
    Ok(list_packages().iter().map(|package| info_of(package)).collect())
}

#[tauri::command]
pub async fn novel_import_sources(
    input: String,
    on_progress: Option<tauri::ipc::Channel<Value>>,
) -> Result<NovelImportResult, String> {
    let trimmed = input.trim().to_string();
    if trimmed.is_empty() {
        return Err(crate::i18n_err::key("error.novelImportInvalid"));
    }
    let text = if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        fetch_text(&trimmed).await?
    } else {
        trimmed
    };
    let (packages, skipped) = collect_packages(&text, 0, on_progress.as_ref()).await?;
    let mut imported = Vec::new();
    for package in &packages {
        store_package(package)?;
        imported.push(info_of(package));
    }
    Ok(NovelImportResult { imported, skipped })
}

#[tauri::command]
pub async fn novel_remove_source(plugin_id: String) -> Result<(), String> {
    if !is_safe_id(&plugin_id) {
        return Err(crate::i18n_err::key("error.novelSourceNotFound"));
    }
    let dir = novel_dir().ok_or_else(|| crate::i18n_err::key("error.novelSourceNotFound"))?;
    match std::fs::remove_file(package_path(&dir, &plugin_id)) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            Err(crate::i18n_err::key("error.novelSourceNotFound"))
        }
        Err(err) => Err(err.to_string()),
    }
}

fn clean_source_error(err: String) -> String {
    let mut message = err.trim().to_string();
    for prefix in ["SRC_RUNTIME: ", "SRC_UNSUPPORTED: ", "SRC_PARSE: "] {
        if let Some(rest) = message.strip_prefix(prefix) {
            message = rest.trim().to_string();
        }
    }
    if message == "SRC_TIMEOUT" {
        return crate::i18n_err::key("error.novelLoadTimeout");
    }
    message
}

#[tauri::command]
pub async fn novel_plugin_call(
    plugin_id: String,
    method: String,
    args_json: String,
) -> Result<String, String> {
    if !NOVEL_METHODS.contains(&method.as_str()) {
        return Err(crate::i18n_err::key("error.novelImportInvalid"));
    }
    let input: Value = if args_json.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str(&args_json)
            .map_err(|_| crate::i18n_err::key("error.novelImportInvalid"))?
    };
    let package = load_package(&plugin_id)?;
    let base_override = package
        .manifest
        .network
        .origins
        .iter()
        .find(|origin| !origin.contains('*'))
        .cloned();

    let lock = {
        let mut locks = CALL_LOCKS.lock().unwrap_or_else(|e| e.into_inner());
        locks
            .entry(plugin_id.clone())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    };
    let _guard = lock.lock().await;
    let result = invoke_source_with_ctx(
        store_arc(),
        package,
        &method,
        input,
        None,
        base_override,
        Some(20),
    )
    .await
    .map_err(clean_source_error)?;
    serde_json::to_string(&result).map_err(|e| e.to_string())
}
