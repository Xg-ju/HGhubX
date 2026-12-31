//! iDuanJu 漫画插件兼容层。
//!
//! 用户导入的漫画插件（`.idjplugin`：manifest + main.js）在这里被合成为
//! HGhubX `SourcePackage`，复用既有 QuickJS 沙箱、白名单 fetch 与 htmlQuery，
//! 不新写运行时。垫片 prelude 把插件的 `host.http.request` / `host.html.parse`
//! / `host.error` / `host.log` 映射到宿主 `host.fetch` / `host.htmlQuery`。
//! 插件包本体存 `<app_data_dir>/manga_sources/<id>.json`，与视频源分开，
//! 不进视频源列表；图片走既有 `/img` 路由，`sid` 传插件 id 时由
//! `media_policy` 提供 Referer 策略。

use super::manifest::{validate_package, ImageHeadersPolicy, SourcePackage, MAX_IMPORT_PAYLOAD_BYTES};
use super::runtime::{host_http_request, invoke_source_with_ctx};
use super::store::SourceMediaPolicy;
use super::store_arc;
use once_cell::sync::Lazy;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

static MANGA_DIR: RwLock<Option<PathBuf>> = RwLock::new(None);

/// 同一插件串行调用：插件有模块级预算计时与镜像状态，并发会互相踩。
static CALL_LOCKS: Lazy<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

const MAX_SUBSCRIPTION_PLUGINS: usize = 64;
const MANGA_METHODS: [&str; 6] = ["home", "category", "search", "detail", "pages", "filterPanel"];

pub(crate) fn bind(app_data_dir: &Path) {
    let dir = app_data_dir.join("manga_sources");
    if let Ok(mut guard) = MANGA_DIR.write() {
        *guard = Some(dir);
    }
}

fn manga_dir() -> Option<PathBuf> {
    MANGA_DIR.read().ok().and_then(|guard| guard.clone())
}

#[derive(Debug, Clone, Serialize)]
pub struct MangaSourceInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub adult: bool,
    pub description: String,
}

#[derive(Debug, Serialize)]
pub struct MangaImportResult {
    pub imported: Vec<MangaSourceInfo>,
    pub skipped: usize,
}

struct MangaPlugin {
    info: MangaSourceInfo,
    http_domains: Vec<String>,
    media_domains: Vec<String>,
    code: String,
    raw: Value,
}

fn as_str(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string()
}

fn domain_list(manifest: &Value, key: &str) -> Vec<String> {
    manifest
        .get("permissions")
        .and_then(|p| p.get(key))
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// 插件 id 只允许安全字符，既作文件名也作图片 sid。
fn is_safe_plugin_id(id: &str) -> bool {
    id.len() >= 3
        && id.len() <= 96
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'_'))
        && !id.starts_with('.')
        && !id.ends_with('.')
        && !id.contains("..")
}

fn parse_plugin_package(raw: Value) -> Result<MangaPlugin, String> {
    let manifest = raw
        .get("manifest")
        .cloned()
        .ok_or_else(|| crate::i18n_err::key("error.mangaImportInvalid"))?;
    if as_str(manifest.get("type")) != "comic" {
        return Err(crate::i18n_err::key("error.mangaImportInvalid"));
    }
    let id = as_str(manifest.get("id"));
    let name = as_str(manifest.get("name"));
    if !is_safe_plugin_id(&id) || name.is_empty() || name.chars().count() > 80 {
        return Err(crate::i18n_err::key("error.mangaImportInvalid"));
    }
    let entry = {
        let entry = as_str(manifest.get("entry"));
        if entry.is_empty() {
            "main.js".to_string()
        } else {
            entry
        }
    };
    let code = raw
        .get("files")
        .and_then(|files| files.get(&entry))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if code.trim().is_empty() || code.len() > 2 * 1024 * 1024 {
        return Err(crate::i18n_err::key("error.mangaImportInvalid"));
    }
    Ok(MangaPlugin {
        info: MangaSourceInfo {
            id,
            name,
            version: as_str(manifest.get("version")),
            adult: manifest
                .get("adult")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            description: as_str(manifest.get("description")),
        },
        http_domains: domain_list(&manifest, "http"),
        media_domains: domain_list(&manifest, "media"),
        code,
        raw,
    })
}

fn plugin_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.json"))
}

