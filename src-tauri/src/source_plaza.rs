//! 源广场原生子 WebView：广场站防 iframe 嵌入（真机白屏），改以第一方
//! 原生 WebView 打开 https://hub.zxsos.codes，登录态走持久化数据存储，
//! 退出软件后保留；hghubx://import 深链拦截转既有深链导入预览。
//!
//! - iOS：`ios_source_plaza.m` 原生 WKWebView（默认持久化
//!   `WKWebsiteDataStore`，与主 WebView 共享），按前端槽位 bounds 定位。
//! - 桌面（Windows/macOS）：Tauri `add_child` 内嵌子 WebView（unstable
//!   多 WebView），非 incognito；Windows 用独立持久化 data_directory。
//! - Linux：`add_child` 会被 GTK 打包进主窗 vbox 破坏布局（见
//!   browser_fetch_desktop 同款结论），改独立子窗口（非 incognito）。
//! - Android/HarmonyOS：暂无原生覆盖层桥，返回不可用，前端回退 iframe。
//!
//! 广场 WebView 不在 capabilities 内，零 Tauri IPC；导航守卫在 lib.rs
//! 按 label `source-plaza` 放行 https 并拦截 hghubx 深链。

pub(crate) const SOURCE_PLAZA_LABEL: &str = "source-plaza";
pub(crate) const SOURCE_PLAZA_URL: &str = "https://hub.zxsos.codes";

/// 广场内点导入后通知前端关闭广场弹窗（导入预览在主界面弹出）。
pub(crate) const SOURCE_PLAZA_IMPORT_EVENT: &str = "hg:source-plaza-import";

fn unavailable() -> String {
    crate::i18n_err::key("error.sourcePlazaUnavailable")
}

#[cfg(target_os = "ios")]
mod ios {
    use std::ffi::{c_char, c_double, c_int, CStr, CString};
    use std::sync::OnceLock;

    type PlazaCallback = extern "C" fn(*const c_char, *const c_char);

    extern "C" {
        fn hghubx_ios_plaza_set_callback(cb: PlazaCallback);
        fn hghubx_ios_plaza_open(
            url_utf8: *const c_char,
            x: c_double,
            y: c_double,
            width: c_double,
            height: c_double,
        );
        fn hghubx_ios_plaza_close();
        fn hghubx_ios_plaza_bounds(x: c_double, y: c_double, width: c_double, height: c_double);
        fn hghubx_ios_plaza_back() -> c_int;
        fn hghubx_ios_plaza_reload();
    }

    static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

    extern "C" fn plaza_callback(event: *const c_char, payload: *const c_char) {
        if event.is_null() || payload.is_null() {
            return;
        }
        let event = unsafe { CStr::from_ptr(event) }.to_str().unwrap_or("");
        let payload = unsafe { CStr::from_ptr(payload) }.to_str().unwrap_or("");
        if event == "import" {
            if let Some(app) = APP.get() {
                super::handle_import_link(app, payload);
            }
        }
    }

    pub fn open(app: &tauri::AppHandle) {
        let _ = APP.set(app.clone());
        unsafe {
            hghubx_ios_plaza_set_callback(plaza_callback);
        }
        let url = CString::new(super::SOURCE_PLAZA_URL).unwrap_or_default();
        // 先挂载预加载，槽位尺寸随后由 bounds 命令对齐。
        unsafe {
            hghubx_ios_plaza_open(url.as_ptr(), 0.0, 0.0, 0.0, 0.0);
        }
    }

    pub fn close() {
        unsafe { hghubx_ios_plaza_close() }
    }

    pub fn bounds(x: f64, y: f64, width: f64, height: f64) {
        unsafe { hghubx_ios_plaza_bounds(x, y, width, height) }
    }

    pub fn back() -> bool {
        unsafe { hghubx_ios_plaza_back() != 0 }
    }

    pub fn reload() {
        unsafe { hghubx_ios_plaza_reload() }
    }
}

