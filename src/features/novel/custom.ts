/* 小说自定义数据统一存储层：自定义封面 / 书名 / 章节名 / 标签。
   全部收在一个键、一个单例缓存 + 订阅里，避免多处各持状态互相覆盖
   （此前全局检查提到的偏好多处状态问题）。数据损坏/为空一律回退
   源数据，不崩。书籍键 = 源 id + 书 id，换源同名书不串。 */
import { useSyncExternalStore } from "react";

const CUSTOM_KEY = "hghubx_novel_custom_v1";

export type NovelCustomChapter = {
  /** 自定义章节名。 */
  title: string;
  /** 改名时的原章名，源更新后校验用：原名对不上就不套用，避免错位。 */
  originalTitle: string;
};

export type NovelCustomBook = {
  /** 自定义书名（空 = 用原名）。 */
  title?: string;
  /** 自定义封面 data URL（已压缩裁切 3:4）。 */
  cover?: string;
  /** 自定义标签。 */
  tags?: string[];
  /** 章节改名：键 = 章节 id（源给的稳定标识）。 */
  chapters?: Record<string, NovelCustomChapter>;
  /** 快照：搜索按自定义名找书时注入结果用（源搜不到自定义名）。 */
  snapshot?: { title: string; author: string; cover: string };
};

export type NovelCustomMap = Record<string, NovelCustomBook>;

export function novelBookKey(pluginId: string, novelId: string): string {
  return `${pluginId}|${novelId}`;
}

let cache: NovelCustomMap | null = null;
const listeners = new Set<() => void>();

function sanitize(raw: unknown): NovelCustomMap {
  if (!raw || typeof raw !== "object") return {};
  const out: NovelCustomMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const book = value as Record<string, unknown>;
    const entry: NovelCustomBook = {};
    if (typeof book.title === "string" && book.title.trim()) entry.title = book.title;
    if (typeof book.cover === "string" && book.cover.startsWith("data:image/")) entry.cover = book.cover;
    if (Array.isArray(book.tags)) {
      const tags = book.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0);
      if (tags.length > 0) entry.tags = [...new Set(tags)];
    }
    if (book.chapters && typeof book.chapters === "object") {
      const chapters: Record<string, NovelCustomChapter> = {};
      for (const [cid, cval] of Object.entries(book.chapters as Record<string, unknown>)) {
        if (!cval || typeof cval !== "object") continue;
        const c = cval as Record<string, unknown>;
        if (typeof c.title === "string" && c.title.trim()) {
          chapters[cid] = {
            title: c.title,
            originalTitle: typeof c.originalTitle === "string" ? c.originalTitle : "",
          };
        }
      }
      if (Object.keys(chapters).length > 0) entry.chapters = chapters;
    }
    if (book.snapshot && typeof book.snapshot === "object") {
      const snap = book.snapshot as Record<string, unknown>;
      entry.snapshot = {
        title: typeof snap.title === "string" ? snap.title : "",
        author: typeof snap.author === "string" ? snap.author : "",
        cover: typeof snap.cover === "string" ? snap.cover : "",
      };
    }
    if (Object.keys(entry).length > 0) out[key] = entry;
  }
  return out;
}

export function readNovelCustomMap(): NovelCustomMap {
  if (cache === null) {
    try {
      cache = sanitize(JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? "{}"));
    } catch {
      cache = {};
    }
  }
  return cache;
}

function writeMap(next: NovelCustomMap): boolean {
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  cache = next;
  listeners.forEach((fn) => fn());
  return true;
}

/** 订阅自定义数据变化（改名/换封面/标签后所有页面立即刷新）。 */
export function useNovelCustomMap(): NovelCustomMap {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    readNovelCustomMap,
    () => ({}),
  );
}

export function getNovelCustom(pluginId: string, novelId: string): NovelCustomBook | undefined {
  return readNovelCustomMap()[novelBookKey(pluginId, novelId)];
}

/** 显示书名：自定义优先，否则原名。 */
export function novelDisplayTitle(pluginId: string, novelId: string, originalTitle: string): string {
  return getNovelCustom(pluginId, novelId)?.title?.trim() || originalTitle;
}

