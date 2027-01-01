/* 小说源 API：与视频源同一包格式（kind="novel"），Rust 侧同一 QuickJS
   沙箱执行，前端只做归一化。源返回形状字段全可选处理。 */
import { Channel, invoke } from "@tauri-apps/api/core";
import { tr, trDynamic } from "../../shared/i18n";
import {
  dedupLibraryCall, fetchLibraryCached, invalidateLibraryCache, libraryCacheGeneration,
  libraryCacheKey, peekLibraryCache, registerLibrarySourceVersions,
} from "../../shared/lib/librarySourceCache";

export type NovelSourceInfo = {
  id: string;
  name: string;
  version: string;
  adult: boolean;
  description: string;
  tags: string[];
  origins: string[];
  updateUrls: string[];
};

export type NovelImportResult = {
  imported: NovelSourceInfo[];
  skipped: number;
};

export type NovelItem = {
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

export type NovelCategory = {
  id: string;
  name: string;
  group: string;
};

export type NovelChapter = {
  id: string;
  title: string;
};

export type NovelDetail = {
  title: string;
  cover: string;
  author: string;
  desc: string;
  tags: string[];
  status: string;
  latestChapter: string;
  chapters: NovelChapter[];
};

export type NovelSection = {
  id: string;
  title: string;
  items: NovelItem[];
};

export type NovelListResult = {
  items: NovelItem[];
  categories: NovelCategory[];
  sections: NovelSection[];
  hasMore: boolean;
};

export type NovelPagesResult = {
  paragraphs: string[];
  text: string;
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

/* 源站标题常把「作者 / 著 3895740人在看」整串塞进书名（海棠首页卡片实测），
   封面和 hero 直接印会脏。归一化层统一剥尾巴、把作者拆出来，
   已装的旧源也生效；正常书名里的括号（如（NPH））不动。 */
export function cleanNovelTitle(rawTitle: string, rawAuthor: string): { title: string; author: string } {
  let title = rawTitle.replace(/\s+/g, " ").trim();
  let author = rawAuthor.replace(/\s+/g, " ").trim();
  // 「书名 作者 / 著 123人在看」/「书名 作者/著」/「书名 作者 著」
  const byline = /^(.+?)\s+([^\s/]{1,24})\s*(?:\/\s*著|著)\s*(?:\d[\d,]*\s*人(?:在看|收藏|点击|阅读)?)?$/.exec(title);
  if (byline) {
    title = byline[1].trim();
    if (!author) author = byline[2].trim();
  }
  title = title
    .replace(/\s*[（(【\[][^）)】\]]*(?:作者|\d[\d,]*\s*(?:人|字|收藏|点击|阅读))[^）)】\]]*[）)】\]]\s*$/g, "")
    .replace(/\s*(?:作者|著者)\s*[:：].*$/g, "")
    .replace(/\s+\d[\d,]*\s*(?:人(?:在看|收藏|点击|阅读)?|收藏|点击|阅读|字)\s*$/g, "")
    .trim();
  author = author.replace(/^(?:作者|著者)\s*[:：]\s*/, "").replace(/\s*\/\s*著$/, "").trim();
  return { title: title || rawTitle.trim(), author };
}

function normalizeItem(raw: unknown): NovelItem | null {
  const item = asRecord(raw);
  const id = asString(item.id);
  const rawTitle = asString(item.title) || asString(item.name);
  if (!id || !rawTitle) return null;
  const { title, author } = cleanNovelTitle(rawTitle, asString(item.author));
  return {
    id,
    title,
    cover: asString(item.cover) || asString(item.coverUrl) || asString(item.image),
    remarks: asString(item.remarks) || asString(item.latestChapter),
    author,
    desc: asString(item.desc) || asString(item.description) || asString(item.intro),
    status: asString(item.status),
    score: typeof item.score === "number" && Number.isFinite(item.score) ? item.score : 0,
    hot: asString(item.hot) || asString(item.views) || asString(item.hits),
    category: asString(item.category) || asString(item.type) || asString(item.genre),
    tags: asArray(item.tags).map(asString).filter(Boolean),
  };
}

function normalizeList(raw: unknown): NovelListResult {
  const root = asRecord(raw);
  const items = asArray(root.items)
    .map(normalizeItem)
    .filter((item): item is NovelItem => item !== null);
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
          .filter((item): item is NovelItem => item !== null),
      };
    })
    .filter((section) => section.title && section.items.length > 0);
  return { items, categories, sections, hasMore: root.hasMore === true };
}

function normalizeDetail(raw: unknown, fallbackTitle: string, fallbackCover: string): NovelDetail {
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
  const cleaned = cleanNovelTitle(asString(root.title) || fallbackTitle, asString(root.author));
  return {
    title: cleaned.title,
    cover: asString(root.cover) || fallbackCover,
    author: cleaned.author,
    desc: asString(root.desc) || asString(root.description) || asString(root.intro),
    tags: asArray(root.tags).map(asString).filter(Boolean),
    status: asString(root.status),
    latestChapter: asString(root.latestChapter),
    chapters,
  };
}

function normalizePages(raw: unknown): NovelPagesResult {
  const root = asRecord(raw);
  let paragraphs = asArray(root.paragraphs).map(asString).map((s) => s.trim()).filter(Boolean);
  const text = asString(root.text) || asString(root.content) || asString(root.body);
  if (paragraphs.length === 0 && text) {
    paragraphs = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  }
  return { paragraphs, text: text || paragraphs.join("\n\n") };
}

