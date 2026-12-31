import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { IClose, IComment, IHeart, IHeartF, IPlus, IRefresh, IStar, IStarF } from "../../shared/ui/icons";
import { useToast } from "../../shared/model/store";
import VideoTitleMenu from "../category/VideoTitleMenu";

/* 抖音全屏视频流（照 MyDouyin/官方抖音布局）：上下滑 snap 全屏播放，
   右侧点赞/评论/收藏，左下作者+关注+文案。数据走原生 douyin_request
   （仅 douyin.com 固定路径）；网页登录后自动从 WebView cookie 库读取保存（也可粘贴），只存本机。
   接口被签名/风控拦截时显示原因并可切网页版，不塞假数据。 */

type Aweme = {
  id: string; desc: string; playUrl: string; cover: string;
  authorId: string; authorName: string; avatar: string;
  digg: number; comment: number; collect: number;
  liked: boolean; collected: boolean; following: boolean;
};
type Comment = { id: string; user: string; text: string; digg: number };

const COOKIE_KEY = "hghubx_douyin_cookie_v1";
const COMMON_Q = "device_platform=webapp&aid=6383&channel=channel_pc_web&version_code=170400&version_name=17.4.0";

function fmtCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, "")}万`;
  return String(n);
}

function parseAweme(raw: unknown): Aweme | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, any>;
  const video = a.video ?? {};
  const play = video.play_addr?.url_list?.[0] ?? video.play_addr_h264?.url_list?.[0] ?? "";
  if (!a.aweme_id || !play) return null;
  const author = a.author ?? {};
  const stats = a.statistics ?? {};
  return {
    id: String(a.aweme_id),
    desc: String(a.desc ?? ""),
    playUrl: String(play),
    cover: String(video.cover?.url_list?.[0] ?? video.origin_cover?.url_list?.[0] ?? ""),
    authorId: String(author.uid ?? author.sec_uid ?? ""),
    authorName: String(author.nickname ?? ""),
    avatar: String(author.avatar_thumb?.url_list?.[0] ?? ""),
    digg: Number(stats.digg_count ?? 0),
    comment: Number(stats.comment_count ?? 0),
    collect: Number(stats.collect_count ?? 0),
    liked: Boolean(a.user_digged),
    collected: Boolean(a.collect_stat),
    following: Boolean(author.follow_status),
  };
}

export default function DouyinFeedPage() {
  const toast = useToast();
  const [items, setItems] = useState<Aweme[]>([]);
  const [active, setActive] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showCookie, setShowCookie] = useState(false);
  const [cookieInput, setCookieInput] = useState("");
  const [commentsFor, setCommentsFor] = useState<Aweme | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [webFallback, setWebFallback] = useState(false);
  const [webLogin, setWebLogin] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const cookieRef = useRef(localStorage.getItem(COOKIE_KEY) ?? "");

  const request = useCallback(async (method: string, path: string, query: string, body = "") => {
    const text = await invoke<string>("douyin_request", {
      method, path, query: `${query}&${COMMON_Q}`, body, cookie: cookieRef.current,
    });
    return JSON.parse(text) as Record<string, any>;
  }, []);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const data = await request("GET", "/aweme/v1/web/aweme/feed/", "count=10&refresh_index=1");
      const list = (Array.isArray(data.aweme_list) ? data.aweme_list : [])
        .map(parseAweme).filter(Boolean) as Aweme[];
      if (!list.length) throw new Error("empty");
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...list.filter((x) => !seen.has(x.id))];
      });
      setError("");
    } catch {
      setError(tr("platform.douyinLoadFailed"));
    } finally { setLoading(false); }
  }, [request]);

  useEffect(() => { void loadFeed(); }, [loadFeed]);

  useEffect(() => {
    if (items.length && active >= items.length - 3 && !loading) void loadFeed();
  }, [active, items.length, loading, loadFeed]);

  const onScroll = () => {
    const el = scrollerRef.current;
    if (!el || !el.clientHeight) return;
    setActive(Math.round(el.scrollTop / el.clientHeight));
  };

  const patch = (id: string, fn: (a: Aweme) => Aweme) =>
    setItems((prev) => prev.map((a) => (a.id === id ? fn(a) : a)));

  const act = async (a: Aweme, kind: "like" | "collect" | "follow") => {
    if (!cookieRef.current) { setWebLogin(true); toast(tr("platform.douyinNeedLogin"), "info"); return; }
    try {
      if (kind === "like") {
        await request("POST", "/aweme/v1/web/commit/item/digg/", "", `aweme_id=${a.id}&type=${a.liked ? 0 : 1}`);
        patch(a.id, (x) => ({ ...x, liked: !x.liked, digg: x.digg + (x.liked ? -1 : 1) }));
      } else if (kind === "collect") {
        await request("POST", "/aweme/v1/web/aweme/collect/", "", `aweme_id=${a.id}&action=${a.collected ? 0 : 1}`);
        patch(a.id, (x) => ({ ...x, collected: !x.collected, collect: x.collect + (x.collected ? -1 : 1) }));
      } else {
        await request("POST", "/aweme/v1/web/commit/follow/user/", "", `user_id=${a.authorId}&type=${a.following ? 0 : 1}`);
        patch(a.id, (x) => ({ ...x, following: !x.following }));
      }
    } catch { toast(tr("platform.douyinActionFailed"), "info"); }
  };

  const openComments = async (a: Aweme) => {
    setCommentsFor(a); setComments([]);
    try {
      const data = await request("GET", "/aweme/v1/web/comment/list/", `aweme_id=${a.id}&cursor=0&count=20`);
      const list = Array.isArray(data.comments) ? data.comments : [];
      setComments(list.map((c: any) => ({
        id: String(c.cid ?? Math.random()),
        user: String(c.user?.nickname ?? ""),
        text: String(c.text ?? ""),
        digg: Number(c.digg_count ?? 0),
      })));
    } catch { toast(tr("platform.douyinActionFailed"), "info"); }
  };

  const saveCookie = () => {
    cookieRef.current = cookieInput.trim();
    if (cookieRef.current) localStorage.setItem(COOKIE_KEY, cookieRef.current);
    else localStorage.removeItem(COOKIE_KEY);
    setShowCookie(false); setItems([]); setActive(0);
    void loadFeed();
  };

  const finishWebLogin = async () => {
    try {
      const cookie = await invoke<string>("douyin_web_cookies");
      if (!/sessionid(_ss)?=/.test(cookie)) { toast(tr("platform.douyinLoginNotYet"), "info"); return; }
      cookieRef.current = cookie;
      localStorage.setItem(COOKIE_KEY, cookie);
      setWebLogin(false); setShowCookie(false); setItems([]); setActive(0);
      void loadFeed();
    } catch { toast(tr("platform.douyinLoginNotYet"), "info"); }
  };

  if (webLogin) {
    return (
      <div className="ios-page absolute inset-0 bg-bg flex flex-col">
        <div className="ios-page-heading shrink-0 flex items-center gap-3">
          <VideoTitleMenu current="douyin" title={tr("platform.douyin")} />
          <span className="flex-1" />
          <Button onClick={() => setWebLogin(false)} className="ios-filter-pill shrink-0">{tr("common.cancel")}</Button>
          <Button onClick={() => void finishWebLogin()} data-douyin-login-done="" className="ios-filter-pill is-active shrink-0">{tr("platform.douyinLoginDone")}</Button>
        </div>
        <iframe title={tr("platform.douyin")} src="https://www.douyin.com/"
          className="flex-1 w-full border-0 bg-black"
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen />
      </div>
    );
  }

  if (webFallback) {
    return (
      <div className="ios-page absolute inset-0 bg-bg flex flex-col">
        <div className="ios-page-heading shrink-0 flex items-center gap-3">
          <VideoTitleMenu current="douyin" title={tr("platform.douyin")} />
          <span className="flex-1" />
          <Button onClick={() => setWebFallback(false)} className="ios-filter-pill shrink-0">{tr("platform.douyinFeed")}</Button>
        </div>
        <iframe title={tr("platform.douyin")} src="https://www.douyin.com"
          className="flex-1 w-full border-0 bg-black"
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen />
      </div>
    );
  }

  return (
    <div className="absolute inset-0 bg-black text-white flex flex-col" data-douyin-feed="">
      <div className="ios-category-header absolute left-0 right-0 top-0 z-20 flex items-center gap-3 px-5"
        style={{ paddingTop: "calc(var(--sat, 0px) + 18px)" }}>
        <VideoTitleMenu current="douyin" title={tr("platform.douyin")} />
        <span className="flex-1" />
        <Button aria-label={tr("common.refresh")} onClick={() => { setItems([]); setActive(0); void loadFeed(); }}
          className="ios-icon-button shrink-0" style={{ background: "rgba(0,0,0,.45)", color: "#fff" }}><IRefresh size={17} /></Button>
        <Button onClick={() => setWebLogin(true)} data-douyin-web-login="" className="ios-filter-pill shrink-0"
          style={{ background: "rgba(0,0,0,.45)", color: "#fff" }}>{tr("platform.douyinLogin")}</Button>
      </div>

      {showCookie && (
        <div className="absolute left-5 right-5 z-30 rounded-3xl p-4" style={{ top: "calc(var(--sat, 0px) + 76px)", background: "rgba(20,22,30,.96)" }}>
          <div className="text-[13px] text-white/80">{tr("platform.douyinCookieHint")}</div>
          <textarea value={cookieInput} onChange={(e) => setCookieInput(e.target.value)} rows={3}
            placeholder="Cookie" data-douyin-cookie=""
            className="mt-3 w-full rounded-2xl bg-white/10 px-3 py-2 text-[13px] text-white outline-none" />
          <div className="mt-3 flex gap-2">
            <Button onClick={() => { setShowCookie(false); setWebLogin(true); }} className="ios-filter-pill is-active">{tr("platform.douyinWebLogin")}</Button>
            <Button onClick={saveCookie} className="ios-filter-pill">{tr("common.save")}</Button>
            <Button onClick={() => setShowCookie(false)} className="ios-filter-pill">{tr("common.cancel")}</Button>
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-4 px-8 text-center">
          <div className="text-[15px] text-white/85">{loading ? tr("iptv.loading") : error || tr("iptv.loading")}</div>
          {!loading && (
            <div className="flex gap-2">
              <Button onClick={() => void loadFeed()} className="ios-filter-pill">{tr("iptv.retry")}</Button>
              <Button onClick={() => setWebLogin(true)} className="ios-filter-pill">{tr("platform.douyinLogin")}</Button>
              <Button onClick={() => setWebFallback(true)} className="ios-filter-pill">{tr("platform.douyinWeb")}</Button>
            </div>
          )}
        </div>
      ) : (
        <div ref={scrollerRef} onScroll={onScroll} className="flex-1 min-h-0 overflow-y-auto"
          style={{ scrollSnapType: "y mandatory", scrollbarWidth: "none" }}>
          {items.map((a, i) => (
            <section key={a.id} data-douyin-item="" className="relative h-full w-full shrink-0 overflow-hidden"
              style={{ scrollSnapAlign: "start", scrollSnapStop: "always" }}>
              <video src={i === active ? a.playUrl : undefined} poster={a.cover || undefined}
                autoPlay={i === active} loop playsInline muted={i !== active}
                className="absolute inset-0 h-full w-full object-contain bg-black" />
              <div className="absolute right-4 z-10 flex flex-col items-center gap-5" style={{ bottom: 110 }}>
                {a.avatar && (
                  <div className="relative">
                    <img src={a.avatar} alt="" className="h-12 w-12 rounded-full border-2 border-white object-cover" />
                    {!a.following && (
                      <Button aria-label={tr("platform.douyinFollow")} onClick={() => void act(a, "follow")}
                        className="absolute -bottom-2 left-1/2 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full text-white"
                        style={{ background: "#fe2c55" }}><IPlus size={12} /></Button>
                    )}
                  </div>
                )}
                <Button aria-label={tr("platform.douyinLike")} onClick={() => void act(a, "like")}
                  className="flex flex-col items-center gap-1 text-white">
                  {a.liked ? <IHeartF size={34} style={{ color: "#fe2c55" }} /> : <IHeart size={34} />}
                  <span className="text-[12px] font-medium">{fmtCount(a.digg)}</span>
                </Button>
                <Button aria-label={tr("platform.douyinComment")} onClick={() => void openComments(a)}
                  className="flex flex-col items-center gap-1 text-white">
                  <IComment size={32} />
                  <span className="text-[12px] font-medium">{fmtCount(a.comment)}</span>
                </Button>
                <Button aria-label={tr("platform.douyinCollect")} onClick={() => void act(a, "collect")}
                  className="flex flex-col items-center gap-1 text-white">
                  {a.collected ? <IStarF size={32} style={{ color: "#face15" }} /> : <IStar size={32} />}
                  <span className="text-[12px] font-medium">{fmtCount(a.collect)}</span>
                </Button>
              </div>
              <div className="absolute left-5 right-24 z-10" style={{ bottom: 36 }}>
                <div className="flex items-center gap-3">
                  <span className="text-[16px] font-bold">@{a.authorName}</span>
                  <Button onClick={() => void act(a, "follow")} className="rounded-full px-3 py-1 text-[12.5px] font-medium text-white"
                    style={{ background: a.following ? "rgba(255,255,255,.22)" : "#fe2c55" }}>
                    {a.following ? tr("platform.douyinFollowing") : tr("platform.douyinFollow")}
                  </Button>
                </div>
                {a.desc && <div className="mt-2 text-[14px] leading-snug text-white/92">{a.desc}</div>}
              </div>
            </section>
          ))}
        </div>
      )}

      {commentsFor && (
        <div className="absolute inset-x-0 bottom-0 z-30 flex max-h-[62%] flex-col rounded-t-3xl"
          style={{ background: "rgba(18,20,28,.98)" }} data-douyin-comments="">
          <div className="flex items-center px-5 py-4">
            <span className="flex-1 text-[15px] font-semibold">{tr("platform.douyinComment")} {fmtCount(commentsFor.comment)}</span>
            <Button aria-label={tr("common.close")} onClick={() => setCommentsFor(null)} className="ios-icon-button"><IClose size={16} /></Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
            {comments.length === 0
              ? <div className="py-8 text-center text-[13px] text-white/60">{tr("iptv.loading")}</div>
              : comments.map((c) => (
                <div key={c.id} className="py-3">
                  <div className="text-[13px] font-medium text-white/70">{c.user}</div>
                  <div className="mt-1 text-[14px] leading-snug">{c.text}</div>
                  <div className="mt-1 flex items-center gap-1 text-[12px] text-white/50"><IHeart size={12} /> {fmtCount(c.digg)}</div>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