/** 显示章节名：章节 id 命中且原名校验通过（或无原名记录）才套用，
    源更新导致 id 复用/错位时回退原章名。 */
export function novelChapterDisplayTitle(
  pluginId: string,
  novelId: string,
  chapterId: string,
  originalTitle: string,
): string {
  const custom = getNovelCustom(pluginId, novelId)?.chapters?.[chapterId];
  if (!custom) return originalTitle;
  if (custom.originalTitle && originalTitle && custom.originalTitle !== originalTitle) return originalTitle;
  return custom.title;
}

function updateBook(
  pluginId: string,
  novelId: string,
  patch: (book: NovelCustomBook) => NovelCustomBook,
  snapshot?: { title: string; author: string; cover: string },
): boolean {
  const map = { ...readNovelCustomMap() };
  const key = novelBookKey(pluginId, novelId);
  const next = patch({ ...(map[key] ?? {}) });
  if (snapshot && snapshot.title) next.snapshot = snapshot;
  const cleaned = sanitize({ [key]: next })[key];
  if (cleaned) map[key] = cleaned;
  else delete map[key];
  return writeMap(map);
}

export function setNovelCustomTitle(
  pluginId: string,
  novelId: string,
  title: string,
  snapshot?: { title: string; author: string; cover: string },
): boolean {
  return updateBook(pluginId, novelId, (book) => {
    const next = { ...book };
    if (title.trim() && title.trim() !== snapshot?.title.trim()) next.title = title.trim();
    else delete next.title;
    return next;
  }, snapshot);
}

export function setNovelCustomCover(
  pluginId: string,
  novelId: string,
  coverDataUrl: string,
  snapshot?: { title: string; author: string; cover: string },
): boolean {
  return updateBook(pluginId, novelId, (book) => {
    const next = { ...book };
    if (coverDataUrl) next.cover = coverDataUrl;
    else delete next.cover;
    return next;
  }, snapshot);
}

export function setNovelCustomTags(
  pluginId: string,
  novelId: string,
  tags: string[],
  snapshot?: { title: string; author: string; cover: string },
): boolean {
  return updateBook(pluginId, novelId, (book) => {
    const next = { ...book };
    const cleaned = [...new Set(tags.map((t) => t.trim()).filter(Boolean))].slice(0, 12);
    if (cleaned.length > 0) next.tags = cleaned;
    else delete next.tags;
    return next;
  }, snapshot);
}

export function setNovelCustomChapterTitle(
  pluginId: string,
  novelId: string,
  chapterId: string,
  title: string,
  originalTitle: string,
  snapshot?: { title: string; author: string; cover: string },
): boolean {
  return updateBook(pluginId, novelId, (book) => {
    const chapters = { ...(book.chapters ?? {}) };
    if (title.trim() && title.trim() !== originalTitle.trim()) chapters[chapterId] = { title: title.trim(), originalTitle };
    else delete chapters[chapterId];
    const next = { ...book };
    if (Object.keys(chapters).length > 0) next.chapters = chapters;
    else delete next.chapters;
    return next;
  }, snapshot);
}

/** 全部自定义标签（收藏/书架筛选行用），按使用次数降序。 */
export function allNovelCustomTags(map: NovelCustomMap): string[] {
  const counts = new Map<string, number>();
  for (const book of Object.values(map)) {
    for (const tag of book.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
}

/** 上传封面处理：居中裁 3:4、缩到 600x800、JPEG 压缩成 data URL。
    解码失败返回空串，调用方提示用户换一张。 */
export async function fileToCoverDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  const draw = (source: CanvasImageSource, width: number, height: number): string => {
    const targetW = 600;
    const targetH = 800;
    const scale = Math.max(targetW / width, targetH / height);
    const cropW = targetW / scale;
    const cropH = targetH / scale;
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(source, (width - cropW) / 2, (height - cropH) / 2, cropW, cropH, 0, 0, targetW, targetH);
    return canvas.toDataURL("image/jpeg", 0.85);
  };
  if (bitmap) {
    const url = draw(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
    return url;
  }
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const url = draw(img, img.naturalWidth, img.naturalHeight);
      URL.revokeObjectURL(objectUrl);
      resolve(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve("");
    };
    img.src = objectUrl;
  });
}
