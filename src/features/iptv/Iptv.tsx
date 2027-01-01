import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { ICheck, IChevronDown, IChevronUp, IExpand, IHistory, INext, IPauseF, IPip, IPlayF, IPlus, IPrev, IRefresh, IClose, IStar, IStarF, ITv } from "../../shared/ui/icons";
import { connectNativeMedia, playbackSource } from "../playback/mediaTransport";
import VideoTitleMenu from "../category/VideoTitleMenu";
import { ConfirmDialog, Empty } from "../../shared/ui/ui";
import { useToast } from "../../shared/model/store";

/* 电视直播：用户自导入 m3u/txt 订阅，不内置任何源。拉取走原生请求
   （iptv_fetch_playlist）避开 WebView 跨域，预览环境回退 fetch。
   播放必须走本地媒体路由 /hls（与主播放器一致）：直播流多为 http
   直链，iOS ATS 会拦、WKWebView 也跨域，直连必然黑屏。失败自动
   换下一条线路，全部失败给重试/换线入口。频道成千上万时只增量
   渲染窗口，避免一次挂几千个 DOM 卡死滚动。 */

type Channel = { name: string; group: string; logo?: string; tvgId?: string; lines: string[] };
type Playlist = { url: string; name?: string; enabled?: boolean; updatedAt?: number; channels: Channel[]; epgUrl?: string };
type Programme = { channel: string; start: number; stop: number; title: string };

const STORAGE_KEY = "hghubx_iptv_playlists_v1";
const FAV_KEY = "hghubx_iptv_favorites_v1";
const RECENT_KEY = "hghubx_iptv_recent_v1";
const GROUP_PREFS_KEY = "hghubx_iptv_group_prefs_v1"; // 旧全局分组偏好，仅迁移读取
const GROUP_PREFS_BY_SOURCE_KEY = "hghubx_iptv_group_prefs_by_source_v1";
const CHECKS_KEY = "hghubx_iptv_checks_v1";
const LAST_GROUP_KEY = "hghubx_iptv_last_group_v1";
const LAST_CHANNEL_KEY = "hghubx_iptv_last_channel_v1";
const FAV_GROUP = "__fav__";
const RECENT_GROUP = "__recent__";

function channelKey(c: Channel): string {
  return `${c.group}\n${c.name}`;
}

function playlistDisplayName(p: Playlist): string {
  if (p.name) return p.name;
  if (p.url.startsWith("file:")) return p.url.slice(5).replace(/\.(m3u8?|txt)$/i, "");
  try { return new URL(p.url).hostname; } catch { return p.url; }
}

function normalizeChannel(raw: unknown): Channel | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const lines = Array.isArray(c.lines)
    ? c.lines.filter((x): x is string => typeof x === "string" && /^https?:\/\//i.test(x))
    : typeof c.url === "string" && /^https?:\/\//i.test(c.url) ? [c.url] : [];
  if (!lines.length || typeof c.name !== "string" || !c.name) return null;
  return {
    name: c.name,
    group: typeof c.group === "string" ? c.group : "",
    logo: typeof c.logo === "string" ? c.logo : undefined,
    tvgId: typeof c.tvgId === "string" ? c.tvgId : undefined,
    lines: [...new Set(lines)],
  };
}

function loadPlaylists(): Playlist[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown[];
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((p) => {
      if (!p || typeof p !== "object") return [];
      const item = p as Record<string, unknown>;
      if (typeof item.url !== "string" || !Array.isArray(item.channels)) return [];
      return [{
        url: item.url,
        name: typeof item.name === "string" && item.name ? item.name : undefined,
        enabled: item.enabled !== false,
        updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : undefined,
        channels: item.channels.flatMap((c) => { const n = normalizeChannel(c); return n ? [n] : []; }),
        epgUrl: typeof item.epgUrl === "string" ? item.epgUrl : undefined,
      }];
    });
  } catch { return []; }
}

function loadStringList(key: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 存储满时保留内存态 */ }
}

function mergeChannels(list: Channel[]): Channel[] {
  const byKey = new Map<string, Channel>();
  for (const c of list) {
    const key = channelKey(c);
    const prev = byKey.get(key);
    if (prev) {
      prev.lines = [...new Set([...prev.lines, ...c.lines])];
      prev.logo ??= c.logo;
      prev.tvgId ??= c.tvgId;
    } else {
      byKey.set(key, { ...c, lines: [...new Set(c.lines)] });
    }
  }
  return [...byKey.values()];
}

function cleanStreamUrl(url: string): string {
  // txt/m3u 常见「url$线路名」后缀，去掉 $ 后注释部分
  return url.split("$")[0].trim();
}

export function parsePlaylist(text: string): { channels: Channel[]; epgUrl?: string } {
  const channels: Channel[] = [];
  let epgUrl: string | undefined;
  let pending: Omit<Channel, "lines"> | null = null;
  let txtGroup = "";
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXTM3U")) {
      epgUrl = /(?:x-tvg-url|url-tvg|tvg-url)=["']([^"']+)["']/i.exec(line)?.[1]?.split(",")[0]?.trim() || epgUrl;
      continue;
    }
    if (line.startsWith("#EXTINF")) {
      const name = line.slice(line.lastIndexOf(",") + 1).trim();
      const attr = (key: string) => new RegExp(`${key}=["']([^"']*)["']`, "i").exec(line)?.[1]?.trim() || undefined;
      pending = { name: name || attr("tvg-name") || "", group: attr("group-title") || "", logo: attr("tvg-logo"), tvgId: attr("tvg-id") || attr("tvg-name") };
      continue;
    }
    if (line.startsWith("#")) continue;
    if (pending) {
      const url = cleanStreamUrl(line);
      if (/^https?:\/\//i.test(url) && pending.name) channels.push({ ...pending, lines: [url] });
      pending = null;
      continue;
    }
    // txt 格式：分组名,#genre# / 频道名,url / 频道名,url1#url2
    const comma = line.indexOf(",");
    if (comma > 0) {
      const name = line.slice(0, comma).trim();
      const rest = line.slice(comma + 1).trim();
      if (rest.startsWith("#genre#")) { txtGroup = name; continue; }
      const lines = rest.split("#").map(cleanStreamUrl).filter((u) => /^https?:\/\//i.test(u));
      if (name && lines.length) channels.push({ name, group: txtGroup, lines });
    }
  }
  return { channels: mergeChannels(channels), epgUrl };
}

function decodeBytes(bytes: Uint8Array): string {
  const body = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.slice(3) : bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    try { return new TextDecoder("gbk").decode(body); } catch { return new TextDecoder().decode(body); }
  }
}

async function fetchTextNative(url: string): Promise<string> {
  const b64 = await invoke<string>("iptv_fetch_playlist", { url });
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return decodeBytes(bytes);
}

async function fetchText(url: string): Promise<string> {
  try {
    return await fetchTextNative(url);
  } catch (error) {
    // 预览/无原生宿主时回退 WebView fetch；真机原生失败直接报具体原因
    const message = error instanceof Error ? error.message : String(error);
    if (!/not.*tauri|__TAURI|invoke/i.test(message) && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      throw error;
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return decodeBytes(new Uint8Array(await res.arrayBuffer()));
  }
}

const DEFAULT_EPG_URLS = ["https://epg.112114.xyz/pp.xml", "https://live.fanmingming.com/e.xml"];
function normalizeChannelName(name: string): string {
  return name.toLowerCase().replace(/[\s\-_·.]/g, "")
    .replace(/(高清|超清|标清|hd|uhd|4k|1080p|720p)$/i, "")
    .replace(/^cctv0+(\d)/, "cctv$1");
}
function parseXmltv(text: string): Programme[] {
  const programmes: Programme[] = [];
  const parseTime = (value: string): number => {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/.exec(value.trim());
    if (!m) return 0;
    const [, y, mo, d, h, mi, s, tz] = m;
    const offset = tz ? (tz[0] === "-" ? -1 : 1) * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3))) : 0;
    return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)) - offset * 60000;
  };
  for (const match of text.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi)) {
    const attrs = match[1];
    const channel = /channel=["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
    const start = parseTime(/start=["']([^"']+)["']/i.exec(attrs)?.[1] ?? "");
    const stop = parseTime(/stop=["']([^"']+)["']/i.exec(attrs)?.[1] ?? "");
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(match[2])?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, "").trim() ?? "";
    if (channel && start && title) programmes.push({ channel, start, stop, title });
  }
  return programmes;
}

function importErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const http = /HTTP\s*(\d{3})/i.exec(message)?.[1] ?? (/^\d{3}$/.test(message) ? message : null);
  if (http) return tr("iptv.importFailedHttp", http);
  if (message === "empty") return tr("iptv.importFailedEmpty");
  if (/NET_INVALID_URL/i.test(message)) return tr("iptv.importFailedInvalidUrl");
  if (/NET_TOO_LARGE/i.test(message)) return tr("iptv.importFailedTooLarge");
  return tr("iptv.importFailedNetwork", message.slice(0, 80));
}

/* 订阅行左滑删除（iOS 列表惯例）：左滑露出红色删除，点删除仍走
   二次确认；不再常驻 × 钮，避免与刷新钮挨着误触。竖滑让给弹窗
   滚动（touch-action: pan-y），横滑才接管；滑开状态下点行内任意处
   先收起、不触发改名/开关。 */
const SWIPE_DELETE_W = 76;
function SwipeDeleteRow({ rowId, open, onOpenChange, onDelete, disabled, className, children }: {
  rowId: string; open: boolean; onOpenChange: (open: boolean) => void;
  onDelete: () => void; disabled?: boolean; className?: string; children: ReactNode;
}) {
  const [dragX, setDragX] = useState<number | null>(null);
  const startRef = useRef<{ id: number; x: number; y: number; base: number; axis: "h" | "v" | null; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const offset = dragX ?? (open ? -SWIPE_DELETE_W : 0);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button > 0) return;
    if ((e.target as HTMLElement).closest("[data-iptv-swipe-delete]")) return;
    startRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, base: open ? -SWIPE_DELETE_W : 0, axis: null, moved: false };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = startRef.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
      s.axis = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
      if (s.axis === "h") { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 已释放 */ } }
    }
    if (s.axis !== "h") return;
    if (Math.abs(dx) > 8) s.moved = true;
    setDragX(Math.max(-SWIPE_DELETE_W, Math.min(0, s.base + dx)));
  };
  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = startRef.current;
    if (!s || s.id !== e.pointerId) return;
    startRef.current = null;
    if (s.axis === "h") {
      suppressClickRef.current = s.moved;
      onOpenChange(offset < -SWIPE_DELETE_W / 2);
    }
    setDragX(null);
  };
  return (
    <div data-iptv-playlist-row={rowId} data-iptv-swipe-open={open ? "" : undefined}
      className="relative mt-2 overflow-hidden rounded-2xl"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={endDrag} onPointerCancel={endDrag}
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest("[data-iptv-swipe-delete]")) return;
        if (suppressClickRef.current) { suppressClickRef.current = false; e.preventDefault(); e.stopPropagation(); return; }
        if (open) { e.preventDefault(); e.stopPropagation(); onOpenChange(false); }
      }}>
      <button type="button" data-iptv-swipe-delete="" aria-label={tr("iptv.removePlaylist")}
        tabIndex={open ? 0 : -1} onClick={onDelete}
        className="absolute inset-y-0 right-0 flex items-center justify-center text-[14px] font-medium text-white"
        style={{ width: SWIPE_DELETE_W, background: "#ff3b30", visibility: offset < 0 ? "visible" : "hidden" }}>
        {tr("common.delete")}
      </button>
      <div className={`relative flex items-center gap-2 bg-s1 text-[12.5px] ${className ?? ""}`}
        style={{
          transform: `translateX(${offset}px)`,
          transition: dragX === null ? "transform .22s cubic-bezier(.22,1,.36,1)" : "none",
          touchAction: "pan-y",
        }}>
        {children}
      </div>
    </div>
  );
}

type GroupPrefs = { order: string[]; hidden: string[] };
function groupNameOf(c: Channel): string { return c.group || tr("iptv.ungrouped"); }
function playlistGroups(p: Playlist): string[] { return [...new Set(p.channels.map(groupNameOf))]; }
function parseGroupPrefs(raw: unknown): GroupPrefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as { order?: unknown; hidden?: unknown };
  return {
    order: Array.isArray(r.order) ? r.order.filter((x): x is string => typeof x === "string") : [],
    hidden: Array.isArray(r.hidden) ? r.hidden.filter((x): x is string => typeof x === "string") : [],
  };
}
/* 分组隐藏/排序按订阅独立。旧全局偏好迁移：分发给每个含该分组的
   订阅，可见行为与迁移前一致；之后各源独立改互不影响。 */
function loadGroupPrefsBySource(): Record<string, GroupPrefs> {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUP_PREFS_BY_SOURCE_KEY) ?? "null") as unknown;
    if (raw && typeof raw === "object") {
      return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, parseGroupPrefs(v)]));
    }
    const legacy = parseGroupPrefs(JSON.parse(localStorage.getItem(GROUP_PREFS_KEY) ?? "{}") as unknown);
    if (!legacy.order.length && !legacy.hidden.length) return {};
    const out: Record<string, GroupPrefs> = {};
    for (const p of loadPlaylists()) {
      const mine = new Set(playlistGroups(p));
      out[p.url] = { order: legacy.order.filter((g) => mine.has(g)), hidden: legacy.hidden.filter((g) => mine.has(g)) };
    }
    return out;
  } catch { return {}; }
}
function sortedPlaylistGroups(p: Playlist, prefs: GroupPrefs | undefined): string[] {
  const order = prefs?.order ?? [];
  return playlistGroups(p).sort((a, b) => {
    const ra = order.indexOf(a); const rb = order.indexOf(b);
    return (ra < 0 ? 1e9 : ra) - (rb < 0 ? 1e9 : rb);
  });
}

