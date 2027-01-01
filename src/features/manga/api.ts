/* 漫画源 API：与视频源同一包格式（kind="manga"），Rust 侧同一 QuickJS
   沙箱执行，前端只做归一化。源返回形状字段全可选处理。 */
import { Channel, invoke } from "@tauri-apps/api/core";
import { tr, trDynamic } from "../../shared/i18n";
import {
  dedupLibraryCall, fetchLibraryCached, invalidateLibraryCache, libraryCacheGeneration,
  libraryCacheKey, peekLibraryCache, registerLibrarySourceVersions,
} from "../../shared/lib/librarySourceCache";

export type MangaSourceInfo = {
  id: string;
  name: string;
  version: string;
  adult: boolean;
  description: string;
  tags: string[];
  origins: string[];
  updateUrls: string[];
};

export type MangaImportResult = {
  imported: MangaSourceInfo[];
  skipped: number;
};

export type MangaItem = {
  id: string;
  title: string;
  cover: string;
  remarks: string;
  author: string;
  desc: string;
  status: string;
  score: number;
  hot: string;
  category: string;
  tags: string[];
};

export type MangaCategory = {
  id: string;
  name: string;
  group: string;
};

export type MangaChapter = {
  id: string;
  title: string;
};

export type MangaDetail = {
  title: string;
  cover: string;
  author: string;
  desc: string;
  tags: string[];
  status: string;
  latestChapter: string;
  chapters: MangaChapter[];
};

export type MangaSection = {
  id: string;
  title: string;
  items: MangaItem[];
};

export type MangaListResult = {
  items: MangaItem[];
  categories: MangaCategory[];
  sections: MangaSection[];
  hasMore: boolean;
};

export type MangaPagesResult = {
  images: string[];
  referer: string;
};

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === "object" ? (value as Raw) : {};
}

function asString(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalizeItem(raw: unknown): MangaItem | null {
  const item = asRecord(raw);
  const id = asString(item.id);
  const title = asString(item.title) || asString(item.name);
  if (!id || !title) return null;
  return {
    id,
    title,
    cover: asString(item.cover) || asString(item.coverUrl) || asString(item.image),
    remarks: asString(item.remarks) || asString(item.latestChapter),
    author: asString(item.author),
    desc: asString(item.desc) || asString(item.description) || asString(item.intro),
    status: asString(item.status),
    score: typeof item.score === "number" && Number.isFinite(item.score) ? item.score : 0,
    hot: asString(item.hot) || asString(item.views) || asString(item.hits),
    category: asString(item.category) || asString(item.type) || asString(item.genre),
    tags: asArray(item.tags).map(asString).filter(Boolean),
  };
}

function normalizeList(raw: unknown): MangaListResult {
  const root = asRecord(raw);
  const items = asArray(root.items)
    .map(normalizeItem)
    .filter((item): item is MangaItem => item !== null);
  const categories = asArray(root.categories)
    .map((entry) => {
      const cat = asRecord(entry);
      return {
        id: asString(cat.id),
        name: asString(cat.name) || asString(cat.title),
        group: asString(cat.group),
      };
    })
    .filter((cat) => cat.id && cat.name);
  const sections = asArray(root.sections)
    .map((entry) => {
      const section = asRecord(entry);
      return {
        id: asString(section.id),
        title: asString(section.title) || asString(section.name),
        items: asArray(section.items)
          .map(normalizeItem)
          .filter((item): item is MangaItem => item !== null),
      };
    })
    .filter((section) => section.title && section.items.length > 0);
  return { items, categories, sections, hasMore: root.hasMore === true };
}

function normalizeDetail(raw: unknown, fallbackTitle: string, fallbackCover: string): MangaDetail {
  const root = asRecord(raw);
  const chapters = asArray(root.chapters)
    .map((entry) => {
      const chapter = asRecord(entry);
      return {
        id: asString(chapter.id),
        title: asString(chapter.name) || asString(chapter.title),
      };
    })
    .filter((chapter) => chapter.id && chapter.title);
  return {
    title: asString(root.title) || fallbackTitle,
    cover: asString(root.cover) || fallbackCover,
    author: asString(root.author),
    desc: asString(root.desc) || asString(root.description) || asString(root.intro),
    tags: asArray(root.tags).map(asString).filter(Boolean),
    status: asString(root.status),
    latestChapter: asString(root.latestChapter),
    chapters,
  };
}

function normalizePages(raw: unknown): MangaPagesResult {
  const root = asRecord(raw);
  const images = asArray(root.images)
    .map((entry) => (typeof entry === "string" ? entry : asString(asRecord(entry).url)))
    .filter(Boolean);
  const headers = asRecord(root.headers);
  const referer =
    asString(headers.Referer) || asString(headers.referer) || asString(root.referer);
  return { images, referer };
}

/** 源错误转人话：保留源给出的原因，去掉内部错误码前缀。 */
export function mangaErrorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const decoded = trDynamic(raw);
  const cleaned = decoded.replace(/^E_[A-Z_]+[:：\s]*/u, "").trim();
  return cleaned || tr("manga.loadFailed");
}

async function callPlugin(pluginId: string, method: string, args: Raw): Promise<unknown> {
  const text = await Promise.race([
    invoke<string>("manga_plugin_call", {
      pluginId,
      method,
      argsJson: JSON.stringify(args),
    }),
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(tr("manga.loadTimeout"))), 30000);
    }),
  ]);
  return JSON.parse(text) as unknown;
}