fn store_plugin(plugin: &MangaPlugin) -> Result<(), String> {
    let dir = manga_dir().ok_or_else(|| crate::i18n_err::key("error.mangaSourceNotFound"))?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = plugin_path(&dir, &plugin.info.id);
    let tmp = dir.join(format!(".{}.json.tmp", plugin.info.id));
    let text = serde_json::to_string(&plugin.raw).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

fn load_plugin(id: &str) -> Result<MangaPlugin, String> {
    if !is_safe_plugin_id(id) {
        return Err(crate::i18n_err::key("error.mangaSourceNotFound"));
    }
    let dir = manga_dir().ok_or_else(|| crate::i18n_err::key("error.mangaSourceNotFound"))?;
    let text = std::fs::read_to_string(plugin_path(&dir, id))
        .map_err(|_| crate::i18n_err::key("error.mangaSourceNotFound"))?;
    let raw: Value =
        serde_json::from_str(&text).map_err(|_| crate::i18n_err::key("error.mangaImportInvalid"))?;
    parse_plugin_package(raw)
}

fn list_plugins() -> Vec<MangaPlugin> {
    let Some(dir) = manga_dir() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut plugins = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(raw) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        if let Ok(plugin) = parse_plugin_package(raw) {
            plugins.push(plugin);
        }
    }
    plugins.sort_by(|a, b| a.info.name.cmp(&b.info.name));
    plugins
}

/// 插件 permissions 里的域名（`example.com` / `*.example.com`）转宿主 origin。
fn domain_to_origin(domain: &str) -> Option<String> {
    let trimmed = domain
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/');
    let (wildcard, host) = match trimmed.strip_prefix("*.") {
        Some(rest) => (true, rest),
        None => (false, trimmed),
    };
    let valid = host.contains('.')
        && host.len() <= 253
        && host
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-'))
        && !host.starts_with('.')
        && !host.ends_with('.')
        && !host.contains("..");
    if !valid {
        return None;
    }
    Some(if wildcard {
        format!("https://*.{host}")
    } else {
        format!("https://{host}")
    })
}

fn origins_from(domains: &[String]) -> Vec<String> {
    let mut origins: Vec<String> = Vec::new();
    for domain in domains {
        if let Some(origin) = domain_to_origin(domain) {
            if !origins.contains(&origin) {
                origins.push(origin);
            }
        }
    }
    origins.truncate(64);
    origins
}

fn semver_or_default(version: &str) -> String {
    let parts: Vec<&str> = version.split('.').collect();
    let valid = parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()));
    if valid {
        version.to_string()
    } else {
        "1.0.0".to_string()
    }
}

/// 垫片 prelude：把 iDuanJu 插件的 host 形状映射到宿主 host。
/// 插件代码随后以 `host` 形参遮蔽全局宿主对象执行。
const IDJ_PRELUDE_JS: &str = r##"
const __hgHost = host;
function __idjWrapNode(item) {
  return {
    text: function () { return item && item.text ? String(item.text) : ""; },
    attr: function (name) {
      const attrs = (item && item.attrs) || {};
      const value = attrs[name];
      return value === undefined || value === null ? null : String(value);
    },
    html: function () { return item && item.html ? String(item.html) : ""; },
    select: function (selector) {
      const inner = item && item.html ? String(item.html) : "";
      if (!inner) return [];
      return __hgHost.htmlQuery(inner, String(selector)).map(__idjWrapNode);
    },
    selectFirst: function (selector) {
      const inner = item && item.html ? String(item.html) : "";
      if (!inner) return null;
      const found = __hgHost.htmlQuery(inner, String(selector));
      return found.length ? __idjWrapNode(found[0]) : null;
    },
  };
}
const __idjHost = {
  http: {
    request: async function (req) {
      const request = req || {};
      const res = __hgHost.fetch({
        url: String(request.url || ""),
        method: String(request.method || "GET"),
        headers: request.headers || {},
        timeoutMs: Number(request.timeout) > 0 ? Number(request.timeout) : 20000,
      });
      const text = res && res.text != null ? String(res.text) : "";
      return {
        status: Number((res && res.status) || 0),
        ok: Boolean(res && res.ok),
        url: res && res.url ? String(res.url) : String(request.url || ""),
        headers: (res && res.headers) || {},
        text: text,
        body: text,
      };
    },
  },
  html: {
    parse: function (html) {
      const source = String(html == null ? "" : html);
      return {
        text: function () { return ""; },
        attr: function () { return null; },
        html: function () { return source; },
        select: function (selector) {
          return __hgHost.htmlQuery(source, String(selector)).map(__idjWrapNode);
        },
        selectFirst: function (selector) {
          const found = __hgHost.htmlQuery(source, String(selector));
          return found.length ? __idjWrapNode(found[0]) : null;
        },
      };
    },
  },
  error: function (code, message) {
    const err = new Error(String(message || code || "plugin error"));
    err.code = String(code || "");
    return err;
  },
  log: function () {},
};
try {
  if (typeof globalThis.setTimeout !== "function") {
    globalThis.setTimeout = function () { return 0; };
    globalThis.clearTimeout = function () {};
  }
} catch (e) {}
try {
  if (typeof globalThis.console !== "object" || !globalThis.console) {
    globalThis.console = { log: function () {}, warn: function () {}, error: function () {} };
  }
} catch (e) {}
"##;

