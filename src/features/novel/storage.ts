/* 小说本地数据：偏好、收藏、阅读进度。源包本体由 Rust 侧存储，
   这里只存前端状态，键名遵循 hghubx_* 约定。 */

export const NOVEL_ENTERED_KEY = "hghubx_novel_entered_v1";
const PREFS_KEY = "hghubx_novel_prefs_v1";
const FAVORITES_KEY = "hghubx_novel_favorites_v1";
const PROGRESS_KEY = "hghubx_novel_progress_v1";

export type NovelReaderMode = "scroll" | "flip";
export type NovelReaderTheme = "official" | "green" | "paper" | "night" | "rose";

export type NovelPrefs = {
  readerMode: NovelReaderMode;
  activePluginId: string;
  /** 搜索范围（照视频侧当前源/全部源，小说侧独立记）。 */
  searchScope: "current" | "all";
  /** 最近使用的小说源（切换 sheet「最近使用」，与视频源对照）。 */
  recentPluginIds: string[];
  /** 用户在小说侧自己建的分组（对照视频源管理分组）；不预置任何分组/标签。 */
  groups: { id: string; name: string; sourceIds: string[] }[];
  /** 上次以 URL 导入的订阅地址（只用于检查更新，不回填导入框）。 */
  lastImportUrl: string;
  /** 订阅同步：上次订阅导入的源 id，更新时删掉订阅已移除的源。 */
  subscriptionSourceIds: string[];
  /** 阅读设置（持久化）：图片宽度、亮度、页间距、自动滚动、点击翻页方向。 */
  readerWidth: "fit" | "original";
  readerBrightness: number;
  readerGap: number;
  readerAutoScroll: boolean;
  readerAutoSpeed: number;
  readerTapDirection: "ltr" | "rtl";
  readerFontSize: number;
  readerLineHeight: number;
  /** 阅读器背景主题（官方原样为默认，字色随主题适配）。 */
  readerTheme: NovelReaderTheme;
};

export type NovelFavorite = {
  pluginId: string;
  novelId: string;
  title: string;
  cover: string;
  addedAt: number;
};

export type NovelProgress = {
  pluginId: string;
  novelId: string;
  title: string;
  cover: string;
  chapterId: string;
  chapterTitle: string;
  /** 竖滑模式的滚动比例 0..1；翻页模式的页码下标。 */
  scrollRatio: number;
  pageIndex: number;
  updatedAt: number;
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* 存储满时静默失败，不打断阅读 */ }
}