export default function IptvPage({ wide }: { wide?: boolean }) {
  const toast = useToast();
  const [playlists, setPlaylists] = useState<Playlist[]>(loadPlaylists);
  const [favorites, setFavorites] = useState<string[]>(() => loadStringList(FAV_KEY));
  const [recent, setRecent] = useState<string[]>(() => loadStringList(RECENT_KEY));
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState(() => { try { return localStorage.getItem(LAST_GROUP_KEY) ?? ""; } catch { return ""; } });
  const [query, setQuery] = useState("");
  const [currentKey, setCurrentKey] = useState(() => { try { return localStorage.getItem(LAST_CHANNEL_KEY) ?? ""; } catch { return ""; } });
  const [lineIndex, setLineIndex] = useState(0);
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [showImport, setShowImport] = useState(false);
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  const [swipeOpenUrl, setSwipeOpenUrl] = useState<string | null>(null);
  // 每源管理分组默认收起一行，点开才展开；展开状态按源记住
  const [groupsExpanded, setGroupsExpanded] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem("hghubx_iptv_groups_expanded_v1");
      if (raw === "1") return Object.fromEntries(loadPlaylists().map((p) => [p.url, true]));
      const parsed = JSON.parse(raw ?? "{}") as unknown;
      return parsed && typeof parsed === "object"
        ? Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, v]) => v === true).map(([k]) => [k, true]))
        : {};
    } catch { return {}; }
  });
  const [checks, setChecks] = useState<Record<string, boolean | "unknown">>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(CHECKS_KEY) ?? "{}") as Record<string, unknown>;
      return Object.fromEntries(Object.entries(raw).filter(([, v]) => v === true || v === false || v === "unknown")) as Record<string, boolean | "unknown">;
    } catch { return {}; }
  });
  const [checking, setChecking] = useState("");
  const checkAbortRef = useRef(false);
  const [groupPrefsBySource, setGroupPrefsBySource] = useState<Record<string, GroupPrefs>>(loadGroupPrefsBySource);
  const [playState, setPlayState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const [playerCollapsed, setPlayerCollapsed] = useState(false);
  const [showEpg, setShowEpg] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const manuallyPausedRef = useRef(false);
  const [editingPlaylist, setEditingPlaylist] = useState<{ url: string; draft: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [renderLimit, setRenderLimit] = useState(120);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const wasPlayingRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const channels = useMemo(() => mergeChannels(playlists.filter((p) => p.enabled !== false).flatMap((p) => p.channels)), [playlists]);
  const allGroups = useMemo(() => [...new Set(channels.map(groupNameOf))], [channels]);
  // 频道页胶囊合并显示：分组在任一启用源未隐藏即显示；排序取各源名次最小者
  const groups = useMemo(() => {
    const rank = new Map<string, number>();
    const visible = new Set<string>();
    for (const p of playlists) {
      if (p.enabled === false) continue;
      const prefs = groupPrefsBySource[p.url];
      for (const g of playlistGroups(p)) {
        if (!prefs?.hidden.includes(g)) visible.add(g);
        const i = prefs?.order.indexOf(g) ?? -1;
        if (i >= 0) rank.set(g, Math.min(rank.get(g) ?? Number.MAX_SAFE_INTEGER, i));
      }
    }
    return allGroups.filter((g) => visible.has(g))
      .sort((a, b) => (rank.get(a) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b) ?? Number.MAX_SAFE_INTEGER));
  }, [allGroups, playlists, groupPrefsBySource]);
  const byKey = useMemo(() => new Map(channels.map((c) => [channelKey(c), c])), [channels]);
  const visible = useMemo(() => {
    const base = group === FAV_GROUP
      ? favorites.flatMap((k) => { const c = byKey.get(k); return c ? [c] : []; })
      : group === RECENT_GROUP
        ? recent.flatMap((k) => { const c = byKey.get(k); return c ? [c] : []; })
        : channels.filter((c) => !group || (c.group || tr("iptv.ungrouped")) === group);
    const q = query.trim().toLowerCase();
    // 搜索跨全部频道（不受当前分组限制），也匹配分组名
    return q ? channels.filter((c) => c.name.toLowerCase().includes(q) || (c.group || "").toLowerCase().includes(q)) : base;
  }, [channels, group, query, favorites, recent, byKey]);
  const groupCount = useMemo(() => group === FAV_GROUP
    ? favorites.filter((k) => byKey.has(k)).length
    : group === RECENT_GROUP
      ? recent.filter((k) => byKey.has(k)).length
      : channels.filter((c) => !group || (c.group || tr("iptv.ungrouped")) === group).length,
  [channels, group, favorites, recent, byKey]);
  const current = byKey.get(currentKey) ?? null;
  const currentUrl = current?.lines[Math.min(lineIndex, current.lines.length - 1)] ?? "";

  const epgNowByChannel = useMemo(() => {
    const now = Date.now();
    const map = new Map<string, string>();
    for (const prog of programmes) {
      if (prog.start <= now && (!prog.stop || prog.stop > now)) map.set(normalizeChannelName(prog.channel), prog.title);
    }
    return map;
  }, [programmes]);

  const epg = useMemo(() => {
    if (!current || !programmes.length) return null;
    const now = Date.now();
    const mine = programmes
      .filter((p) => normalizeChannelName(p.channel) === normalizeChannelName(current.tvgId || "") || normalizeChannelName(p.channel) === normalizeChannelName(current.name))
      .sort((a, b) => a.start - b.start);
    const nowP = mine.find((p) => p.start <= now && (!p.stop || p.stop > now));
    const nextP = mine.find((p) => p.start > now);
    return nowP || nextP ? { nowP, nextP } : null;
  }, [current, programmes]);

  const epgDay = useMemo(() => {
    if (!current) return [];
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const dayEnd = dayStart.getTime() + 24 * 3600e3;
    return programmes
      .filter((prog) => (normalizeChannelName(prog.channel) === normalizeChannelName(current.tvgId || "") || normalizeChannelName(prog.channel) === normalizeChannelName(current.name))
        && prog.start < dayEnd && (!prog.stop || prog.stop > dayStart.getTime()))
      .sort((a, b) => a.start - b.start);
  }, [current, programmes]);

  useEffect(() => { save(STORAGE_KEY, playlists); }, [playlists]);
  useEffect(() => { save(FAV_KEY, favorites); }, [favorites]);
  useEffect(() => { save(RECENT_KEY, recent); }, [recent]);
  useEffect(() => { save(GROUP_PREFS_BY_SOURCE_KEY, groupPrefsBySource); }, [groupPrefsBySource]);
  useEffect(() => { save(CHECKS_KEY, checks); }, [checks]);
  // 记住上次分组：打开默认上次，不回全部；分组已不存在/被隐藏时才回全部
  useEffect(() => { try { localStorage.setItem(LAST_GROUP_KEY, group); } catch { /* ignore */ } }, [group]);
  // 记住上次频道：打开自动播上次频道；频道已不存在则清掉不播
  useEffect(() => { if (currentKey) { try { localStorage.setItem(LAST_CHANNEL_KEY, currentKey); } catch { /* ignore */ } } }, [currentKey]);
  // 全屏进出不暂停：进全屏前记下播放状态，退出/模式变化后若原本在播就恢复
  // （iOS 原生全屏退出时会把 video 暂停）。手动暂停时 wasPlaying=false，不会被误恢复。
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const resume = () => {
      if (!wasPlayingRef.current) return;
      void video.play().catch(() => {});
      window.setTimeout(() => { if (wasPlayingRef.current && video.paused) void video.play().catch(() => {}); }, 350);
      window.setTimeout(() => { if (wasPlayingRef.current && video.paused) void video.play().catch(() => {}); }, 900);
    };
    const begin = () => { wasPlayingRef.current = !video.paused; resume(); };
    video.addEventListener("webkitbeginfullscreen", begin);
    video.addEventListener("webkitendfullscreen", resume);
    video.addEventListener("webkitpresentationmodechanged", resume);
    document.addEventListener("fullscreenchange", resume);
    document.addEventListener("webkitfullscreenchange", resume);
    return () => {
      video.removeEventListener("webkitbeginfullscreen", begin);
      video.removeEventListener("webkitendfullscreen", resume);
      video.removeEventListener("webkitpresentationmodechanged", resume);
      document.removeEventListener("fullscreenchange", resume);
      document.removeEventListener("webkitfullscreenchange", resume);
    };
  }, [currentKey]);
  useEffect(() => {
    if (channels.length && currentKey && !byKey.has(currentKey)) {
      try { localStorage.removeItem(LAST_CHANNEL_KEY); } catch { /* ignore */ }
      setCurrentKey("");
    }
  }, [channels.length, byKey, currentKey]);
  useEffect(() => {
    if (!channels.length || !group || group === FAV_GROUP || group === RECENT_GROUP) return;
    if (!groups.includes(group)) setGroup("");
  }, [channels.length, groups, group]);

  // 当前分组一键检测：限并发 6 探首条线路 m3u8，状态点绿/红，持久化
  const checkVisible = async () => {
    if (checking) { checkAbortRef.current = true; return; }
    const targets = visible.slice(0, 500);
    if (!targets.length) return;
    checkAbortRef.current = false;
    let done = 0;
    setChecking(`0/${targets.length}`);
    const queue = [...targets];
    const worker = async () => {
      while (queue.length && !checkAbortRef.current) {
        const c = queue.shift()!;
        // 多线任一探活即绿；没有 m3u8 线路探不了，标未知不标红
        const probeLines = c.lines.filter((u) => /\.m3u8(\?|$)/i.test(u)).slice(0, 4);
        let result: boolean | "unknown" = "unknown";
        if (probeLines.length) {
          const outcomes = await Promise.all(probeLines.map(async (u) => {
            try { return (await fetchText(u)).includes("#EXTM3U"); } catch { return false; }
          }));
          result = outcomes.some(Boolean);
        }
        if (!checkAbortRef.current) setChecks((prev) => ({ ...prev, [channelKey(c)]: result }));
        done += 1;
        setChecking(`${done}/${targets.length}`);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    setChecking("");
    if (!checkAbortRef.current) toast(tr("iptv.checkDone", targets.length), "ok");
  };

  const [dragGroup, setDragGroup] = useState<string | null>(null); // `${url}\n${group}`
  const dragRef = useRef<{ url: string; group: string; startY: number; rowH: number; timer: number; active: boolean; groups: string[] } | null>(null);
  const endGroupDrag = () => {
    if (dragRef.current) window.clearTimeout(dragRef.current.timer);
    dragRef.current = null;
    setDragGroup(null);
  };
  const updateSourcePrefs = (url: string, fn: (prev: GroupPrefs) => GroupPrefs) =>
    setGroupPrefsBySource((prev) => ({ ...prev, [url]: fn(prev[url] ?? { order: [], hidden: [] }) }));
  const groupRowPointerDown = (p: Playlist, g: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    const rowH = e.currentTarget.getBoundingClientRect().height + 8;
    const state = { url: p.url, group: g, startY: e.clientY, rowH, timer: 0, active: false,
      groups: sortedPlaylistGroups(p, groupPrefsBySource[p.url]) };
    state.timer = window.setTimeout(() => { state.active = true; setDragGroup(`${p.url}\n${g}`); }, 350);
    dragRef.current = state;
    const move = (ev: PointerEvent) => {
      if (!state.active) return;
      ev.preventDefault();
      const delta = Math.round((ev.clientY - state.startY) / state.rowH);
      if (!delta) return;
      const from = state.groups.indexOf(state.group);
      const to = Math.max(0, Math.min(state.groups.length - 1, from + delta));
      if (from < 0 || to === from) return;
      const order = [...state.groups];
      order.splice(from, 1);
      order.splice(to, 0, state.group);
      state.groups = order;
      state.startY += (to - from) * state.rowH;
      updateSourcePrefs(state.url, (prev) => ({ ...prev, order }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      endGroupDrag();
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const setAllGroupsHidden = (p: Playlist, hide: boolean) => {
    updateSourcePrefs(p.url, (prev) => ({ ...prev, hidden: hide ? playlistGroups(p) : [] }));
  };
  const toggleGroupHidden = (p: Playlist, g: string) => {
    updateSourcePrefs(p.url, (prev) => ({
      ...prev,
      hidden: prev.hidden.includes(g) ? prev.hidden.filter((x) => x !== g) : [...prev.hidden, g],
    }));
  };
  const toggleGroupsExpanded = (url: string) => setGroupsExpanded((prev) => {
    const next = { ...prev, [url]: !prev[url] };
    try { localStorage.setItem("hghubx_iptv_groups_expanded_v1", JSON.stringify(next)); } catch { /* 忽略 */ }
    return next;
  });

  // 节目单：订阅声明 x-tvg-url 优先；txt 源无声明时用默认公开 EPG 按频道名匹配
  useEffect(() => {
    if (!playlists.some((p) => p.enabled !== false)) { setProgrammes([]); return; }
    const declared = playlists.find((p) => p.enabled !== false && p.epgUrl)?.epgUrl;
    const urls = declared ? [declared, ...DEFAULT_EPG_URLS] : DEFAULT_EPG_URLS;
    let cancelled = false;
    void (async () => {
      for (const url of urls) {
        try {
          const parsed = parseXmltv(await fetchText(url));
          const now = Date.now();
          if (parsed.some((prog) => prog.start <= now && (!prog.stop || prog.stop > now))) {
            if (!cancelled) setProgrammes(parsed);
            return;
          }
        } catch { /* 试下一个 */ }
      }
      if (!cancelled) setProgrammes([]);
    })();
    return () => { cancelled = true; };
  }, [playlists]);

  useEffect(() => { setRenderLimit(120); }, [group, query]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setRenderLimit((n) => n + 120);
    }, { rootMargin: "600px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible.length, renderLimit]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !currentUrl || !current) return;
    let hls: { destroy: () => void; startLoad: (n?: number) => void; recoverMediaError: () => void } | null = null;
    let cancelled = false;
    let settled = false;
    setPlayState("loading");
    // 并发探测备线：当前线慢/死时直接跳已探活的线，不再逐条串行等超时
    // （此前每条死线等满 15 秒，多线频道要等几十秒才报错/换线）。
    const probedOk = new Set<number>();
    if (current.lines.length > 1) {
      current.lines.forEach((url, i) => {
        if (i === lineIndex || !/\.m3u8(\?|$)/i.test(url)) return;
        void Promise.race([
          fetchText(url).then((t) => t.includes("#EXTM3U")).catch(() => false),
          new Promise<boolean>((r) => window.setTimeout(() => r(false), 5000)),
        ]).then((good) => { if (good && !cancelled) probedOk.add(i); });
      });
    }
    const fail = (force = false) => {
      if (cancelled || manuallyPausedRef.current || (settled && !force)) return;
      settled = true;
      const probed = [...probedOk].filter((i) => i !== lineIndex).sort((a, b) => a - b)[0];
      const next = probed ?? (lineIndex + 1 < current.lines.length ? lineIndex + 1 : -1);
      if (next >= 0) {
        toast(tr("iptv.playFailedLine", lineIndex + 1), "info");
        setLineIndex(next);
      } else {
        setPlayState("error");
      }
    };
    const ok = () => { if (!cancelled) { settled = true; setPlayState("playing"); } };
    // 分阶段超时：7 秒没拿到清单/就绪就换线；5 秒没画面且有探活备线提前换；
    // 拿到清单后给 8 秒出画面，总上限 12 秒（此前一刀切 15 秒）。
    let manifestSeen = false;
    const timer = window.setTimeout(() => { if (video.readyState < 3) fail(); }, 12000);
    const manifestTimer = window.setTimeout(() => { if (!manifestSeen && video.readyState < 3) fail(); }, 7000);
    const earlyTimer = window.setTimeout(() => {
      if (video.readyState < 3 && [...probedOk].some((i) => i !== lineIndex)) fail();
    }, 5000);
    const onVideoError = () => fail();
    let lastStallRecover = 0;
    const onStalled = () => {
      const now = Date.now();
      if (cancelled || video.paused || now - lastStallRecover < 4000) return;
      lastStallRecover = now;
      hls?.startLoad(-1);
      void video.play().catch(() => {});
    };
    video.addEventListener("canplay", ok);
    video.addEventListener("error", onVideoError);
    video.addEventListener("waiting", onStalled);
    video.addEventListener("stalled", onStalled);
    // 播着卡住自恢复：进度停滞先跳直播边缘+重拉分片，仍卡再换线
    let lastTime = -1; let stallChecks = 0; let recovered = false;
    const watchdog = window.setInterval(() => {
      if (cancelled || video.paused || video.ended || video.readyState < 2) { lastTime = video.currentTime; return; }
      if (Math.abs(video.currentTime - lastTime) > 0.1) { lastTime = video.currentTime; stallChecks = 0; recovered = false; return; }
      lastTime = video.currentTime;
      stallChecks += 1;
      if (stallChecks < 3) return; // 约 6 秒无进度
      stallChecks = 0;
      if (!recovered) {
        recovered = true;
        try {
          const end = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
          if (end > video.currentTime + 2) video.currentTime = Math.max(0, end - 1);
        } catch { /* ignore */ }
        hls?.startLoad(-1);
        void video.play().catch(() => {});
      } else {
        fail(true);
      }
    }, 2000);
    // iOS AVFoundation 拉不了 hg:// 自定义 scheme（主播放器同理走 hls.js/MMS，
    // 原生直连走 media_http_origin loopback）。此前 canPlayType 为真就直连
    // hg://localhost/hls 必然黑屏。照主播放器：hls.js 优先，原生走 loopback。
    let detachNative: (() => void) | null = null;
    void import("hls.js").then(({ default: Hls }) => {
      if (cancelled) return;
      const source = playbackSource(currentUrl, Hls.isSupported());
      if (source.engine === "hls.js") {
        const instance = new Hls({
          enableWorker: false, liveSyncDurationCount: 3, maxBufferLength: 30,
          maxMaxBufferLength: 60, backBufferLength: 30,
          startFragPrefetch: true, capLevelToPlayerSize: false,
          manifestLoadingTimeOut: 7000, manifestLoadingMaxRetry: 0,
          fragLoadingTimeOut: 10000, fragLoadingMaxRetry: 2, fragLoadingRetryDelay: 300,
        });
        hls = instance;
        instance.on(Hls.Events.ERROR, (_e, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) { instance.recoverMediaError(); return; }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) { instance.startLoad(-1); return; }
          fail(true);
        });
        instance.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          manifestSeen = true;
          // 清晰度选最高码率（不按播放器尺寸限），网络真扛不住时 ABR 仍可降
          if (data.levels.length > 1) instance.nextLevel = data.levels.length - 1;
          video.play().catch(() => {});
        });
        instance.loadSource(source.url);
        instance.attachMedia(video);
      } else {
        detachNative = connectNativeMedia(video, source, {
          isCurrent: () => !cancelled,
          onReady: () => { manifestSeen = true; video.play().catch(() => {}); },
          onError: () => fail(true),
        });
      }
    }).catch(() => {
      if (cancelled) return;
      const source = playbackSource(currentUrl, false);
      detachNative = connectNativeMedia(video, source, {
        isCurrent: () => !cancelled,
        onReady: () => { manifestSeen = true; video.play().catch(() => {}); },
        onError: () => fail(true),
      });
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(manifestTimer);
      window.clearTimeout(earlyTimer);
      window.clearInterval(watchdog);
      video.removeEventListener("canplay", ok);
      video.removeEventListener("error", onVideoError);
      video.removeEventListener("waiting", onStalled);
      video.removeEventListener("stalled", onStalled);
      
      hls?.destroy();
      detachNative?.();
      video.removeAttribute("src");
      video.load();
    };
  }, [currentUrl, current, lineIndex, attempt, toast]);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const playChannel = (channel: Channel, line = 0) => {
    const key = channelKey(channel);
    setCurrentKey(key);
    manuallyPausedRef.current = false;
    setPaused(false);
    setPlayerCollapsed(false);
    setLineIndex(line);
    setPlayState("loading");
    setAttempt((n) => n + 1);
    setRecent((prev) => [key, ...prev.filter((k) => k !== key)].slice(0, 30));
  };

  const stepChannel = (delta: number) => {
    if (!visible.length) return;
    const index = visible.findIndex((c) => channelKey(c) === currentKey);
    const next = visible[(index + delta + visible.length) % visible.length] ?? visible[0];
    if (next) playChannel(next);
  };

  const toggleFavorite = (channel: Channel) => {
    const key = channelKey(channel);
    setFavorites((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [key, ...prev]));
  };

  const importUrl = async (url: string) => {
    const trimmed = url.trim();
    if (busy) return;
    if (!/^https?:\/\//i.test(trimmed)) {
      toast(tr("iptv.importFailedInvalidUrl"), "info");
      return;
    }
    setBusy(true);
    try {
      const parsed = parsePlaylist(await fetchText(trimmed));
      if (!parsed.channels.length) throw new Error("empty");
      applyPlaylistUpdate(trimmed, parsed.channels, parsed.epgUrl);
      setInput("");
      toast(tr("iptv.importDone", parsed.channels.length), "ok");
    } catch (error) {
      toast(importErrorMessage(error), "info");
    } finally { setBusy(false); }
  };

  // 订阅更新（手动/自动/文件）统一落点：保留名字与开关，清掉该订阅旧检测点
  const applyPlaylistUpdate = (url: string, nextChannels: Channel[], epgUrl?: string, name?: string) => {
    setPlaylists((prev) => {
      const old = prev.find((p) => p.url === url);
      const staleKeys = new Set([...(old?.channels ?? []), ...nextChannels].map(channelKey));
      setChecks((prevChecks) => Object.fromEntries(Object.entries(prevChecks).filter(([k]) => !staleKeys.has(k))));
      const next: Playlist = {
        url, channels: nextChannels, epgUrl,
        name: name ?? old?.name, enabled: old?.enabled !== false, updatedAt: Date.now(),
      };
      // 原地替换保持订阅顺序，自动更新不把订阅甩到最后
      return old ? prev.map((p) => (p.url === url ? next : p)) : [...prev, next];
    });
  };

  const importFile = async (file: File) => {
    if (busy) return;
    setBusy(true);
    try {
      const parsed = parsePlaylist(decodeBytes(new Uint8Array(await file.arrayBuffer())));
      if (!parsed.channels.length) throw new Error("empty");
      applyPlaylistUpdate(`file:${file.name}`, parsed.channels, parsed.epgUrl, file.name.replace(/\.(m3u8?|txt)$/i, ""));
      toast(tr("iptv.importDone", parsed.channels.length), "ok");
    } catch (error) {
      toast(importErrorMessage(error), "info");
    } finally { setBusy(false); }
  };

  // 进页后台自动更新：启用中的链接订阅超过 6 小时没更新就静默刷新，
  // 失败保留旧频道，不打扰（直播源链接常变，过期了用户无从知道）。
  const autoUpdateRanRef = useRef(false);
  useEffect(() => {
    if (autoUpdateRanRef.current) return;
    autoUpdateRanRef.current = true;
    const stale = playlists.filter((p) => p.enabled !== false && /^https?:\/\//i.test(p.url)
      && (!p.updatedAt || Date.now() - p.updatedAt > 6 * 3600e3));
    if (!stale.length) return;
    let cancelled = false;
    void (async () => {
      for (const p of stale) {
        if (cancelled) return;
        try {
          const parsed = parsePlaylist(await fetchText(p.url));
          if (!cancelled && parsed.channels.length) applyPlaylistUpdate(p.url, parsed.channels, parsed.epgUrl);
        } catch { /* 静默保留旧的 */ }
      }
    })();
    return () => { cancelled = true; };
    // 只在进页时跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      manuallyPausedRef.current = false;
      wasPlayingRef.current = true;
      setPaused(false);
      if (playState === "error") { setLineIndex(0); setAttempt((n) => n + 1); return; }
      void video.play().catch(() => {});
    } else {
      manuallyPausedRef.current = true;
      wasPlayingRef.current = false;
      setPaused(true);
      video.pause();
    }
  };

  const fmtTime = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  return (
    <div className="ios-page absolute inset-0 bg-bg flex flex-col">
      <div className="ios-page-heading ios-category-header shrink-0 flex items-center gap-3">
        <VideoTitleMenu current="iptv" title={tr("iptv.title")} />
        <span className="text-[12.5px] font-medium text-mut">{tr("iptv.channels", query.trim() ? visible.length : groupCount)}</span>
        <span className="flex-1" />
        <Button aria-label={tr("iptv.managePlaylists", playlists.length)} aria-haspopup="dialog" data-iptv-manage-open="" onClick={() => setShowImport(true)} className="ios-filter-pill shrink-0"><IPlus size={15} /> {tr("iptv.managePlaylists", playlists.length)}</Button>
      </div>
      <div className="ios-page-body flex-1 min-h-0 flex flex-col pt-2"
        style={{ paddingLeft: "calc(var(--ios-page-inset) + var(--sal, 0px))", paddingRight: "calc(var(--ios-page-inset) + var(--sar, 0px))" }}>
        {current && (
          <div className="mb-3 shrink-0">
            <div className="relative" style={{ display: playerCollapsed ? "none" : undefined }}>
              <video ref={videoRef} playsInline autoPlay data-iptv-video=""
                onClick={togglePlay}
                onPlay={() => { if (!manuallyPausedRef.current) setPaused(false); }}
                onPause={() => { if (manuallyPausedRef.current) setPaused(true); }}
                className="w-full rounded-(--r-sm) bg-black" style={{ aspectRatio: "16 / 9", maxHeight: "42vh", objectFit: "contain" }} />
              {paused && playState !== "error" && (
                <button type="button" aria-label={tr("iptv.play")} data-iptv-resume="" onClick={togglePlay}
                  className="absolute inset-0 flex items-center justify-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/55 text-white"><IPlayF size={30} /></span>
                </button>
              )}
              {playState === "loading" && (
                <div className="absolute inset-0 flex items-center justify-center text-[13px] text-mut pointer-events-none">{tr("iptv.loading")}</div>
              )}
              {playState === "error" && (
                <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-full bg-black/70 px-3 py-1.5">
                  <span className="text-[12.5px] text-on">{tr("iptv.playFailed")}</span>
                  <Button onClick={() => { setLineIndex(0); setAttempt((n) => n + 1); }} className="text-[12.5px] font-semibold text-on pressable">{tr("iptv.retry")}</Button>
                  <Button onClick={() => stepChannel(1)} className="text-[12.5px] font-semibold text-on pressable">{tr("iptv.nextChannel")}</Button>
                </div>
              )}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <Button onClick={() => setShowEpg(true)} data-iptv-epg-open="" className="block max-w-full truncate text-left text-[15px] font-semibold text-on pressable">{current.name}</Button>
                {epg?.nowP && <div className="truncate text-[12.5px] text-mut">{tr("iptv.epgNow", fmtTime(epg.nowP.start), epg.nowP.title)}</div>}
                {epg?.nextP && <div className="truncate text-[12.5px] text-mut">{tr("iptv.epgNext", fmtTime(epg.nextP.start), epg.nextP.title)}</div>}
              </div>
              <Button aria-label={paused ? tr("iptv.play") : tr("iptv.pause")} aria-pressed={paused} data-iptv-toggle-play="" onClick={togglePlay} className="ios-icon-button shrink-0">{paused ? <IPlayF size={17} /> : <IPauseF size={17} />}</Button>
              <Button aria-label={tr("iptv.prevChannel")} onClick={() => stepChannel(-1)} className="ios-icon-button shrink-0"><IPrev size={17} /></Button>
              <Button aria-label={tr("iptv.nextChannel")} onClick={() => stepChannel(1)} className="ios-icon-button shrink-0"><INext size={17} /></Button>
              <Button aria-label={tr("iptv.favorite")} onClick={() => toggleFavorite(current)} className="ios-icon-button shrink-0">
                {favorites.includes(currentKey) ? <IStarF size={17} className="hg-gold" /> : <IStar size={17} />}
              </Button>
              <Button aria-label={tr("common.fullscreen")} data-iptv-fullscreen=""
                onClick={() => { const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null; if (!v) return; wasPlayingRef.current = !v.paused; if (v.webkitEnterFullscreen) v.webkitEnterFullscreen(); else void v.requestFullscreen?.().catch(() => {}); if (wasPlayingRef.current) void v.play().catch(() => {}); }}
                className="ios-icon-button shrink-0"><IExpand size={17} /></Button>
              <Button aria-label="PiP" data-iptv-pip=""
                onClick={() => { const v = videoRef.current as (HTMLVideoElement & { webkitSetPresentationMode?: (m: string) => void }) | null; try { if (v?.webkitSetPresentationMode) v.webkitSetPresentationMode("picture-in-picture"); else void v?.requestPictureInPicture?.().catch(() => {}); } catch { /* PiP unavailable */ } }}
                className="ios-icon-button shrink-0"><IPip size={17} /></Button>
              <Button aria-label={playerCollapsed ? tr("iptv.expandPlayer") : tr("iptv.collapsePlayer")} aria-expanded={!playerCollapsed}
                onClick={() => setPlayerCollapsed((v) => !v)} className="ios-icon-button shrink-0" data-iptv-collapse="">
                {playerCollapsed ? <IChevronDown size={17} /> : <IChevronUp size={17} />}
              </Button>
            </div>
            {current.lines.length > 1 && (
              <div className="mt-2 flex gap-2 overflow-x-auto pb-1" style={{ flexWrap: "nowrap" }}>
                {current.lines.map((_, i) => (
                  <Button key={i} aria-pressed={lineIndex === i} onClick={() => setLineIndex(i)}
                    className={`ios-filter-pill shrink-0 ${lineIndex === i ? "is-active" : ""}`}>
                    {tr("iptv.line", i + 1)}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
        {channels.length > 0 && (
            <div className="mb-3 flex shrink-0 items-center gap-2">
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("iptv.searchChannels")}
                className="min-w-[140px] flex-1 rounded-full bg-s2 px-4 text-[14px] leading-none text-on outline-none" style={{ height: 36 }} />
              <div className="flex min-w-0 shrink items-center gap-2 overflow-x-auto" style={{ flexWrap: "nowrap" }}>
              {groups.map((g) => (
                <Button key={g} aria-pressed={group === g} onClick={() => setGroup(g)} onContextMenu={(e) => { e.preventDefault(); setShowImport(true); }}
                  className={`ios-filter-pill shrink-0 ${group === g ? "is-active" : ""}`} style={{ height: 36, whiteSpace: "nowrap" }}>
                  {g}
                </Button>
              ))}
              {true && (
                <Button aria-pressed={group === FAV_GROUP} onClick={() => setGroup(FAV_GROUP)}
                  className={`ios-filter-pill shrink-0 ${group === FAV_GROUP ? "is-active" : ""}`} style={{ height: 36, whiteSpace: "nowrap" }}>
                  <IStar size={13} /> {tr("iptv.favorites")}
                </Button>
              )}
              {true && (
                <Button aria-pressed={group === RECENT_GROUP} onClick={() => setGroup(RECENT_GROUP)}
                  className={`ios-filter-pill shrink-0 ${group === RECENT_GROUP ? "is-active" : ""}`} style={{ height: 36, whiteSpace: "nowrap" }}>
                  <IHistory size={13} /> {tr("iptv.recent")}
                </Button>
              )}
              <Button aria-pressed={group === ""} onClick={() => setGroup("")}
                className={`ios-filter-pill shrink-0 ${group === "" ? "is-active" : ""}`} style={{ height: 36, whiteSpace: "nowrap" }}>
                {tr("iptv.allGroups")}
              </Button>
              </div>
              <Button aria-pressed={!!checking} onClick={() => void checkVisible()} className="ios-filter-pill shrink-0" style={{ height: 36, whiteSpace: "nowrap" }}>
                {checking ? tr("iptv.checking", checking) : tr("iptv.checkChannels")}
              </Button>
            </div>
        )}
        <div ref={bodyRef} className={`flex-1 min-h-0 scroll-y ${wide ? "pb-8" : "pb-24"}`}>
        {channels.length > 0 && (
          <>
            <div className="mt-4 grid gap-3.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }} data-iptv-grid="">
              {visible.slice(0, renderLimit).map((c) => {
                const key = channelKey(c);
                const fav = favorites.includes(key);
                return (
                  <div key={key} className={`flex items-center gap-1 rounded-(--r-md) pr-2 bg-s2 ${currentKey === key ? "ring-1 ring-[var(--p-pc)]" : ""}`}>
                    <Button onClick={() => playChannel(c)} data-iptv-channel=""
                      className="flex flex-1 min-w-0 items-center gap-2.5 px-3.5 py-3 text-left pressable">
                      {c.logo
                        ? <img src={c.logo} alt="" className="w-9 h-9 rounded-lg object-contain shrink-0" loading="lazy" />
                        : <span className="w-9 h-9 rounded-lg bg-s3 flex items-center justify-center shrink-0"><IPlayF size={15} /></span>}
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-1.5">
                          {key in checks && <span data-iptv-health={checks[key] === "unknown" ? "unknown" : checks[key] ? "ok" : "fail"} className="w-2 h-2 rounded-full shrink-0" style={{ background: checks[key] === "unknown" ? "rgb(160,160,160)" : checks[key] ? "rgb(127,212,156)" : "rgb(255,134,128)" }} />}
                          <span className="truncate text-[14px] font-medium text-on">{c.name}</span>
                        </span>
                        <span className="block text-[12.5px] text-mut mt-0.5" style={{ overflowWrap: "anywhere" }}>
                          {(c.tvgId && epgNowByChannel.get(normalizeChannelName(c.tvgId))) || epgNowByChannel.get(normalizeChannelName(c.name)) || c.group || tr("iptv.ungrouped")}{c.lines.length > 1 ? ` · ${tr("iptv.lines", c.lines.length)}` : ""}
                        </span>
                      </span>
                    </Button>
                    <Button aria-label={tr("iptv.favorite")} aria-pressed={fav} onClick={() => toggleFavorite(c)} className="shrink-0 p-2 text-mut">
                      {fav ? <IStarF size={17} className="hg-gold" /> : <IStar size={17} />}
                    </Button>
                  </div>
                );
              })}
            </div>
            {visible.length > renderLimit && <div ref={sentinelRef} className="h-10" />}
          </>
        )}
        {channels.length === 0 && !query.trim() && <Empty icon={<ITv size={26} />} title={playlists.length ? tr("iptv.allPlaylistsOff") : tr("iptv.empty")} />}
        {query.trim() && visible.length === 0 && <div className="py-10 text-center text-[13.5px] text-mut">{tr("iptv.noSearchResults")}</div>}
        </div>
      </div>
      {showEpg && current && (
        <div className="fixed inset-0 z-40 flex items-end" role="dialog" aria-label={tr("iptv.epgDay")}>
          <div className="absolute inset-0 bg-black/55" onClick={() => setShowEpg(false)} />
          <div className="relative flex max-h-[72%] w-full flex-col rounded-t-3xl bg-s1" data-iptv-epg-sheet="">
            <div className="flex items-center gap-2 px-5 py-4">
              <span className="flex-1 min-w-0 truncate text-[16px] font-semibold text-on">{current.name} · {tr("iptv.epgDay")}</span>
              <Button aria-label={tr("common.close")} onClick={() => setShowEpg(false)} className="ios-icon-button shrink-0"><IClose size={16} /></Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8">
              {epgDay.length === 0
                ? <div className="py-10 text-center text-[13.5px] text-mut">{tr("iptv.epgEmpty")}</div>
                : epgDay.map((prog, i) => {
                    const now = Date.now();
                    const isNow = prog.start <= now && (!prog.stop || prog.stop > now);
                    return (
                      <div key={`${prog.start}-${i}`} data-iptv-epg-now={isNow ? "" : undefined}
                        className={`flex items-baseline gap-3 rounded-2xl px-3 py-2.5 ${isNow ? "bg-s3" : ""}`}>
                        <span className={`shrink-0 text-[13px] tabular-nums ${isNow ? "font-semibold text-on" : "text-mut"}`}>{fmtTime(prog.start)}</span>
                        <span className={`flex-1 min-w-0 text-[14px] ${isNow ? "font-semibold text-on" : "text-mut"}`}>{prog.title}</span>
                        {isNow && <span className="shrink-0 text-[12px] font-medium" style={{ color: "rgb(127,212,156)" }}>{tr("iptv.epgNowTag")}</span>}
                      </div>
                    );
                  })}
            </div>
          </div>
        </div>
      )}
      {showImport && (
        <div className="fixed inset-0 z-40 flex items-end" role="dialog" aria-label={tr("iptv.managePlaylists", playlists.length)}>
          <div className="absolute inset-0 bg-black/55" onClick={() => { setShowImport(false); setSwipeOpenUrl(null); }} />
          <div className="relative flex max-h-[82%] w-full flex-col rounded-t-3xl bg-s1" data-iptv-manage-sheet="">
            <div className="flex items-center gap-2 px-5 py-4">
              <span className="flex-1 min-w-0 truncate text-[16px] font-semibold text-on">{tr("iptv.managePlaylists", playlists.length)}</span>
              <Button aria-label={tr("common.close")} onClick={() => { setShowImport(false); setSwipeOpenUrl(null); }} className="ios-icon-button shrink-0"><IClose size={16} /></Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8">
        <div className="flex items-center gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void importUrl(input); }}
            placeholder={tr("iptv.importPlaceholder")} data-iptv-import=""
            className="flex-1 min-w-0 h-11 rounded-full bg-s2 px-4 text-[14px] text-on outline-none" />
          <Button disabled={busy || !input.trim()} onClick={() => void importUrl(input)}
            className="ios-filter-pill is-toolbar-action shrink-0">
            {busy ? tr("iptv.importing") : tr("iptv.import")}
          </Button>
          <Button disabled={busy} onClick={() => fileInputRef.current?.click()} data-iptv-import-file=""
            className="ios-filter-pill shrink-0">
            {tr("iptv.importFile")}
          </Button>
          <input ref={fileInputRef} type="file" accept=".m3u,.m3u8,.txt" className="hidden" data-iptv-file-input=""
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
        </div>
        {playlists.map((p) => {
          const enabled = p.enabled !== false;
          const editing = editingPlaylist?.url === p.url;
          const prefs = groupPrefsBySource[p.url];
          const myGroups = sortedPlaylistGroups(p, prefs);
          const expanded = !!groupsExpanded[p.url];
          return (
          <div key={p.url}>
          <SwipeDeleteRow rowId={p.url} open={swipeOpenUrl === p.url} disabled={editing}
            onOpenChange={(o) => setSwipeOpenUrl(o ? p.url : null)}
            onDelete={() => setPendingRemove(p.url)}
            className={enabled ? "text-mut" : "text-mut opacity-50"}>
            {editing ? (
              <>
                <input autoFocus value={editingPlaylist.draft} data-iptv-rename-input=""
                  onChange={(e) => setEditingPlaylist({ url: p.url, draft: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  onBlur={() => {
                    const name = editingPlaylist.draft.trim();
                    setPlaylists((prev) => prev.map((x) => (x.url === p.url ? { ...x, name: name || undefined } : x)));
                    setEditingPlaylist(null);
                  }}
                  placeholder={tr("iptv.playlistNamePlaceholder")}
                  className="flex-1 min-w-0 h-9 rounded-full bg-s2 px-3 text-[13px] text-on outline-none" />
                <span className="shrink-0 text-on"><ICheck size={15} /></span>
              </>
            ) : (
              <Button aria-label={tr("iptv.renamePlaylist")} data-iptv-rename=""
                onClick={() => setEditingPlaylist({ url: p.url, draft: playlistDisplayName(p) })}
                className="flex-1 min-w-0 truncate text-left text-[13px] font-medium text-on pressable">
                {playlistDisplayName(p)}
              </Button>
            )}
            <span className="shrink-0">{tr("iptv.channels", p.channels.length)}</span>
            <button type="button" role="switch" aria-checked={enabled} data-iptv-playlist-switch=""
              aria-label={`${playlistDisplayName(p)} ${enabled ? tr("iptv.disablePlaylist") : tr("iptv.enablePlaylist")}`}
              onClick={() => setPlaylists((prev) => prev.map((x) => (x.url === p.url ? { ...x, enabled: !enabled } : x)))}
              className="relative h-8 w-[52px] shrink-0 rounded-full transition-colors"
              style={{ background: enabled ? "#34c759" : "var(--p-s3, #3a3f4a)" }}>
              <span className="absolute top-0.5 h-7 w-7 rounded-full bg-white shadow transition-all" style={{ left: enabled ? 22 : 2 }} />
            </button>
            {/^https?:\/\//i.test(p.url) && (
              <Button aria-label={tr("iptv.refreshPlaylist")} onClick={() => void importUrl(p.url)} className="ios-icon-button shrink-0" style={{ width: 44, height: 44 }}><IRefresh size={15} /></Button>
            )}
          </SwipeDeleteRow>
          {myGroups.length > 0 && (
            <div className="ml-3 border-l border-white/10 pl-3" data-iptv-source-groups={p.url}>
              <div className="flex items-center gap-2">
                <Button aria-expanded={expanded} data-iptv-groups-toggle={p.url}
                  onClick={() => toggleGroupsExpanded(p.url)}
                  className="flex flex-1 min-w-0 items-center gap-1.5 py-2 text-left text-[13px] font-semibold text-on pressable">
                  {tr("iptv.manageGroups")}
                  <span className="font-normal text-mut">{tr("iptv.groupsCount", myGroups.length)}</span>
                  {expanded ? <IChevronUp size={15} /> : <IChevronDown size={15} />}
                </Button>
                {expanded && <>
                <Button disabled={myGroups.every((g) => prefs?.hidden.includes(g))} onClick={() => setAllGroupsHidden(p, true)} className="ios-filter-pill shrink-0" style={{ height: 36, whiteSpace: "nowrap" }}>{tr("iptv.hideAllGroups")}</Button>
                <Button disabled={!prefs?.hidden.length} onClick={() => setAllGroupsHidden(p, false)} className="ios-filter-pill shrink-0" style={{ height: 36, whiteSpace: "nowrap" }}>{tr("iptv.showAllGroups")}</Button>
                </>}
              </div>
              {expanded && myGroups.map((g) => {
                const shown = !prefs?.hidden.includes(g);
                return (
                <div key={g} data-iptv-group-row={g} data-iptv-group-source={p.url}
                  onPointerDown={groupRowPointerDown(p, g)} onContextMenu={(e) => e.preventDefault()}
                  className={`mt-2 flex items-center gap-2 rounded-2xl px-3 py-2.5 text-[14px] ${dragGroup === `${p.url}\n${g}` ? "bg-s2" : ""}`}
                  style={{ touchAction: dragGroup ? "none" : "pan-y", userSelect: "none", WebkitUserSelect: "none" }}>
                  <span className={`flex-1 min-w-0 truncate ${shown ? "text-on" : "text-mut"}`}>{g}</span>
                  <button type="button" role="switch" aria-checked={shown} aria-label={`${g} ${shown ? tr("iptv.hideGroup") : tr("iptv.showGroup")}`}
                    onPointerDown={(e) => e.stopPropagation()} onClick={() => toggleGroupHidden(p, g)}
                    className="relative h-8 w-[52px] shrink-0 rounded-full transition-colors"
                    style={{ background: shown ? "#34c759" : "var(--p-s3, #3a3f4a)" }}>
                    <span className="absolute top-0.5 h-7 w-7 rounded-full bg-white shadow transition-all" style={{ left: shown ? 22 : 2 }} />
                  </button>
                </div>
                );
              })}
            </div>
          )}
          </div>
          );
        })}
            </div>
          </div>
        </div>
      )}
      {showImport && (
        <div className="fixed inset-0 z-40 flex items-end" role="dialog" aria-label={tr("iptv.managePlaylists", playlists.length)}>
          <div className="absolute inset-0 bg-black/55" onClick={() => { setShowImport(false); setSwipeOpenUrl(null); }} />
          <div className="relative flex max-h-[82%] w-full flex-col rounded-t-3xl bg-s1" data-iptv-manage-sheet="">
            <div className="flex items-center gap-2 px-5 py-4">
              <span className="flex-1 min-w-0 truncate text-[16px] font-semibold text-on">{tr("iptv.managePlaylists", playlists.length)}</span>
              <Button aria-label={tr("common.close")} onClick={() => { setShowImport(false); setSwipeOpenUrl(null); }} className="ios-icon-button shrink-0"><IClose size={16} /></Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8">
        <div className="flex items-center gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void importUrl(input); }}
            placeholder={tr("iptv.importPlaceholder")} data-iptv-import=""
            className="flex-1 min-w-0 h-11 rounded-full bg-s2 px-4 text-[14px] text-on outline-none" />
          <Button disabled={busy || !input.trim()} onClick={() => void importUrl(input)}
            className="ios-filter-pill is-toolbar-action shrink-0">
            {busy ? tr("iptv.importing") : tr("iptv.import")}
          </Button>
          <Button disabled={busy} onClick={() => fileInputRef.current?.click()} data-iptv-import-file=""
            className="ios-filter-pill shrink-0">
            {tr("iptv.importFile")}
          </Button>
          <input ref={fileInputRef} type="file" accept=".m3u,.m3u8,.txt" className="hidden" data-iptv-file-input=""
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
        </div>
        {playlists.map((p) => {
          const enabled = p.enabled !== false;
          const editing = editingPlaylist?.url === p.url;
          const prefs = groupPrefsBySource[p.url];
          const myGroups = sortedPlaylistGroups(p, prefs);
          const expanded = !!groupsExpanded[p.url];
          return (
          <div key={p.url}>
          <SwipeDeleteRow rowId={p.url} open={swipeOpenUrl === p.url} disabled={editing}
            onOpenChange={(o) => setSwipeOpenUrl(o ? p.url : null)}
            onDelete={() => setPendingRemove(p.url)}
            className={enabled ? "text-mut" : "text-mut opacity-50"}>
            {editing ? (
              <>
                <input autoFocus value={editingPlaylist.draft} data-iptv-rename-input=""
                  onChange={(e) => setEditingPlaylist({ url: p.url, draft: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  onBlur={() => {
                    const name = editingPlaylist.draft.trim();
                    setPlaylists((prev) => prev.map((x) => (x.url === p.url ? { ...x, name: name || undefined } : x)));
                    setEditingPlaylist(null);
                  }}
                  placeholder={tr("iptv.playlistNamePlaceholder")}
                  className="flex-1 min-w-0 h-9 rounded-full bg-s2 px-3 text-[13px] text-on outline-none" />
                <span className="shrink-0 text-on"><ICheck size={15} /></span>
              </>
            ) : (
              <Button aria-label={tr("iptv.renamePlaylist")} data-iptv-rename=""
                onClick={() => setEditingPlaylist({ url: p.url, draft: playlistDisplayName(p) })}
                className="flex-1 min-w-0 truncate text-left text-[13px] font-medium text-on pressable">
                {playlistDisplayName(p)}
              </Button>
            )}
            <span className="shrink-0">{tr("iptv.channels", p.channels.length)}</span>
            <button type="button" role="switch" aria-checked={enabled} data-iptv-playlist-switch=""
              aria-label={`${playlistDisplayName(p)} ${enabled ? tr("iptv.disablePlaylist") : tr("iptv.enablePlaylist")}`}
              onClick={() => setPlaylists((prev) => prev.map((x) => (x.url === p.url ? { ...x, enabled: !enabled } : x)))}
              className="relative h-8 w-[52px] shrink-0 rounded-full transition-colors"
              style={{ background: enabled ? "#34c759" : "var(--p-s3, #3a3f4a)" }}>
              <span className="absolute top-0.5 h-7 w-7 rounded-full bg-white shadow transition-all" style={{ left: enabled ? 22 : 2 }} />
            </button>
            {/^https?:\/\//i.test(p.url) && (
              <Button aria-label={tr("iptv.refreshPlaylist")} onClick={() => void importUrl(p.url)} className="ios-icon-button shrink-0" style={{ width: 44, height: 44 }}><IRefresh size={15} /></Button>
            )}
          </SwipeDeleteRow>
          {myGroups.length > 0 && (
            <div className="ml-3 border-l border-white/10 pl-3" data-iptv-source-groups={p.url}>
              <div className="flex items-center gap-2">
                <Button aria-expanded={expanded} data-iptv-groups-toggle={p.url}
                  onClick={() => toggleGroupsExpanded(p.url)}
                  className="flex flex-1 min-w-0 items-center gap-1.5 py-2 text-left text-[13px] font-semibold text-on pressable">
                  {tr("iptv.manageGroups")}
                  <span className="font-normal text-mut">{tr("iptv.groupsCount", myGroups.length)}</span>
                  {expanded ? <IChevronUp size={15} /> : <IChevronDown size={15} />}
                </Button>
                {expanded && <>
                <Button disabled={myGroups.every((g) => prefs?.hidden.includes(g))} onClick={() => setAllGroupsHidden(p, true)} className="ios-filter-pill shrink-0" style={{ height: 36, whiteSpace: "nowrap" }}>{tr("iptv.hideAllGroups")}</Button>
                <Button disabled={!prefs?.hidden.length} onClick={() => setAllGroupsHidden(p, false)} className="ios-filter-pill shrink-0" style={{ height: 36, whiteSpace: "nowrap" }}>{tr("iptv.showAllGroups")}</Button>
                </>}
              </div>
              {expanded && myGroups.map((g) => {
                const shown = !prefs?.hidden.includes(g);
                return (
                <div key={g} data-iptv-group-row={g} data-iptv-group-source={p.url}
                  onPointerDown={groupRowPointerDown(p, g)} onContextMenu={(e) => e.preventDefault()}
                  className={`mt-2 flex items-center gap-2 rounded-2xl px-3 py-2.5 text-[14px] ${dragGroup === `${p.url}\n${g}` ? "bg-s2" : ""}`}
                  style={{ touchAction: dragGroup ? "none" : "pan-y", userSelect: "none", WebkitUserSelect: "none" }}>
                  <span className={`flex-1 min-w-0 truncate ${shown ? "text-on" : "text-mut"}`}>{g}</span>
                  <button type="button" role="switch" aria-checked={shown} aria-label={`${g} ${shown ? tr("iptv.hideGroup") : tr("iptv.showGroup")}`}
                    onPointerDown={(e) => e.stopPropagation()} onClick={() => toggleGroupHidden(p, g)}
                    className="relative h-8 w-[52px] shrink-0 rounded-full transition-colors"
                    style={{ background: shown ? "#34c759" : "var(--p-s3, #3a3f4a)" }}>
                    <span className="absolute top-0.5 h-7 w-7 rounded-full bg-white shadow transition-all" style={{ left: shown ? 22 : 2 }} />
                  </button>
                </div>
                );
              })}
            </div>
          )}
          </div>
          );
        })}
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={pendingRemove !== null}
        onClose={() => setPendingRemove(null)}
        title={tr("iptv.removeConfirmTitle")}
        body={tr("iptv.removeConfirmBody")}
        confirmLabel={tr("common.delete")}
        onConfirm={() => {
          setPlaylists((prev) => prev.filter((x) => x.url !== pendingRemove));
          setPendingRemove(null);
          setSwipeOpenUrl(null);
        }}
      />
    </div>
  );
}
