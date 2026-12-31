//! 电视直播订阅拉取：用户自导入 m3u/txt 链接，走原生请求避开 WebView 跨域。
//! 不内置任何源；URL 校验与重定向策略复用媒体拉取路径（net::fetch_bytes_with_url）。
//! 返回 base64 原始字节，前端按 UTF-8/GBK 解码（txt 源常见 GBK）。

use base64::{engine::general_purpose::STANDARD, Engine};

const MAX_PLAYLIST_BYTES: usize = 16 * 1024 * 1024;

#[tauri::command]
pub async fn iptv_fetch_playlist(url: String) -> Result<String, String> {
    let trimmed = url.trim();
    let parsed = url::Url::parse(trimmed).map_err(|_| "NET_INVALID_URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("NET_INVALID_URL".to_string());
    }
    let (_final_url, _ctype, bytes) = crate::net::fetch_bytes_with_url(trimmed).await?;
    if bytes.len() > MAX_PLAYLIST_BYTES {
        return Err("NET_TOO_LARGE".to_string());
    }
    Ok(STANDARD.encode(bytes))
}
