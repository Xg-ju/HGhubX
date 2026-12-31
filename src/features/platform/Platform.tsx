import { useState } from "react";
import { tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { IRefresh } from "../../shared/ui/icons";
import VideoTitleMenu from "../category/VideoTitleMenu";
import DouyinFeedPage from "./DouyinFeed";

/* 平台内嵌网页：官方无平台页，标题小菜单入口进抖音/哔哩哔哩网页刷视频。
   iframe 域名在 CSP frame-src 白名单内（仅此两平台）。 */
const SITES = {
  douyin: "https://www.douyin.com",
  bilibili: "https://www.bilibili.com",
} as const;

export type PlatformSite = keyof typeof SITES;

export default function PlatformPage({ site }: { site: PlatformSite }) {
  if (site === "douyin") return <DouyinFeedPage />;
  return <PlatformWebPage site={site} />;
}

function PlatformWebPage({ site }: { site: PlatformSite }) {
  const [reloadKey, setReloadKey] = useState(0);
  const title = tr(site === "douyin" ? "platform.douyin" : "platform.bilibili");
  return (
    <div className="ios-page absolute inset-0 bg-bg flex flex-col">
      <div className="ios-page-heading ios-category-header shrink-0 flex items-center gap-3">
        <VideoTitleMenu current={site} title={title} />
        <span className="flex-1" />
        <Button aria-label={tr("common.refresh")} onClick={() => setReloadKey((n) => n + 1)} className="ios-icon-button shrink-0"><IRefresh size={17} /></Button>
      </div>
      <iframe
        key={reloadKey}
        title={title}
        src={SITES[site]}
        className="flex-1 w-full border-0 bg-black"
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        allowFullScreen
      />
    </div>
  );
}