export function hasEnteredNovel(): boolean {
  try {
    return localStorage.getItem(NOVEL_ENTERED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markEnteredNovel() {
  try {
    localStorage.setItem(NOVEL_ENTERED_KEY, "1");
  } catch { /* ignore */ }
}

export function readNovelPrefs(): NovelPrefs {
  const raw = readJson<Partial<NovelPrefs>>(PREFS_KEY, {});
  return {
    readerMode: raw.readerMode === "flip" || (raw.readerMode as string) === "page" ? "flip" : "scroll",
    activePluginId: typeof raw.activePluginId === "string" ? raw.activePluginId : "",
    searchScope: raw.searchScope === "all" ? "all" : "current",
    recentPluginIds: Array.isArray(raw.recentPluginIds)
      ? raw.recentPluginIds.filter((id): id is string => typeof id === "string").slice(0, 8)
      : [],
    groups: Array.isArray(raw.groups)
      ? raw.groups
        .filter((g) => g && typeof g.id === "string" && typeof g.name === "string")
        .map((g) => ({
          id: g.id,
          name: g.name,
          sourceIds: Array.isArray(g.sourceIds)
            ? g.sourceIds.filter((id): id is string => typeof id === "string")
            : [],
        }))
      : [],
    lastImportUrl: typeof raw.lastImportUrl === "string" ? raw.lastImportUrl : "",
    subscriptionSourceIds: Array.isArray(raw.subscriptionSourceIds)
      ? raw.subscriptionSourceIds.filter((id): id is string => typeof id === "string")
      : [],
    readerWidth: raw.readerWidth === "original" ? "original" : "fit",
    readerBrightness: typeof raw.readerBrightness === "number" ? Math.min(1, Math.max(0.4, raw.readerBrightness)) : 1,
    readerGap: typeof raw.readerGap === "number" ? Math.min(32, Math.max(0, raw.readerGap)) : 0,
    readerAutoScroll: raw.readerAutoScroll === true,
    readerAutoSpeed: typeof raw.readerAutoSpeed === "number" ? Math.min(5, Math.max(1, raw.readerAutoSpeed)) : 2,
    readerTapDirection: raw.readerTapDirection === "rtl" ? "rtl" : "ltr",
    readerFontSize: typeof raw.readerFontSize === "number" ? Math.min(28, Math.max(13, raw.readerFontSize)) : 17,
    readerLineHeight: typeof raw.readerLineHeight === "number" ? Math.min(2.6, Math.max(1.4, raw.readerLineHeight)) : 1.9,
    readerTheme: raw.readerTheme === "green" || raw.readerTheme === "paper" || raw.readerTheme === "night" || raw.readerTheme === "rose"
      ? raw.readerTheme : "official",
  };
}

/** 当前源已删/失效时自动切剩余源，并清掉失效的最近/分组/订阅记录。 */
export function reconcileNovelPrefs(prefs: NovelPrefs, sourceIds: string[]): NovelPrefs | null {
  const valid = new Set(sourceIds);
  const activePluginId = valid.has(prefs.activePluginId) ? prefs.activePluginId : (sourceIds[0] ?? "");
  const recentPluginIds = prefs.recentPluginIds.filter((id) => valid.has(id));
  const subscriptionSourceIds = prefs.subscriptionSourceIds.filter((id) => valid.has(id));
  const groups = prefs.groups.map((g) => ({ ...g, sourceIds: g.sourceIds.filter((id) => valid.has(id)) }));
  const changed = activePluginId !== prefs.activePluginId
    || recentPluginIds.length !== prefs.recentPluginIds.length
    || subscriptionSourceIds.length !== prefs.subscriptionSourceIds.length
    || groups.some((g, i) => g.sourceIds.length !== prefs.groups[i].sourceIds.length);
  return changed ? { ...prefs, activePluginId, recentPluginIds, subscriptionSourceIds, groups } : null;
}

export function writeNovelPrefs(prefs: NovelPrefs) {
  writeJson(PREFS_KEY, prefs);
}

export function readNovelFavorites(): NovelFavorite[] {
  const raw = readJson<NovelFavorite[]>(FAVORITES_KEY, []);
  return Array.isArray(raw) ? raw.filter((f) => f && f.pluginId && f.novelId) : [];
}

export function writeNovelFavorites(list: NovelFavorite[]) {
  writeJson(FAVORITES_KEY, list.slice(0, 500));
}

export function isNovelFavorite(list: NovelFavorite[], pluginId: string, novelId: string): boolean {
  return list.some((f) => f.pluginId === pluginId && f.novelId === novelId);
}

type ProgressMap = Record<string, NovelProgress>;

export function readNovelProgressMap(): ProgressMap {
  const raw = readJson<ProgressMap>(PROGRESS_KEY, {});
  return raw && typeof raw === "object" ? raw : {};
}

export function novelProgressKey(pluginId: string, novelId: string): string {
  return `${pluginId}|${novelId}`;
}

export function saveNovelProgress(progress: NovelProgress) {
  const map = readNovelProgressMap();
  map[novelProgressKey(progress.pluginId, progress.novelId)] = progress;
  const entries = Object.entries(map)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, 300);
  writeJson(PROGRESS_KEY, Object.fromEntries(entries));
  try { window.dispatchEvent(new CustomEvent("hg:novel-progress-changed")); } catch { /* 非浏览器环境 */ }
}

export function readNovelHistory(): NovelProgress[] {
  return Object.values(readNovelProgressMap())
    .filter((p) => p && p.pluginId && p.novelId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/* 历史/收藏并入「我的」后，数据键不变（旧书架数据原地成为
   我的收藏/历史里的小说分类，无需迁移、不会丢）。 */
export function clearNovelHistory() {
  writeJson(PROGRESS_KEY, {});
}

export function removeNovelHistoryEntry(pluginId: string, novelId: string) {
  const map = readNovelProgressMap();
  delete map[novelProgressKey(pluginId, novelId)];
  writeJson(PROGRESS_KEY, map);
}

export function removeNovelFavorite(pluginId: string, novelId: string) {
  writeNovelFavorites(
    readNovelFavorites().filter((f) => !(f.pluginId === pluginId && f.novelId === novelId)),
  );
}

/* 追更提醒：记录收藏小说上次见到的最新章节 id，有新章标更新。 */
const UPDATES_KEY = "hghubx_novel_updates_v1";
export type NovelUpdateRecord = { latestChapterId: string; hasUpdate: boolean };
export function readNovelUpdates(): Record<string, NovelUpdateRecord> {
  const raw = readJson<Record<string, NovelUpdateRecord>>(UPDATES_KEY, {});
  return raw && typeof raw === "object" ? raw : {};
}
export function writeNovelUpdates(map: Record<string, NovelUpdateRecord>) {
  writeJson(UPDATES_KEY, map);
}
