import DouyinFeedPage from "./DouyinFeed";

/* 平台页：标题小菜单入口进抖音全屏视频流。 */
export type PlatformSite = "douyin";

export default function PlatformPage({ site: _site }: { site: PlatformSite }) {
  return <DouyinFeedPage />;
}