#[cfg(all(desktop, not(target_env = "ohos")))]
mod desktop {
    use super::{SOURCE_PLAZA_LABEL, SOURCE_PLAZA_URL};
    use tauri::Manager;

    fn plaza_url() -> url::Url {
        url::Url::parse(SOURCE_PLAZA_URL).expect("valid source plaza url")
    }

    #[cfg(target_os = "windows")]
    fn data_dir(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
        let dir = app.path().app_data_dir().ok()?.join("source-plaza-webview");
        let _ = std::fs::create_dir_all(&dir);
        Some(dir)
    }

    pub fn open(app: &tauri::AppHandle, title: &str) -> Result<(), String> {
        if app.get_webview(SOURCE_PLAZA_LABEL).is_some() {
            // 内嵌子视图等前端 bounds 到达再 show，避免旧位置闪现。
            return Ok(());
        }
        if let Some(existing) = app.get_webview_window(SOURCE_PLAZA_LABEL) {
            let _ = existing.show();
            let _ = existing.set_focus();
            return Ok(());
        }
        #[cfg(any(target_os = "windows", target_os = "macos"))]
        {
            let main_win = app
                .get_window("main")
                .ok_or_else(|| crate::i18n_err::key("error.mainWindowUnavailable"))?;
            let mut builder =
                tauri::WebviewBuilder::new(SOURCE_PLAZA_LABEL, tauri::WebviewUrl::External(plaza_url()))
                    // 非 incognito：登录 cookie/localStorage 持久化，退出保留。
                    .incognito(false)
                    .focused(true)
                    .disable_drag_drop_handler()
                    .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
                    .on_download(|_webview, _event| false);
            #[cfg(target_os = "windows")]
            if let Some(dir) = data_dir(app) {
                builder = builder.data_directory(dir);
            }
            // 先 1x1 离屏创建，前端 bounds 到达后再对齐槽位，避免白块闪现。
            let wv = main_win
                .add_child(
                    builder,
                    tauri::Position::Logical(tauri::LogicalPosition::new(-10000.0, -10000.0)),
                    tauri::Size::Logical(tauri::LogicalSize::new(1.0, 1.0)),
                )
                .map_err(|_| super::unavailable())?;
            let _ = wv.hide();
            let _ = title;
            Ok(())
        }
        #[cfg(all(target_os = "linux", not(target_env = "ohos")))]
        {
            let mut builder = tauri::WebviewWindowBuilder::new(
                app,
                SOURCE_PLAZA_LABEL,
                tauri::WebviewUrl::External(plaza_url()),
            )
            .title(title)
            .inner_size(960.0, 760.0)
            .min_inner_size(420.0, 480.0)
            .decorations(true)
            .resizable(true)
            .center()
            .incognito(false)
            .disable_drag_drop_handler()
            .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
            .on_download(|_webview, _event| false);
            if let Some(main_win) = app.get_webview_window("main") {
                if let Ok(parented) = builder.parent(&main_win) {
                    builder = parented;
                }
            }
            builder.build().map_err(|_| super::unavailable())?;
            Ok(())
        }
    }

    pub fn close(app: &tauri::AppHandle) {
        // 只隐藏不销毁：重开保留页面与登录态。
        if let Some(wv) = app.get_webview(SOURCE_PLAZA_LABEL) {
            let _ = wv.hide();
        }
        if let Some(win) = app.get_webview_window(SOURCE_PLAZA_LABEL) {
            let _ = win.hide();
        }
    }

    pub fn bounds(app: &tauri::AppHandle, x: f64, y: f64, width: f64, height: f64) {
        if let Some(wv) = app.get_webview(SOURCE_PLAZA_LABEL) {
            let _ = wv.set_bounds(tauri::Rect {
                position: tauri::Position::Logical(tauri::LogicalPosition::new(x, y)),
                size: tauri::Size::Logical(tauri::LogicalSize::new(width, height)),
            });
            let _ = wv.show();
        }
        // Linux 独立子窗口忽略槽位 bounds。
    }

