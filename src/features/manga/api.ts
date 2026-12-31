/* 漫画源 API：与视频源同一包格式（kind="manga"），Rust 侧同一 QuickJS
   沙箱执行，前端只做归一化。源返回形状字段全可选处理。 */
import { invoke } from "@tauri-apps/api/core";
import { tr, trDynamic } from "../../shared/i18n";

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

export async function listMangaSources(): Promise<MangaSourceInfo[]> {
  const list = await invoke<MangaSourceInfo[]>("manga_list_sources");
  return Array.isArray(list) ? list : [];
}

export async function importMangaSources(input: string): Promise<MangaImportResult> {
  return invoke<MangaImportResult>("manga_import_sources", { input });
}

export async function removeMangaSource(pluginId: string): Promise<void> {
  await invoke("manga_remove_source", { pluginId });
}

export async function mangaHome(pluginId: string): Promise<MangaListResult> {
  return normalizeList(await callPlugin(pluginId, "home", {}));
}

export async function mangaCategory(
  pluginId: string,
  categoryId: string,
  page: number,
): Promise<MangaListResult> {
  return normalizeList(await callPlugin(pluginId, "category", { id: categoryId, page }));
}

export async function mangaSearch(
  pluginId: string,
  keyword: string,
  page: number,
): Promise<MangaListResult> {
  return normalizeList(await callPlugin(pluginId, "search", { keyword, page }));
}

export async function mangaDetail(
  pluginId: string,
  mangaId: string,
  fallbackTitle: string,
  fallbackCover: string,
): Promise<MangaDetail> {
  return normalizeDetail(
    await callPlugin(pluginId, "detail", { id: mangaId }),
    fallbackTitle,
    fallbackCover,
  );
}

export async function mangaPages(
  pluginId: string,
  mangaId: string,
  chapterId: string,
): Promise<MangaPagesResult> {
  /* 三字段全填，源按需取用。 */
  return normalizePages(
    await callPlugin(pluginId, "pages", { id: mangaId, mangaId, chapterId }),
  );
}