fn synthesize_package(plugin: &MangaPlugin) -> Result<Arc<SourcePackage>, String> {
    let origins = origins_from(&plugin.http_domains);
    let mut media_origins = origins_from(&plugin.media_domains);
    for origin in &origins {
        if !media_origins.contains(origin) {
            media_origins.push(origin.clone());
        }
    }
    media_origins.truncate(64);
    /* 图片防盗链：Referer 用首个业务域；允许附带 Referer 的图片域包含
       声明域及其子域（插件实测图片常在未声明的子域上）。 */
    let first_origin = origins
        .iter()
        .find(|origin| !origin.contains('*'))
        .cloned()
        .unwrap_or_default();
    let mut image_hosts = media_origins.clone();
    for origin in &origins {
        if let Some(host) = origin.strip_prefix("https://") {
            if !host.starts_with('*') {
                let wildcard = format!("https://*.{host}");
                if !image_hosts.contains(&wildcard) {
                    image_hosts.push(wildcard);
                }
            }
        }
    }
    image_hosts.truncate(64);
    let media = if first_origin.is_empty() {
        Value::Null
    } else {
        json!({
            "imageHosts": image_hosts,
            "imageHeaders": { "Referer": format!("{first_origin}/") },
            "coverAspect": "portrait",
        })
    };

    let body = if plugin.code.contains("export default") {
        let transformed = plugin.code.replacen("export default", "return", 1);
        format!("module.exports = (function (host) {{\n{transformed}\n}})(__idjHost);")
    } else {
        format!("(function (host) {{\n{}\n}})(__idjHost);", plugin.code)
    };
    let code = format!("{IDJ_PRELUDE_JS}\n{body}");

    let package_json = json!({
        "schemaVersion": 1,
        "manifest": {
            "schemaVersion": 1,
            "id": plugin.info.id,
            "name": plugin.info.name,
            "version": semver_or_default(&plugin.info.version),
            "apiVersion": "1",
            "description": plugin.info.description,
            "author": "",
            "runtime": { "kind": "quickjs", "entry": "inline" },
            "network": {
                "origins": origins,
                "mediaOrigins": media_origins,
                "publishOrigins": [],
            },
            "capabilities": {
                "home": true,
                "search": true,
                "catalog": { "categories": true, "tags": false, "rankings": false, "authors": false },
                "detail": { "episodes": true, "related": false, "comments": false },
                "playback": { "hls": false, "mp4": false, "flv": false, "subtitles": false, "qualities": false, "danmaku": false },
                "posts": true,
                "account": false,
                "lines": false,
            },
            "media": media,
        },
        "code": code,
        "updateUrls": [],
    });
    let package: SourcePackage = serde_json::from_value(package_json)
        .map_err(|_| crate::i18n_err::key("error.mangaImportInvalid"))?;
    validate_package(&package)?;
    Ok(Arc::new(package))
}

/// `/img?sid=<漫画插件 id>` 的图片策略：默认 Referer 用首个业务域，
/// 附带范围与合成包的 imageHosts 一致。
pub(crate) fn media_policy(plugin_id: &str) -> Option<Arc<SourceMediaPolicy>> {
    let plugin = load_plugin(plugin_id).ok()?;
    let origins = origins_from(&plugin.http_domains);
    let first_origin = origins
        .iter()
        .find(|origin| !origin.contains('*'))
        .cloned()
        .unwrap_or_default();
    if first_origin.is_empty() {
        return None;
    }
    let mut allowed_origins = origins_from(&plugin.media_domains);
    for origin in &origins {
        if !allowed_origins.contains(origin) {
            allowed_origins.push(origin.clone());
        }
        if let Some(host) = origin.strip_prefix("https://") {
            if !host.starts_with('*') {
                let wildcard = format!("https://*.{host}");
                if !allowed_origins.contains(&wildcard) {
                    allowed_origins.push(wildcard);
                }
            }
        }
    }
    allowed_origins.truncate(64);
    Some(Arc::new(SourceMediaPolicy {
        image_decrypt: None,
        image_headers: Some(ImageHeadersPolicy {
            referer: Some(format!("{first_origin}/")),
            user_agent: None,
            allowed_origins,
        }),
        default_origin: first_origin,
    }))
}

async fn fetch_text(url: &str) -> Result<String, String> {
    let resp = host_http_request(
        "GET",
        url,
        &HashMap::new(),
        None,
        None,
        MAX_IMPORT_PAYLOAD_BYTES,
        30,
    )
    .await?;
    let status = resp.get("status").and_then(Value::as_u64).unwrap_or(0);
    if !(200..300).contains(&status) {
        return Err(crate::i18n_err::fmt1("error.mangaImportFetchFailed", status));
    }
    Ok(resp
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string())
}

