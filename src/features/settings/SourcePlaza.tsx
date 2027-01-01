/* 源广场：软件内嵌打开 https://hub.zxsos.codes，不用跳浏览器。
   广场是 SPA 且无公开接口，原生列表无从取数，故内嵌网页；
   CSP frame-src 只窄放行该域名。广场里的 hghubx://import 导入链接
   由 Rust 导航守卫拦截转深链导入（见 lib.rs navigation-guard），
   导入预览弹窗照常弹出确认。 */
import { useState } from "react";
import { isMobile } from "../../shared/api/api";
import { tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { Loader } from "../../shared/ui/ios/effects";
import { IBack, IRefresh } from "../../shared/ui/icons";
import { Modal, Sheet } from "../../shared/ui/ui";
import "./source-plaza.css";

export const SOURCE_PLAZA_URL = "https://hub.zxsos.codes";

export default function SourcePlaza({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [reloadSeq, setReloadSeq] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const body = (
    <div className="src-plaza-root flex flex-col min-h-0">
      <div className="src-plaza-head shrink-0 flex items-center gap-2 px-3 py-2.5 border-b border-s3">
        <Button onClick={onClose} aria-label={tr("common.back")} className="ios-nav-btn">
          <IBack size={20} />
        </Button>
        <div className="flex-1 min-w-0">
          <div className="text-[15px] font-bold text-on truncate">{tr("source.plaza")}</div>
          <div className="text-[12px] text-mut truncate">{tr("source.plazaHint")}</div>
        </div>
        <Button
          onClick={() => { setLoaded(false); setReloadSeq((seq) => seq + 1); }}
          aria-label={tr("common.refresh")}
          className="ios-nav-btn"
        >
          <IRefresh size={18} />
        </Button>
      </div>
      <div className="src-plaza-frame-wrap relative flex-1 min-h-0">
        {!loaded && (
          <div className="absolute inset-0 grid place-items-center">
            <Loader label={tr("source.plazaLoading")} />
          </div>
        )}
        {open && (
          <iframe
            key={reloadSeq}
            title={tr("source.plaza")}
            src={SOURCE_PLAZA_URL}
            className="src-plaza-frame"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation"
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
          />
        )}
      </div>
    </div>
  );

  return isMobile
    ? <Sheet open={open} onClose={onClose} label={tr("source.plaza")} className="src-plaza-dialog">{body}</Sheet>
    : <Modal open={open} onClose={onClose} label={tr("source.plaza")} width={960} className="src-plaza-dialog">{body}</Modal>;
}