/* 源列表短缓存：进页/切 tab/广播都会重拉，Rust 侧每次读全部源包文件；
   导入/移除/源变更广播立即失效（见 librarySourceCache）。 */
let listCache: { at: number; gen: number; data: MangaSourceInfo[] } | null = null;

export async function listMangaSources(): Promise<MangaSourceInfo[]> {
  if (listCache && listCache.gen === libraryCacheGeneration("manga")
    && Date.now() - listCache.at < 10_000) return listCache.data;
  const list = await dedupLibraryCall("manga|list", async () => {
    const raw = await invoke<MangaSourceInfo[]>("manga_list_sources");
    return Array.isArray(raw) ? raw : [];
  });
  registerLibrarySourceVersions("manga", list);
  listCache = { at: Date.now(), gen: libraryCacheGeneration("manga"), data: list };
  return list;
}

export async function importMangaSources(
  input: string,
  onProgress?: (progress: { done: number; total: number }) => void,
): Promise<MangaImportResult> {
  const channel = new Channel<{ done: number; total: number }>();
  if (onProgress) channel.onmessage = onProgress;
  const result = await invoke<MangaImportResult>("manga_import_sources", { input, onProgress: channel });
  listCache = null;
  invalidateLibraryCache("manga");
  return result;
}

export async function removeMangaSource(pluginId: string): Promise<void> {
  await invoke("manga_remove_source", { pluginId });
  listCache = null;
  invalidateLibraryCache("manga");
}

/* home/分类第一页/详情走 SWR 缓存（切源先出缓存再后台刷新，60 秒新鲜
   直接复用）；peek 供页面同步先渲染缓存。源变更广播后缓存全失效。 */
const homeUsable = (r: MangaListResult) => r.items.length + r.sections.reduce((n, sec) => n + sec.items.length, 0) > 0;
export function peekMangaHome(pluginId: string): MangaListResult | null {
  const data = peekLibraryCache<MangaListResult>(libraryCacheKey("manga", pluginId, "home"))?.data ?? null;
  return data && homeUsable(data) ? data : null;
}

export function peekMangaCategory(pluginId: string, categoryId: string): MangaListResult | null {
  return peekLibraryCache<MangaListResult>(
    libraryCacheKey("manga", pluginId, "category", categoryId),
  )?.data ?? null;
}

export function peekMangaDetail(pluginId: string, mangaId: string): MangaDetail | null {
  return peekLibraryCache<MangaDetail>(
    libraryCacheKey("manga", pluginId, "detail", mangaId),
  )?.data ?? null;
}

export async function mangaHome(
  pluginId: string,
  opts: { force?: boolean } = {},
): Promise<MangaListResult> {
  return fetchLibraryCached(
    "manga",
    libraryCacheKey("manga", pluginId, "home"),
    async () => {
      const result = normalizeList(await callPlugin(pluginId, "home", {}));
      /* 空 home 视为源站瞬时失败：不缓存、不落盘，页面保留旧内容/报错重试，
         免得开管理页自动检测把空结果毒化进缓存整页变空。 */
      if (!homeUsable(result)) throw new Error(tr("manga.emptyResult"));
      return result;
    },
    { force: opts.force, persist: true, isUsable: homeUsable },
  );
}

export async function mangaCategory(
  pluginId: string,
  categoryId: string,
  page: number,
): Promise<MangaListResult> {
  if (page > 1) {
    return dedupLibraryCall(
      libraryCacheKey("manga", pluginId, "category-page", `${categoryId}|${page}`),
      async () => normalizeList(await callPlugin(pluginId, "category", { id: categoryId, page })),
    );
  }
  return fetchLibraryCached(
    "manga",
    libraryCacheKey("manga", pluginId, "category", categoryId),
    async () => normalizeList(await callPlugin(pluginId, "category", { id: categoryId, page })),
  );
}

export async function mangaSearch(
  pluginId: string,
  keyword: string,
  page: number,
): Promise<MangaListResult> {
  return dedupLibraryCall(
    libraryCacheKey("manga", pluginId, "search", `${keyword}|${page}`),
    async () => normalizeList(await callPlugin(pluginId, "search", { keyword, page })),
  );
}

export async function mangaDetail(
  pluginId: string,
  mangaId: string,
  fallbackTitle: string,
  fallbackCover: string,
): Promise<MangaDetail> {
  return fetchLibraryCached(
    "manga",
    libraryCacheKey("manga", pluginId, "detail", mangaId),
    async () => normalizeDetail(
      await callPlugin(pluginId, "detail", { id: mangaId }),
      fallbackTitle,
      fallbackCover,
    ),
  );
}

export async function mangaPages(
  pluginId: string,
  mangaId: string,
  chapterId: string,
): Promise<MangaPagesResult> {
  /* 三字段全填，源按需取用。章节内容缓存：返回上一章/预读下一章秒出。 */
  return fetchLibraryCached(
    "manga",
    libraryCacheKey("manga", pluginId, "pages", `${mangaId}|${chapterId}`),
    async () => normalizePages(
      await callPlugin(pluginId, "pages", { id: mangaId, mangaId, chapterId }),
    ),
  );
}
