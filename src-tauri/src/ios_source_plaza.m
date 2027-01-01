#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

// 源广场原生子 WebView（iOS）：广场站防 iframe 嵌入（X-Frame-Options /
// frame-ancestors），iframe 打开是白屏，故以第一方原生 WKWebView 打开。
// 使用默认持久化 WKWebsiteDataStore（与主 WebView 共享），登录 cookie /
// localStorage 退出软件后保留；实例常驻不销毁，关闭只是摘下视图，
// 重开保留页面与登录态。零 JS 桥：不注入任何 message handler。
// hghubx://import 深链在导航代理拦截，经 C 回调交回 Rust 走既有深链导入。

typedef void (*hghubx_ios_plaza_cb)(const char *event_utf8, const char *payload_utf8);

static hghubx_ios_plaza_cb gPlazaCallback = NULL;

@interface HGSourcePlazaController : NSObject <WKNavigationDelegate, WKUIDelegate>
@property (nonatomic, strong) WKWebView *webView;
@property (nonatomic, strong) UIActivityIndicatorView *spinner;
@property (nonatomic, assign) BOOL shown;
- (void)showWithURL:(NSURL *)url frame:(CGRect)frame;
- (void)hide;
- (void)applyFrame:(CGRect)frame;
- (BOOL)goBackIfPossible;
- (void)reload;
@end

static UIWindow *hg_plaza_key_window(void) {
    UIWindow *target = nil;
    for (UIScene *scene in [UIApplication sharedApplication].connectedScenes) {
        if (![scene isKindOfClass:[UIWindowScene class]]) continue;
        UIWindowScene *ws = (UIWindowScene *)scene;
        if (ws.activationState != UISceneActivationStateForegroundActive &&
            ws.activationState != UISceneActivationStateForegroundInactive) {
            continue;
        }
        for (UIWindow *win in ws.windows) {
            if (win.isKeyWindow) return win;
            if (target == nil && !win.isHidden) target = win;
        }
    }
    return target;
}

@implementation HGSourcePlazaController

