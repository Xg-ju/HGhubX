import { useState } from "react";
import { tr } from "../../shared/i18n";
import { useNavigationActions } from "../../shared/model/store";
import { Button } from "../../shared/ui/ios/controls";
import { IFilm, IGlobe, ITv } from "../../shared/ui/icons";

/* 视频/电视直播/抖音/哔哩哔哩标题小菜单：点标题切换，菜单不显示当前项，
   贴标题下方左对齐紧凑。视频页是根页，切换到其他页 push；其他页切换
   先 pop 再 push 不叠栈，切回视频只 pop。 */
export type VideoTitleKind = "video" | "iptv" | "douyin" | "bilibili";

export default function VideoTitleMenu({ current, title }: { current: VideoTitleKind; title: string }) {
  const { push, pop } = useNavigationActions();
  const [open, setOpen] = useState(false);
  const go = (kind: VideoTitleKind) => {
    setOpen(false);
    if (kind === current) return;
    if (current !== "video") pop();
    if (kind === "iptv") push({ kind: "iptv" });
    else if (kind === "douyin" || kind === "bilibili") push({ kind: "platform", site: kind });
  };
  const items: { kind: VideoTitleKind; label: string; Icon: typeof IFilm }[] = [
    { kind: "video", label: tr("nav.video"), Icon: IFilm },
    { kind: "iptv", label: tr("iptv.title"), Icon: ITv },
    { kind: "douyin", label: tr("platform.douyin"), Icon: IGlobe },
    { kind: "bilibili", label: tr("platform.bilibili"), Icon: IGlobe },
  ];
  return (
    <div className="relative shrink-0">
      <Button type="button" data-video-title-menu="" aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen((v) => !v)} className="flex items-center gap-1 pressable">
        <h1 className="ios-page-title text-on shrink-0">{title}</h1>
      </Button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" data-video-title-menu-list="" className="ios-sort-menu"
            style={{ left: 0, right: "auto", top: "calc(100% + 4px)", width: 148, padding: 6 }}>
            {items.filter((item) => item.kind !== current).map(({ kind, label, Icon }) => (
              <Button key={kind} type="button" role="menuitem"
                data-iptv-entry={kind === "iptv" ? "" : undefined}
                data-platform-entry={kind === "douyin" || kind === "bilibili" ? kind : undefined}
                onClick={() => go(kind)}>
                <Icon size={15} aria-hidden="true" />{label}
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
