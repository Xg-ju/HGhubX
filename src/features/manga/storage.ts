/* 漫画本地数据：偏好、收藏、阅读进度。源包本体由 Rust 侧存储，
   这里只存前端状态，键名遵循 hghubx_* 约定。 */

export const MANGA_ENTERED_KEY = "hghubx_manga_entered_v1";
const PREFS_KEY = "hghubx_manga_prefs_v1";
const FAVORITES_KEY = "hghubx_manga_favorites_v1";
const PROGRESS_KEY = "hghubx_manga_progress_v1";

export type MangaReaderMode = "scroll" | "page";

export type MangaPrefs = {
  /** 成人源显隐。用户自己的订阅默认显示，可在漫画源管理里隐藏。 */
  showAdult: boolean;
  readerMode: MangaReaderMode;
  activePluginId: string;
  /** 最近使用的漫画源（切换 sheet「最近使用」，与视频源对照）。 */
  recentPluginIds: string[];
};

export type MangaFavorite = {
  pluginId: string;
  mangaId: string;
  title: string;
  cover: string;
  addedAt: number;
};

export type MangaProgress = {
  pluginId: string;
  mangaId: string;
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

export function hasEnteredManga(): boolean {
  try {
    return localStorage.getItem(MANGA_ENTERED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markEnteredManga() {
  try {
    localStorage.setItem(MANGA_ENTERED_KEY, "1");
  } catch { /* ignore */ }
}

export function readMangaPrefs(): MangaPrefs {
  const raw = readJson<Partial<MangaPrefs>>(PREFS_KEY, {});
  return {
    showAdult: raw.showAdult !== false,
    readerMode: raw.readerMode === "page" ? "page" : "scroll",
    activePluginId: typeof raw.activePluginId === "string" ? raw.activePluginId : "",
    recentPluginIds: Array.isArray(raw.recentPluginIds)
      ? raw.recentPluginIds.filter((id): id is string => typeof id === "string").slice(0, 8)
      : [],
  };
}

export function writeMangaPrefs(prefs: MangaPrefs) {
  writeJson(PREFS_KEY, prefs);
}

export function readMangaFavorites(): MangaFavorite[] {
  const raw = readJson<MangaFavorite[]>(FAVORITES_KEY, []);
  return Array.isArray(raw) ? raw.filter((f) => f && f.pluginId && f.mangaId) : [];
}

export function writeMangaFavorites(list: MangaFavorite[]) {
  writeJson(FAVORITES_KEY, list.slice(0, 500));
}

export function isMangaFavorite(list: MangaFavorite[], pluginId: string, mangaId: string): boolean {
  return list.some((f) => f.pluginId === pluginId && f.mangaId === mangaId);
}

type ProgressMap = Record<string, MangaProgress>;

export function readMangaProgressMap(): ProgressMap {
  const raw = readJson<ProgressMap>(PROGRESS_KEY, {});
  return raw && typeof raw === "object" ? raw : {};
}

export function mangaProgressKey(pluginId: string, mangaId: string): string {
  return `${pluginId}|${mangaId}`;
}

export function saveMangaProgress(progress: MangaProgress) {
  const map = readMangaProgressMap();
  map[mangaProgressKey(progress.pluginId, progress.mangaId)] = progress;
  const entries = Object.entries(map)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, 300);
  writeJson(PROGRESS_KEY, Object.fromEntries(entries));
}

export function readMangaHistory(): MangaProgress[] {
  return Object.values(readMangaProgressMap())
    .filter((p) => p && p.pluginId && p.mangaId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