- (WKWebView *)ensureWebView {
    if (_webView != nil) return _webView;
    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    // 默认持久化存储：登录态跨退出保留（切勿改 nonPersistent）。
    cfg.websiteDataStore = [WKWebsiteDataStore defaultDataStore];
    cfg.allowsInlineMediaPlayback = YES;
    _webView = [[WKWebView alloc] initWithFrame:CGRectZero configuration:cfg];
    _webView.navigationDelegate = self;
    _webView.UIDelegate = self;
    _webView.opaque = YES;
    _webView.backgroundColor = [UIColor colorWithRed:(11.0 / 255.0)
                                               green:(14.0 / 255.0)
                                                blue:(21.0 / 255.0)
                                               alpha:1.0];
    _webView.allowsBackForwardNavigationGestures = YES;
    _spinner = [[UIActivityIndicatorView alloc]
        initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    _spinner.hidesWhenStopped = YES;
    _spinner.color = [UIColor whiteColor];
    [_webView addSubview:_spinner];
    return _webView;
}

- (void)showWithURL:(NSURL *)url frame:(CGRect)frame {
    WKWebView *wv = [self ensureWebView];
    UIWindow *win = hg_plaza_key_window();
    if (win == nil) return;
    if (wv.superview != win) {
        [wv removeFromSuperview];
        wv.translatesAutoresizingMaskIntoConstraints = YES;
        [win addSubview:wv];
    }
    [win bringSubviewToFront:wv];
    self.shown = YES;
    wv.hidden = NO;
    [self applyFrame:frame];
    // 首次打开才加载；重开保留原页面与滚动位置。
    if (wv.URL == nil && url != nil) {
        [self.spinner startAnimating];
        [wv loadRequest:[NSURLRequest requestWithURL:url]];
    }
}

- (void)hide {
    self.shown = NO;
    if (_webView != nil) {
        [_webView removeFromSuperview];
    }
}

- (void)applyFrame:(CGRect)frame {
    if (_webView == nil || !self.shown) return;
    if (frame.size.width <= 0 || frame.size.height <= 0) return;
    _webView.frame = frame;
    self.spinner.center = CGPointMake(frame.size.width / 2.0, frame.size.height / 2.0);
}

- (BOOL)goBackIfPossible {
    if (_webView != nil && _webView.canGoBack) {
        [_webView goBack];
        return YES;
    }
    return NO;
}

- (void)reload {
    if (_webView == nil) return;
    [self.spinner startAnimating];
    if (_webView.URL == nil) {
        NSURL *url = [NSURL URLWithString:@"https://hub.zxsos.codes"];
        [_webView loadRequest:[NSURLRequest requestWithURL:url]];
    } else {
        [_webView reload];
    }
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    NSURL *url = navigationAction.request.URL;
    NSString *scheme = [url.scheme ?: @"" lowercaseString];
    if ([scheme isEqualToString:@"hghubx"]) {
        // 导入深链：取消导航，交回 Rust 走既有深链导入预览；广场随之关闭，
        // 免得原生视图盖住导入确认弹窗。
        [self hide];
        if (gPlazaCallback != NULL && url.absoluteString != nil) {
            gPlazaCallback("import", [url.absoluteString UTF8String]);
        }
        decisionHandler(WKNavigationActionPolicyCancel);
        return;
    }
    if ([scheme isEqualToString:@"https"] || [scheme isEqualToString:@"about"] ||
        [scheme isEqualToString:@"blob"] || [scheme isEqualToString:@"data"]) {
        decisionHandler(WKNavigationActionPolicyAllow);
        return;
    }
    // http 降级、tel/mailto 等外部 scheme 一律不跳出软件。
    decisionHandler(WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView didStartProvisionalNavigation:(WKNavigation *)navigation {
    (void)webView; (void)navigation;
    [self.spinner startAnimating];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    (void)webView; (void)navigation;
    [self.spinner stopAnimating];
}

- (void)webView:(WKWebView *)webView
    didFailNavigation:(WKNavigation *)navigation
            withError:(NSError *)error {
    (void)webView; (void)navigation; (void)error;
    [self.spinner stopAnimating];
}

- (void)webView:(WKWebView *)webView
    didFailProvisionalNavigation:(WKNavigation *)navigation
                       withError:(NSError *)error {
    (void)webView; (void)navigation;
    // 深链拦截取消导航会走这里（NSURLErrorCancelled），不算加载失败。
    if (error.code != NSURLErrorCancelled) {
        [self.spinner stopAnimating];
    }
}

#pragma mark - WKUIDelegate

- (WKWebView *)webView:(WKWebView *)webView
    createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
               forNavigationAction:(WKNavigationAction *)navigationAction
                    windowFeatures:(WKWindowFeatures *)windowFeatures {
    (void)configuration; (void)windowFeatures;
    // target=_blank / window.open：在同一广场视图内打开，不弹窗不跳浏览器。
    NSURL *url = navigationAction.request.URL;
    NSString *scheme = [url.scheme ?: @"" lowercaseString];
    if ([scheme isEqualToString:@"hghubx"]) {
        [self hide];
        if (gPlazaCallback != NULL && url.absoluteString != nil) {
            gPlazaCallback("import", [url.absoluteString UTF8String]);
        }
    } else if ([scheme isEqualToString:@"https"] && url != nil) {
        [webView loadRequest:[NSURLRequest requestWithURL:url]];
    }
    return nil;
}

@end

static HGSourcePlazaController *hg_plaza_controller(void) {
    static HGSourcePlazaController *controller = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        controller = [[HGSourcePlazaController alloc] init];
    });
    return controller;
}

void hghubx_ios_plaza_set_callback(hghubx_ios_plaza_cb cb) {
    gPlazaCallback = cb;
}

// frame 以点为单位（与前端 CSS px 对应）；宽高为 0 表示暂无槽位尺寸，
// 先挂载隐藏等待 bounds，仍预加载页面。
void hghubx_ios_plaza_open(const char *url_utf8, double x, double y, double width, double height) {
    NSString *urlStr = url_utf8 != NULL ? [NSString stringWithUTF8String:url_utf8] : nil;
    dispatch_async(dispatch_get_main_queue(), ^{
        NSURL *url = urlStr.length > 0 ? [NSURL URLWithString:urlStr] : nil;
        [hg_plaza_controller() showWithURL:url frame:CGRectMake(x, y, width, height)];
    });
}

void hghubx_ios_plaza_close(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [hg_plaza_controller() hide];
    });
}

void hghubx_ios_plaza_bounds(double x, double y, double width, double height) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [hg_plaza_controller() applyFrame:CGRectMake(x, y, width, height)];
    });
}

int hghubx_ios_plaza_back(void) {
    __block BOOL handled = NO;
    if ([NSThread isMainThread]) {
        handled = [hg_plaza_controller() goBackIfPossible];
    } else {
        dispatch_sync(dispatch_get_main_queue(), ^{
            handled = [hg_plaza_controller() goBackIfPossible];
        });
    }
    return handled ? 1 : 0;
}

void hghubx_ios_plaza_reload(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [hg_plaza_controller() reload];
    });
}
