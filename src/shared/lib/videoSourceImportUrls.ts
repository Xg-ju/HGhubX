/* 视频源导入链接记录：从源广场等链接导入的源记住来源 URL，
   源包没声明 updateUrls 时，更新订阅用导入链接兜底拉新版。
   手动粘贴 JSON/文件导入不记录，不误伤。 */
const KEY = "hghubx_video_source_import_urls_v1";

export function isHttpUrl(raw: string): boolean {
  const text = raw.trim();
  if (!/^https?:\/\//i.test(text) || /\s/.test(text)) return false;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function readVideoSourceImportUrls(): Record<string, string> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) || "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [id, url] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof url === "string" && isHttpUrl(url)) out[id] = url;
    }
    return out;
  } catch {
    return {};
  }
}

export function recordVideoSourceImportUrls(ids: readonly string[], rawInput: string): void {
  if (!ids.length || !isHttpUrl(rawInput)) return;
  try {
    const map = readVideoSourceImportUrls();
    for (const id of ids) map[id] = rawInput.trim();
    window.localStorage.setItem(KEY, JSON.stringify(map));
  } catch { /* 记录失败不挡导入 */ }
}

export function forgetVideoSourceImportUrl(id: string): void {
  try {
    const map = readVideoSourceImportUrls();
    if (!(id in map)) return;
    delete map[id];
    window.localStorage.setItem(KEY, JSON.stringify(map));
  } catch { /* ignore */ }
}
