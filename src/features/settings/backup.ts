/* 备份与恢复：收藏/历史/进度/偏好/小说自定义数据都在 localStorage
   的 hghubx_* 键里（含自定义封面 data URL），整包导出为一个 JSON
   文件。已装源的包体在 Rust 侧、无导出命令，备份记录源清单与
   更新/订阅链接，导入时按链接重新拉取安装；无链接的源只留清单。
   登录凭据/Cookie/日志/缓存不进备份。 */
import { invoke } from "@tauri-apps/api/core";
import { api, APP_VERSION } from "../../shared/api/api";

export const BACKUP_FORMAT = "hghubx-backup";
export const BACKUP_VERSION = 1;
const MAX_BACKUP_BYTES = 64 * 1024 * 1024;

export type BackupSourceEntry = {
  kind: "video" | "manga" | "novel";
  id: string;
  name: string;
  version: string;
  updateUrls: string[];
};

export type BackupFile = {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  appVersion: string;
  localStorage: Record<string, string>;
  sources: BackupSourceEntry[];
};

const EXCLUDED = /(token|cookie|session|password|credential|playback_log|diagnostic|cache|bgm_custom|theme_color)/i;

function isBackupKey(key: string): boolean {
  return (key.startsWith("hghubx_") || key.startsWith("hg.")) && !EXCLUDED.test(key);
}

export async function buildBackup(): Promise<BackupFile> {
  const store: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !isBackupKey(key)) continue;
    const value = localStorage.getItem(key);
    if (value !== null) store[key] = value;
  }
  const sources: BackupSourceEntry[] = [];
  try {
    const snap = await api.sourceState();
    for (const s of snap.sources) {
      sources.push({ kind: "video", id: s.id, name: s.name, version: s.version, updateUrls: s.updateUrls ?? [] });
    }
  } catch { /* 源清单拿不到不挡备份主体 */ }
  for (const [kind, cmd] of [["manga", "manga_list_sources"], ["novel", "novel_list_sources"]] as const) {
    try {
      const list = await invoke<Array<{ id: string; name: string; version: string; updateUrls?: string[] }>>(cmd);
      for (const s of list) {
        sources.push({ kind, id: s.id, name: s.name, version: s.version, updateUrls: s.updateUrls ?? [] });
      }
    } catch { /* 同上 */ }
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    localStorage: store,
    sources,
  };
}

/** 导出：优先系统分享文件（iOS 存到「文件」），不支持则浏览器下载。 */
export async function exportBackupFile(title: string): Promise<"shared" | "downloaded" | "cancelled" | "failed"> {
  const backup = await buildBackup();
  const content = JSON.stringify(backup);
  const stamp = backup.exportedAt.slice(0, 10);
  const filename = `HGhubX-backup-${stamp}.json`;
  if (typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof File === "function") {
    const file = new File([content], filename, { type: "application/json" });
    const shareData: ShareData = { files: [file], title };
    let canShareFile = true;
    if (typeof navigator.canShare === "function") {
      try { canShareFile = navigator.canShare(shareData); } catch { canShareFile = false; }
    }
    if (canShareFile) {
      try {
        await navigator.share(shareData);
        return "shared";
      } catch (err) {
        if ((err as DOMException)?.name === "AbortError") return "cancelled";
      }
    }
  }
  try {
    const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return "downloaded";
  } catch {
    return "failed";
  }
}

/** 解析并完整校验备份文件；任何问题抛错，调用方不落盘。 */
export function parseBackup(text: string): BackupFile {
  if (text.length > MAX_BACKUP_BYTES) throw new Error("backup-too-large");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("backup-invalid-json");
  }
  if (!raw || typeof raw !== "object") throw new Error("backup-invalid");
  const data = raw as Record<string, unknown>;
  if (data.format !== BACKUP_FORMAT) throw new Error("backup-format");
  if (typeof data.version !== "number" || data.version < 1 || data.version > BACKUP_VERSION) {
    throw new Error("backup-version");
  }
  if (!data.localStorage || typeof data.localStorage !== "object" || Array.isArray(data.localStorage)) {
    throw new Error("backup-invalid");
  }
  const store: Record<string, string> = {};
  for (const [key, value] of Object.entries(data.localStorage as Record<string, unknown>)) {
    if (typeof value !== "string") throw new Error("backup-invalid");
    if (isBackupKey(key)) store[key] = value;
  }
  const sources: BackupSourceEntry[] = [];
  if (Array.isArray(data.sources)) {
    for (const item of data.sources) {
      if (!item || typeof item !== "object") continue;
      const s = item as Record<string, unknown>;
      if (s.kind !== "video" && s.kind !== "manga" && s.kind !== "novel") continue;
      sources.push({
        kind: s.kind,
        id: typeof s.id === "string" ? s.id : "",
        name: typeof s.name === "string" ? s.name : "",
        version: typeof s.version === "string" ? s.version : "",
        updateUrls: Array.isArray(s.updateUrls)
          ? s.updateUrls.filter((u): u is string => typeof u === "string" && /^https?:\/\//.test(u))
          : [],
      });
    }
  }
  return {
    format: BACKUP_FORMAT,
    version: data.version,
    exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : "",
    appVersion: typeof data.appVersion === "string" ? data.appVersion : "",
    localStorage: store,
    sources,
  };
}

/** 落盘恢复：以备份为准覆盖同类数据。先全量校验（parseBackup 已做），
    写入中途失败则回滚到导入前快照，不留半成品。源按更新链接重装，
    单个失败不挡其余，返回重装成功数。 */
export async function applyBackup(backup: BackupFile): Promise<{ keys: number; sourcesRestored: number; sourcesTotal: number }> {
  const before: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !isBackupKey(key)) continue;
    const value = localStorage.getItem(key);
    if (value !== null) before[key] = value;
  }
  try {
    for (const key of Object.keys(before)) {
      if (!(key in backup.localStorage)) localStorage.removeItem(key);
    }
    for (const [key, value] of Object.entries(backup.localStorage)) {
      localStorage.setItem(key, value);
    }
  } catch (err) {
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && isBackupKey(key)) localStorage.removeItem(key);
      }
      for (const [key, value] of Object.entries(before)) localStorage.setItem(key, value);
    } catch { /* 回滚也失败只能如实抛错 */ }
    throw err;
  }
  let restored = 0;
  for (const source of backup.sources) {
    const url = source.updateUrls[0];
    if (!url) continue;
    try {
      if (source.kind === "video") await api.sourceImport(url);
      else await invoke(source.kind === "manga" ? "manga_import_sources" : "novel_import_sources", { input: url });
      restored++;
    } catch { /* 单源失败跳过，清单还在备份文件里 */ }
  }
  return { keys: Object.keys(backup.localStorage).length, sourcesRestored: restored, sourcesTotal: backup.sources.length };
}
