/* 源广场：软件内打开 https://hub.zxsos.codes，不用跳浏览器。
   广场站防 iframe 嵌入（真机白屏），故走原生子 WebView 第一方打开
   （iOS 原生 WKWebView / 桌面 add_child，见 src-tauri/src/source_plaza.rs），
   登录态走持久化数据存储，退出保留。本组件只留标题栏与槽位，
   把槽位 bounds 报给原生层对齐；hghubx://import 由原生层拦截转
   深链导入预览，并发 hg:source-plaza-import 通知本弹窗关闭。
   原生不可用（Android 等无覆盖层桥）时回退 iframe 内嵌。 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api, isMobile } from "../../shared/api/api";
import { tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { Loader } from "../../shared/ui/ios/effects";
import { IBack, IClose, IRefresh } from "../../shared/ui/icons";
import { Modal, Sheet } from "../../shared/ui/ui";
import "./source-plaza.css";

export const SOURCE_PLAZA_URL = "https://hub.zxsos.codes";

export default function SourcePlaza({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [nativeOk, setNativeOk] = useState<boolean | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const slotRef = useRef<HTMLDivElement>(null);
  const lastBoundsRef = useRef("");
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const syncBounds = useCallback(() => {
    const el = slotRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.round(rect.left);
    const y = Math.round(rect.top);
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (width <= 0 || height <= 0) return;
    const key = `${x},${y},${width},${height}`;
    if (lastBoundsRef.current === key) return;
    lastBoundsRef.current = key;
    void api.sourcePlazaBounds(x, y, width, height).catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    lastBoundsRef.current = "";
    setNativeOk(null);
    setFrameLoaded(false);
    void api.sourcePlazaOpen(tr("source.plaza"))
      .then(() => {
        if (!alive) return;
        setNativeOk(true);
        syncBounds();
      })
      .catch(() => {
        if (alive) setNativeOk(false);
      });
    let unlisten: UnlistenFn | null = null;
    void listen("hg:source-plaza-import", () => {
      // 原生层已关广场并转深链导入；这里关弹窗让导入预览露出来。
      onCloseRef.current();
    }).then((fn) => {
      if (alive) unlisten = fn;
      else fn();
    }).catch(() => {});
    return () => {
      alive = false;
      unlisten?.();
      void api.sourcePlazaClose().catch(() => {});
    };
  }, [open, syncBounds]);

  useLayoutEffect(() => {
    if (!open || nativeOk !== true) return undefined;
    const el = slotRef.current;
    if (!el) return undefined;
    syncBounds();
    const observer = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => syncBounds())
      : null;
    observer?.observe(el);
    window.addEventListener("resize", syncBounds);
    window.addEventListener("orientationchange", syncBounds);
    const raf = requestAnimationFrame(syncBounds);
    const timer = window.setTimeout(syncBounds, 350);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", syncBounds);
      window.removeEventListener("orientationchange", syncBounds);
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [open, nativeOk, syncBounds]);

  const handleBack = () => {
    if (nativeOk !== true) {
      onClose();
      return;
    }
    void api.sourcePlazaBack()
      .then((handled) => {
        if (!handled) onClose();
      })
      .catch(() => onClose());
  };

  const handleReload = () => {
    if (nativeOk === true) {
      void api.sourcePlazaReload().catch(() => {});
    } else {
      setFrameLoaded(false);
      setReloadSeq((seq) => seq + 1);
    }
  };

  const body = (
    <div className="src-plaza-root flex flex-col min-h-0">
      <div className="src-plaza-head shrink-0 flex items-center gap-2 px-3 py-2.5 border-b border-s3">
        <Button onClick={handleBack} aria-label={tr("common.back")} className="ios-nav-btn">
          <IBack size={20} />
        </Button>
        <div className="flex-1 min-w-0">
          <div className="text-[15px] font-bold text-on truncate">{tr("source.plaza")}</div>
          <div className="text-[12px] text-mut truncate">{tr("source.plazaHint")}</div>
        </div>
        <Button onClick={handleReload} aria-label={tr("common.refresh")} className="ios-nav-btn">
          <IRefresh size={18} />
        </Button>
        <Button onClick={onClose} aria-label={tr("common.close")} className="ios-nav-btn">
          <IClose size={18} />
        </Button>
      </div>
      <div ref={slotRef} className="src-plaza-frame-wrap relative flex-1 min-h-0">
        {nativeOk === null && (
          <div className="absolute inset-0 grid place-items-center">
            <Loader label={tr("source.plazaLoading")} />
          </div>
        )}
        {nativeOk === false && open && (
          <>
            {!frameLoaded && (
              <div className="absolute inset-0 grid place-items-center">
                <Loader label={tr("source.plazaLoading")} />
              </div>
            )}
            <iframe
              key={reloadSeq}
              title={tr("source.plaza")}
              src={SOURCE_PLAZA_URL}
              className="src-plaza-frame"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation"
              referrerPolicy="no-referrer"
              onLoad={() => setFrameLoaded(true)}
            />
          </>
        )}
      </div>
    </div>
  );

  return isMobile
    ? <Sheet open={open} onClose={onClose} label={tr("source.plaza")} className="src-plaza-dialog">{body}</Sheet>
    : <Modal open={open} onClose={onClose} label={tr("source.plaza")} width={960} className="src-plaza-dialog">{body}</Modal>;
}
