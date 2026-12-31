//! 抖音全屏视频流接口：仅允许 https://www.douyin.com 固定路径，
//! Cookie 由用户在 App 内粘贴（本地存储），只随请求发给抖音域名，
//! 不记录日志。走现有代理/网络策略客户端，不放宽安全模式。

use std::time::Duration;

const ALLOWED_PATHS: &[&str] = &[
    "/aweme/v1/web/aweme/feed/",
    "/aweme/v1/web/comment/list/",
    "/aweme/v1/web/commit/item/digg/",
    "/aweme/v1/web/aweme/collect/",
    "/aweme/v1/web/commit/follow/user/",
];

#[tauri::command]
pub async fn douyin_request(
    method: String,
    path: String,
    query: String,
    body: String,
    cookie: String,
) -> Result<String, String> {
    if !ALLOWED_PATHS.contains(&path.as_str()) {
        return Err("SEC_POLICY_TARGET_DENIED".into());
    }
    let url = format!("https://www.douyin.com{path}?{query}");
    let target = crate::network_policy::parse_target(&url)?;
    let proxy_cfg = crate::proxy::snapshot();
    let snap = if proxy_cfg.mode == crate::proxy::Mode::System {
        Some(crate::net_pool::warm_proxy_snapshot().await)
    } else {
        None
    };
    let route = crate::net::ProxyRoute::for_config_with_snapshot(&proxy_cfg, &target, snap.as_deref());
    let host = target.host_str().unwrap_or("").to_string();
    let use_public_dns = !route.active && crate::net::prefers_public_dns(&host);
    let (_, client) = route
        .client_for_target(target.clone(), crate::network_policy::strict_security(), &proxy_cfg, use_public_dns)
        .await?;
    let req_method = if method.eq_ignore_ascii_case("POST") {
        reqwest::Method::POST
    } else {
        reqwest::Method::GET
    };
    let mut req = client
        .request(req_method, target)
        .timeout(Duration::from_secs(15))
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36")
        .header("Referer", "https://www.douyin.com/")
        .header("Accept", "application/json, text/plain, */*");
    let cookie = cookie.trim();
    if !cookie.is_empty() && cookie.len() <= 8192 && !cookie.chars().any(char::is_control) {
        req = req.header("Cookie", cookie);
    }
    if method.eq_ignore_ascii_case("POST") {
        req = req
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(body);
    }
    let resp = req.send().await.map_err(|_| "NET_REQUEST_FAILED".to_string())?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|_| "NET_REQUEST_FAILED".to_string())?;
    if text.len() > 8 * 1024 * 1024 {
        return Err("NET_TOO_LARGE".into());
    }
    if status >= 400 {
        return Err(format!("HTTP {status}"));
    }
    Ok(text)
}
