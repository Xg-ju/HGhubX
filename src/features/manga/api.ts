/* 漫画插件 API：Rust 侧 QuickJS 垫片执行 iDuanJu 漫画插件，
   前端只做归一化。插件返回形状以真实订阅实测为准，字段全可选处理。 */
import { invoke } from "@tauri-apps/api/core";
import { tr, trDynamic } from "../../shared/i18n";

export type MangaSourceInfo = {
  id: string;
  name: string;
  version: string;
  adult: boolean;
  description: string;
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

export type MangaListResult = {
  items: MangaItem[];
  categories: MangaCategory[];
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
    remarks: asString(item.remarks) || asString(item.latestChapter) || asString(item.desc),
    author: asString(item.author),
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
  return { items, categories, hasMore: root.hasMore === true };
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

/** 插件错误转人话：保留插件给出的原因，去掉内部错误码前缀。 */
export function mangaErrorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const decoded = trDynamic(raw);
  const cleaned = decoded.replace(/^E_[A-Z_]+[:：\s]*/u, "").trim();
  return cleaned || tr("manga.loadFailed");
}

async function callPlugin(pluginId: string, method: string, args: Raw): Promise<unknown> {
  const text = await invoke<string>("manga_plugin_call", {
    pluginId,
    method,
    argsJson: JSON.stringify(args),
  });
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
  /* 三个插件读的字段不一致，固定三字段全填（实测结论）。 */
  return normalizePages(
    await callPlugin(pluginId, "pages", { id: mangaId, mangaId, chapterId }),
  );
}