    pub fn back(app: &tauri::AppHandle) -> bool {
        // Tauri Webview 无历史后退 API：用 JS history.back，是否真的后退
        // 无法同步得知；广场为 SPA，返回键语义交给前端关闭弹窗兜底时
        // 会误关，故桌面端一律报已处理（无历史时 history.back 无操作，
        // 用户点弹窗关闭按钮退出）。
        if let Some(wv) = app.get_webview(SOURCE_PLAZA_LABEL) {
            let _ = wv.eval("window.history.back()");
            return true;
        }
        if let Some(win) = app.get_webview_window(SOURCE_PLAZA_LABEL) {
            let _ = win.eval("window.history.back()");
            return true;
        }
        false
    }

    pub fn reload(app: &tauri::AppHandle) {
        if let Some(wv) = app.get_webview(SOURCE_PLAZA_LABEL) {
            let _ = wv.eval("window.location.reload()");
        }
        if let Some(win) = app.get_webview_window(SOURCE_PLAZA_LABEL) {
            let _ = win.eval("window.location.reload()");
        }
    }
}

/// 广场内 hghubx://import 点击：关广场、通知前端关弹窗、走深链导入。
pub(crate) fn handle_import_link(app: &tauri::AppHandle, raw: &str) {
    use tauri::Emitter;
    close_native(app);
    let _ = app.emit(SOURCE_PLAZA_IMPORT_EVENT, ());
    #[cfg(not(target_os = "android"))]
    crate::deliver_deep_link(app, raw);
    #[cfg(target_os = "android")]
    let _ = raw;
}

fn close_native(app: &tauri::AppHandle) {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        ios::close();
    }
    #[cfg(all(desktop, not(target_env = "ohos")))]
    desktop::close(app);
    #[cfg(not(any(target_os = "ios", all(desktop, not(target_env = "ohos")))))]
    let _ = app;
}

#[tauri::command]
pub fn source_plaza_open(app: tauri::AppHandle, title: String) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let _ = title;
        ios::open(&app);
        Ok(())
    }
    #[cfg(all(desktop, not(target_env = "ohos")))]
    {
        desktop::open(&app, &title)
    }
    #[cfg(not(any(target_os = "ios", all(desktop, not(target_env = "ohos")))))]
    {
        let _ = (app, title);
        Err(unavailable())
    }
}

#[tauri::command]
pub fn source_plaza_close(app: tauri::AppHandle) -> Result<(), String> {
    close_native(&app);
    Ok(())
}

#[tauri::command]
pub fn source_plaza_bounds(
    app: tauri::AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if !x.is_finite() || !y.is_finite() || !width.is_finite() || !height.is_finite() {
        return Ok(());
    }
    let (width, height) = (width.max(0.0), height.max(0.0));
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        ios::bounds(x, y, width, height);
    }
    #[cfg(all(desktop, not(target_env = "ohos")))]
    desktop::bounds(&app, x, y, width, height);
    #[cfg(not(any(target_os = "ios", all(desktop, not(target_env = "ohos")))))]
    let _ = (app, x, y, width, height);
    Ok(())
}

/// 返回 true 表示广场内已后退；false 表示无历史，前端应关闭弹窗。
#[tauri::command]
pub fn source_plaza_back(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        Ok(ios::back())
    }
    #[cfg(all(desktop, not(target_env = "ohos")))]
    {
        Ok(desktop::back(&app))
    }
    #[cfg(not(any(target_os = "ios", all(desktop, not(target_env = "ohos")))))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
pub fn source_plaza_reload(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        ios::reload();
    }
    #[cfg(all(desktop, not(target_env = "ohos")))]
    desktop::reload(&app);
    #[cfg(not(any(target_os = "ios", all(desktop, not(target_env = "ohos")))))]
    let _ = app;
    Ok(())
}