/** 源错误转人话：保留源给出的原因，去掉内部错误码前缀。 */
export function novelErrorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const decoded = trDynamic(raw);
  const cleaned = decoded.replace(/^E_[A-Z_]+[:：\s]*/u, "").trim();
  return cleaned || tr("novel.loadFailed");
}

async function callPlugin(pluginId: string, method: string, args: Raw): Promise<unknown> {
  const text = await Promise.race([
    invoke<string>("novel_plugin_call", {
      pluginId,
      method,
      argsJson: JSON.stringify(args),
    }),
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(tr("novel.loadTimeout"))), 30000);
    }),
  ]);
  return JSON.parse(text) as unknown;
}

/* 源列表短缓存：进页/切 tab/广播都会重拉，Rust 侧每次读全部源包文件；
   导入/移除/源变更广播立即失效（见 librarySourceCache）。 */
let listCache: { at: number; gen: number; data: NovelSourceInfo[] } | null = null;

export async function listNovelSources(): Promise<NovelSourceInfo[]> {
  if (listCache && listCache.gen === libraryCacheGeneration("novel")
    && Date.now() - listCache.at < 10_000) return listCache.data;
  const list = await dedupLibraryCall("novel|list", async () => {
    const raw = await invoke<NovelSourceInfo[]>("novel_list_sources");
    return Array.isArray(raw) ? raw : [];
  });
  registerLibrarySourceVersions("novel", list);
  listCache = { at: Date.now(), gen: libraryCacheGeneration("novel"), data: list };
  return list;
}

export async function importNovelSources(
  input: string,
  onProgress?: (progress: { done: number; total: number }) => void,
): Promise<NovelImportResult> {
  const channel = new Channel<{ done: number; total: number }>();
  if (onProgress) channel.onmessage = onProgress;
  const result = await invoke<NovelImportResult>("novel_import_sources", { input, onProgress: channel });
  listCache = null;
  invalidateLibraryCache("novel");
  return result;
}

export async function removeNovelSource(pluginId: string): Promise<void> {
  await invoke("novel_remove_source", { pluginId });
  listCache = null;
  invalidateLibraryCache("novel");
}

/* home/分类第一页/详情走 SWR 缓存（切源先出缓存再后台刷新，60 秒新鲜
   直接复用）；peek 供页面同步先渲染缓存。源变更广播后缓存全失效。 */
const homeUsable = (r: NovelListResult) => r.items.length + r.sections.reduce((n, sec) => n + sec.items.length, 0) > 0;
export function peekNovelHome(pluginId: string): NovelListResult | null {
  const data = peekLibraryCache<NovelListResult>(libraryCacheKey("novel", pluginId, "home"))?.data ?? null;
  return data && homeUsable(data) ? data : null;
}

export function peekNovelCategory(pluginId: string, categoryId: string): NovelListResult | null {
  return peekLibraryCache<NovelListResult>(
    libraryCacheKey("novel", pluginId, "category", categoryId),
  )?.data ?? null;
}

export function peekNovelDetail(pluginId: string, novelId: string): NovelDetail | null {
  return peekLibraryCache<NovelDetail>(
    libraryCacheKey("novel", pluginId, "detail", novelId),
  )?.data ?? null;
}

export async function novelHome(
  pluginId: string,
  opts: { force?: boolean } = {},
): Promise<NovelListResult> {
  return fetchLibraryCached(
    "novel",
    libraryCacheKey("novel", pluginId, "home"),
    async () => {
      const result = normalizeList(await callPlugin(pluginId, "home", {}));
      /* 空 home 视为源站瞬时失败：不缓存、不落盘，页面保留旧内容/报错重试，
         免得开管理页自动检测把空结果毒化进缓存整页变空。 */
      if (!homeUsable(result)) throw new Error(tr("novel.emptyResult"));
      return result;
    },
    { force: opts.force, persist: true, isUsable: homeUsable },
  );
}

export async function novelCategory(
  pluginId: string,
  categoryId: string,
  page: number,
): Promise<NovelListResult> {
  if (page > 1) {
    return dedupLibraryCall(
      libraryCacheKey("novel", pluginId, "category-page", `${categoryId}|${page}`),
      async () => normalizeList(await callPlugin(pluginId, "category", { id: categoryId, page })),
    );
  }
  return fetchLibraryCached(
    "novel",
    libraryCacheKey("novel", pluginId, "category", categoryId),
    async () => normalizeList(await callPlugin(pluginId, "category", { id: categoryId, page })),
  );
}

export async function novelSearch(
  pluginId: string,
  keyword: string,
  page: number,
): Promise<NovelListResult> {
  return dedupLibraryCall(
    libraryCacheKey("novel", pluginId, "search", `${keyword}|${page}`),
    async () => normalizeList(await callPlugin(pluginId, "search", { keyword, page })),
  );
}

export async function novelDetail(
  pluginId: string,
  novelId: string,
  fallbackTitle: string,
  fallbackCover: string,
): Promise<NovelDetail> {
  return fetchLibraryCached(
    "novel",
    libraryCacheKey("novel", pluginId, "detail", novelId),
    async () => normalizeDetail(
      await callPlugin(pluginId, "detail", { id: novelId }),
      fallbackTitle,
      fallbackCover,
    ),
  );
}

export async function novelPages(
  pluginId: string,
  novelId: string,
  chapterId: string,
): Promise<NovelPagesResult> {
  /* 三字段全填，源按需取用。章节内容缓存：返回上一章/预读下一章秒出。 */
  return fetchLibraryCached(
    "novel",
    libraryCacheKey("novel", pluginId, "pages", `${novelId}|${chapterId}`),
    async () => normalizePages(
      await callPlugin(pluginId, "pages", { id: novelId, novelId, chapterId }),
    ),
  );
}