async fn import_package_url(package_url: &str) -> Result<MangaSourceInfo, String> {
    if !package_url.starts_with("https://") && !package_url.starts_with("http://") {
        return Err(crate::i18n_err::key("error.mangaImportInvalid"));
    }
    let package_text = fetch_text(package_url).await?;
    let package_raw: Value = serde_json::from_str(&package_text)
        .map_err(|_| crate::i18n_err::key("error.mangaImportInvalid"))?;
    let plugin = parse_plugin_package(package_raw)?;
    synthesize_package(&plugin)?;
    store_plugin(&plugin)?;
    Ok(plugin.info)
}

#[tauri::command]
pub async fn manga_list_sources() -> Result<Vec<MangaSourceInfo>, String> {
    Ok(list_plugins().into_iter().map(|plugin| plugin.info).collect())
}

#[tauri::command]
pub async fn manga_import_sources(input: String) -> Result<MangaImportResult, String> {
    let trimmed = input.trim().to_string();
    if trimmed.is_empty() {
        return Err(crate::i18n_err::key("error.mangaImportInvalid"));
    }
    let text = if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        fetch_text(&trimmed).await?
    } else {
        trimmed
    };
    let parsed: Value = serde_json::from_str(&text)
        .map_err(|_| crate::i18n_err::key("error.mangaImportInvalid"))?;

    /* 单个插件包 */
    if parsed.get("manifest").is_some() && parsed.get("files").is_some() {
        let plugin = parse_plugin_package(parsed)?;
        synthesize_package(&plugin)?;
        store_plugin(&plugin)?;
        return Ok(MangaImportResult {
            imported: vec![plugin.info],
            skipped: 0,
        });
    }

    /* 插件订阅：只取 type=comic，逐个下载插件包。 */
    let entries = parsed
        .get("plugins")
        .and_then(Value::as_array)
        .cloned()
        .ok_or_else(|| crate::i18n_err::key("error.mangaImportInvalid"))?;
    if entries.len() > MAX_SUBSCRIPTION_PLUGINS {
        return Err(crate::i18n_err::key("error.mangaImportInvalid"));
    }
    let mut imported = Vec::new();
    let mut skipped = 0usize;
    let mut first_error: Option<String> = None;
    for entry in &entries {
        if as_str(entry.get("type")) != "comic" {
            skipped += 1;
            continue;
        }
        let package_url = as_str(entry.get("manifest"));
        let result = import_package_url(&package_url).await;
        match result {
            Ok(info) => imported.push(info),
            Err(err) => {
                if first_error.is_none() {
                    first_error = Some(err);
                }
            }
        }
    }
    if imported.is_empty() {
        if let Some(err) = first_error {
            return Err(err);
        }
        return Err(crate::i18n_err::key("error.mangaNoComicPlugins"));
    }
    Ok(MangaImportResult { imported, skipped })
}

#[tauri::command]
pub async fn manga_remove_source(plugin_id: String) -> Result<(), String> {
    if !is_safe_plugin_id(&plugin_id) {
        return Err(crate::i18n_err::key("error.mangaSourceNotFound"));
    }
    let dir = manga_dir().ok_or_else(|| crate::i18n_err::key("error.mangaSourceNotFound"))?;
    match std::fs::remove_file(plugin_path(&dir, &plugin_id)) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            Err(crate::i18n_err::key("error.mangaSourceNotFound"))
        }
        Err(err) => Err(err.to_string()),
    }
}

fn clean_plugin_error(err: String) -> String {
    let mut message = err.trim().to_string();
    for prefix in ["SRC_RUNTIME: ", "SRC_UNSUPPORTED: ", "SRC_PARSE: "] {
        if let Some(rest) = message.strip_prefix(prefix) {
            message = rest.trim().to_string();
        }
    }
    if message == "SRC_TIMEOUT" {
        return crate::i18n_err::key("error.mangaLoadTimeout");
    }
    message
}

#[tauri::command]
pub async fn manga_plugin_call(
    plugin_id: String,
    method: String,
    args_json: String,
) -> Result<String, String> {
    if !MANGA_METHODS.contains(&method.as_str()) {
        return Err(crate::i18n_err::key("error.mangaImportInvalid"));
    }
    let input: Value = if args_json.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str(&args_json)
            .map_err(|_| crate::i18n_err::key("error.mangaImportInvalid"))?
    };
    let plugin = load_plugin(&plugin_id)?;
    let package = synthesize_package(&plugin)?;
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
    .map_err(clean_plugin_error)?;
    serde_json::to_string(&result).map_err(|e| e.to_string())
}
