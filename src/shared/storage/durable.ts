/* 关键数据可靠落盘镜像。
 *
 * 历史/进度/收藏等存在 localStorage；iOS WKWebView 的 localStorage
 * 落盘异步，杀后台会丢最近写入（用户实测历史丢失）。这里把白名单键的
 * 每次写入同步镜像到 Rust 侧文件（durable_kv，原子写+fsync），启动时
 * 在主 App 挂载前把文件里的值水合回 localStorage，文件为准。
 * 首次升级文件为空时，用现有 localStorage 种子导入，不丢已有数据。
 * 凭据/Cookie 类键永不镜像。 */

import { invoke } from "@tauri-apps/api/core";

const DURABLE_KEYS = new Set([
  "hghubx_app_v1", // 视频历史/收藏/搜索历史/偏好
  "hghubx_manga_progress_v1",
  "hghubx_manga_favorites_v1",
  "hghubx_manga_prefs_v1",
  "hghubx_manga_updates_v1",
  "hghubx_novel_progress_v1",
  "hghubx_novel_favorites_v1",
  "hghubx_novel_prefs_v1",
  "hghubx_novel_updates_v1",
  "hghubx_novel_custom_v1", // 自定义封面/书名/章名/标签
  "hghubx_novel_system_cover_v1",
  "hghubx_novel_cover_style_v1", // 小说封面风格
  "hghubx_content_preferences_v1",
  "hghubx_favorite_details_v1",
  "hghubx_favorite_order_v1",
  "hghubx_source_library_v1",
  "hghubx_source_organization_v1",
  "hghubx_video_source_import_urls_v1", // 视频源导入链接（更新订阅兜底）
  "hghubx_recent_sources_v1",
  "hghubx_accounts_v1",
  "hghubx_iptv_playlists_v1",
  "hghubx_iptv_favorites_v1",
  "hghubx_iptv_recent_v1",
  "hghubx_iptv_group_prefs_v1", // 旧全局分组偏好（迁移源）
  "hghubx_iptv_group_prefs_by_source_v1", // 按源分组排序/隐藏
  "hghubx_iptv_last_group_v1",
  "hghubx_iptv_last_channel_v1",
  "hghubx_custom_background_v1", // 自定义背景图/压暗/开关
  "hghubx_season_particles_v1",
  "hghubx_season_particles_home_v1",
  "hghubx_tab_jelly_v1",
  "hghubx_season_particles_video_v1",
  "hghubx_season_particles_reader_v1",
  "hghubx_bgm_v1", // 背景音乐开关/选曲/音量（导入音频本体不镜像）
  "hghubx_bgm_custom_list_v1", // 导入曲目列表元数据（本体在 IndexedDB）
]);

let installed = false;
let hydrating = false;
const pending = new Map<string, string | null>();
let flushTimer: number | undefined;

function flushPending() {
  flushTimer = undefined;
  const entries = [...pending.entries()];
  pending.clear();
  for (const [key, value] of entries) {
    void invoke("durable_kv_set", { key, value }).catch(() => { /* 镜像失败不打断使用，localStorage 仍在 */ });
  }
}

function queueMirror(key: string, value: string | null) {
  pending.set(key, value);
  // 合并同一 tick 的连续写（如阅读滚动进度），但窗口极短，杀后台前基本已落盘。
  // 大值（如自定义背景图 data URL）原子写+fsync 贵，合并窗口放宽到 800ms，
  // pagehide/切后台仍立即 flush，不丢数据。
  const delay = value && value.length > 65536 ? 800 : 50;
  if (flushTimer === undefined) {
    flushTimer = window.setTimeout(flushPending, delay);
  }
}

/** 在任何业务代码读 localStorage 前调用：拦截白名单键写入并镜像。 */
export function installDurableMirror() {
  if (installed) return;
  installed = true;
  const proto = Storage.prototype;
  const origSet = proto.setItem;
  const origRemove = proto.removeItem;
  proto.setItem = function (key: string, value: string) {
    origSet.call(this, key, value);
    if (!hydrating && this === window.localStorage && DURABLE_KEYS.has(key)) {
      queueMirror(key, String(value));
    }
  };
  proto.removeItem = function (key: string) {
    origRemove.call(this, key);
    if (!hydrating && this === window.localStorage && DURABLE_KEYS.has(key)) {
      queueMirror(key, null);
    }
  };
  const flush = () => { if (pending.size > 0) flushPending(); };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}

/**
 * 启动水合：文件值覆盖 localStorage（文件是可靠真相）；
 * 文件缺失的键用现有 localStorage 种子导入。失败/超时不挡启动。
 */
export async function hydrateDurable(): Promise<void> {
  let remote: Record<string, string>;
  try {
    remote = await Promise.race([
      invoke<Record<string, string>>("durable_kv_get_all"),
      new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), 3000)),
    ]);
  } catch {
    return;
  }
  if (!remote || typeof remote !== "object") return;
  /* 已移除的主题色偏好：本地与镜像文件一并清掉，免得继续生效。 */
  try { window.localStorage.removeItem("hghubx_theme_color_v1"); } catch { /* ignore */ }
  void invoke("durable_kv_set", { key: "hghubx_theme_color_v1", value: null }).catch(() => {});
  hydrating = true;
  try {
    for (const key of DURABLE_KEYS) {
      const value = remote[key];
      if (typeof value === "string" && value) {
        try { window.localStorage.setItem(key, value); } catch { /* ignore */ }
      } else {
        // 种子导入：已有本地数据补进文件，之后杀后台不再丢
        try {
          const local = window.localStorage.getItem(key);
          if (local) queueMirror(key, local);
        } catch { /* ignore */ }
      }
    }
  } finally {
    hydrating = false;
  }
}
