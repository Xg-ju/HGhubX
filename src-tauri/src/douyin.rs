//! 抖音全屏视频流接口：仅允许 https://www.douyin.com 固定路径，
//! Cookie 来自 App 内网页登录后从主 WebView cookie 库自动读取
//! （或用户粘贴），只存本机、只随请求发给抖音域名，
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
    } else {
        // 免登录流：先访问首页拿 ttwid 等访客 Cookie 再拉流，
        // 否则无 Cookie 请求常被直接拦截返回空。
        if let Ok(home) = client
            .get("https://www.douyin.com/")
            .timeout(Duration::from_secs(10))
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36")
            .send()
            .await
        {
            let guest: Vec<String> = home
                .headers()
                .get_all(reqwest::header::SET_COOKIE)
                .iter()
                .filter_map(|v| v.to_str().ok())
                .filter_map(|v| v.split(';').next().map(str::trim).map(str::to_string))
                .filter(|v| v.contains('='))
                .collect();
            if !guest.is_empty() {
                req = req.header("Cookie", guest.join("; "));
            }
        }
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

/// 网页登录后从主 WebView 的 cookie 库自动读取抖音登录 Cookie，
/// 用户不用扫码失败后手动粘贴。只返回抖音域名 cookie，只存本机。
#[tauri::command]
pub async fn douyin_web_cookies(app: tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "NO_MAIN_WINDOW".to_string())?;
    let url = url::Url::parse("https://www.douyin.com/").map_err(|_| "BAD_URL".to_string())?;
    #[cfg(target_os = "macos")]
    let list = window.cookies().map_err(|_| "COOKIE_READ_FAILED".to_string())?;
    #[cfg(not(target_os = "macos"))]
    let list = window
        .cookies_for_url(url)
        .map_err(|_| "COOKIE_READ_FAILED".to_string())?;
    let pairs: Vec<String> = list
        .iter()
        .filter(|c| {
            let domain = c.domain().unwrap_or("");
            domain.ends_with("douyin.com") || domain.is_empty()
        })
        .map(|c| format!("{}={}", c.name(), c.value()))
        .collect();
    Ok(pairs.join("; "))
}
