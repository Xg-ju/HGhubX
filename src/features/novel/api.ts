/* 小说源 API：与视频源同一包格式（kind="novel"），Rust 侧同一 QuickJS
   沙箱执行，前端只做归一化。源返回形状字段全可选处理。 */
import { invoke } from "@tauri-apps/api/core";
import { tr, trDynamic } from "../../shared/i18n";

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

export async function listNovelSources(): Promise<NovelSourceInfo[]> {
  const list = await invoke<NovelSourceInfo[]>("novel_list_sources");
  return Array.isArray(list) ? list : [];
}

export async function importNovelSources(input: string): Promise<NovelImportResult> {
  return invoke<NovelImportResult>("novel_import_sources", { input });
}

export async function removeNovelSource(pluginId: string): Promise<void> {
  await invoke("novel_remove_source", { pluginId });
}

export async function novelHome(pluginId: string): Promise<NovelListResult> {
  return normalizeList(await callPlugin(pluginId, "home", {}));
}

export async function novelCategory(
  pluginId: string,
  categoryId: string,
  page: number,
): Promise<NovelListResult> {
  return normalizeList(await callPlugin(pluginId, "category", { id: categoryId, page }));
}

export async function novelSearch(
  pluginId: string,
  keyword: string,
  page: number,
): Promise<NovelListResult> {
  return normalizeList(await callPlugin(pluginId, "search", { keyword, page }));
}

export async function novelDetail(
  pluginId: string,
  novelId: string,
  fallbackTitle: string,
  fallbackCover: string,
): Promise<NovelDetail> {
  return normalizeDetail(
    await callPlugin(pluginId, "detail", { id: novelId }),
    fallbackTitle,
    fallbackCover,
  );
}

export async function novelPages(
  pluginId: string,
  novelId: string,
  chapterId: string,
): Promise<NovelPagesResult> {
  /* 三字段全填，源按需取用。 */
  return normalizePages(
    await callPlugin(pluginId, "pages", { id: novelId, novelId, chapterId }),
  );
}
