/* 漫画/小说源结果缓存（照视频侧 Discover 的 SWR 模式）：
   切源/切分类/重开详情先出缓存、后台刷新，60 秒内新鲜直接复用不打源站；
   同一请求在途去重（探活与首页、分区预览与点开分类、追更与点开详情
   此前各拉一遍）。源变更广播（hg:library-source-changed）与代理变更
   立即失效全部缓存，更新源后绝不吃旧数据。home 结果另落 localStorage，
   冷启动先出上次内容；key 带源版本，源升级后旧缓存自然对不上。 */
import type { LibrarySourceKind } from "./sourceEvents";

export const LIBRARY_FRESH_MS = 60_000;
const MEMORY_LIMIT = 64;
const PERSIST_PREFIX = "hghubx_library_home_v1:";
const PERSIST_MAX_BYTES = 256_000;

type Entry = { data: unknown; at: number };

const memory = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const versions = new Map<string, string>();
const generations: Record<LibrarySourceKind, number> = { manga: 0, novel: 0 };
let listenersBound = false;

function bindListeners(): void {
  if (listenersBound || typeof window === "undefined") return;
  listenersBound = true;
  /* 兜底监听：正常路径由 notifyLibrarySourceChanged 在广播前先失效，
     保证 tab 的重拉不会先读到旧缓存；这里防绕过 notify 的直接派发。 */
  window.addEventListener("hg:library-source-changed", (event) => {
    const kind = (event as CustomEvent<{ kind?: unknown }>).detail?.kind;
    if (kind === "manga" || kind === "novel") invalidateLibraryCache(kind);
  });
  window.addEventListener("hg:proxy-changed", () => {
    invalidateLibraryCache("manga");
    invalidateLibraryCache("novel");
  });
}

/** 源列表到达时登记版本，缓存 key 带版本，源更新后旧条目自动失效。 */
export function registerLibrarySourceVersions(
  kind: LibrarySourceKind,
  sources: readonly { id: string; version: string }[],
): void {
  bindListeners();
  for (const source of sources) versions.set(`${kind}|${source.id}`, source.version);
}

export function libraryCacheKey(
  kind: LibrarySourceKind,
  pluginId: string,
  method: string,
  arg = "",
): string {
  bindListeners();
  const version = versions.get(`${kind}|${pluginId}`) ?? "";
  return `${kind}|${pluginId}@${version}|${method}|${arg}`;
}

function remember(key: string, entry: Entry): void {
  if (memory.has(key)) memory.delete(key);
  memory.set(key, entry);
  while (memory.size > MEMORY_LIMIT) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    memory.delete(oldest);
  }
}

/** 同步读缓存（内存优先，home 落盘兜底）；无缓存返回 null。 */
export function peekLibraryCache<T>(key: string): { data: T; ageMs: number } | null {
  bindListeners();
  const hit = memory.get(key);
  if (hit) {
    remember(key, hit);
    return { data: hit.data as T, ageMs: Date.now() - hit.at };
  }
  try {
    const raw = localStorage.getItem(`${PERSIST_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: unknown; at?: unknown } | null;
    if (!parsed || typeof parsed !== "object" || !("data" in parsed)) return null;
    const at = typeof parsed.at === "number" && Number.isFinite(parsed.at) ? parsed.at : 0;
    remember(key, { data: parsed.data, at });
    return { data: parsed.data as T, ageMs: Date.now() - at };
  } catch {
    return null;
  }
}

/**
 * 带缓存+在途去重的拉取：新鲜缓存直接返回；否则发请求（同 key 并发
 * 共用一个 Promise），成功写缓存。force 跳过新鲜判断但仍去重。
 * 失效广播后在途结果不再写回缓存。
 */
export function fetchLibraryCached<T>(
  kind: LibrarySourceKind,
  key: string,
  fetcher: () => Promise<T>,
  opts: { force?: boolean; persist?: boolean; isUsable?: (data: T) => boolean } = {},
): Promise<T> {
  bindListeners();
  if (!opts.force) {
    const cached = peekLibraryCache<T>(key);
    if (cached && cached.ageMs < LIBRARY_FRESH_MS && (opts.isUsable?.(cached.data) ?? true)) return Promise.resolve(cached.data);
  }
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const gen = generations[kind];
  const promise = fetcher()
    .then((data) => {
      if (generations[kind] === gen && (opts.isUsable?.(data) ?? true)) {
        const at = Date.now();
        remember(key, { data, at });
        if (opts.persist) {
          try {
            const text = JSON.stringify({ data, at });
            if (text.length <= PERSIST_MAX_BYTES) {
              localStorage.setItem(`${PERSIST_PREFIX}${key}`, text);
            }
          } catch { /* 存储满时只保留内存缓存 */ }
        }
      }
      return data;
    })
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });
  inflight.set(key, promise);
  return promise;
}

/** 只去重不缓存（搜索/分页/阅读页等不适合复用的请求）。 */
export function dedupLibraryCall<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  bindListeners();
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const promise = fetcher().finally(() => {
    if (inflight.get(key) === promise) inflight.delete(key);
  });
  inflight.set(key, promise);
  return promise;
}

/** 源更新/导入/移除/代理变更：该 kind 全部缓存（含落盘）立即失效。 */
export function invalidateLibraryCache(kind: LibrarySourceKind): void {
  generations[kind] += 1;
  const prefix = `${kind}|`;
  for (const key of [...memory.keys()]) {
    if (key.startsWith(prefix)) memory.delete(key);
  }
  for (const key of [...inflight.keys()]) {
    if (key.startsWith(prefix)) inflight.delete(key);
  }
  try {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(`${PERSIST_PREFIX}${prefix}`)) doomed.push(key);
    }
    for (const key of doomed) localStorage.removeItem(key);
  } catch { /* 存储不可用时内存失效已足够 */ }
}

/** 缓存代次：源列表等外层短缓存用它判断广播后是否已失效。 */
export function libraryCacheGeneration(kind: LibrarySourceKind): number {
  return generations[kind];
}
