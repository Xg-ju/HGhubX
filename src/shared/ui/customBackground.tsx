/* 自定义背景：盖在官方 UI 下面的一层皮。
 * 默认关；开启后 body::before 铺用户图片（清晰原图+透明度，见 index.css
 * html.hg-custom-bg 规则），页面底色变透明露出背景，卡片/弹窗/底栏
 * 保持官方不透明表面。阅读器与播放页根节点自带不透明底，不套背景。
 * 关掉或恢复默认即完全回到官方原样，不动布局与入口。 */

import { useEffect, useSyncExternalStore } from "react";

export const CUSTOM_BG_KEY = "hghubx_custom_background_v1";
/* 透明度：数值越大背景越淡、字越清楚。默认 0.55 与旧版压暗默认值
 * 等效（旧 dim 直接迁移为同数值 transparency，观感不变、只去模糊）。 */
export const CUSTOM_BG_TRANSPARENCY_DEFAULT = 0.55;
export const CUSTOM_BG_TRANSPARENCY_MIN = 0.15;
export const CUSTOM_BG_TRANSPARENCY_MAX = 0.9;
/* 卡片透明度：0=官方不透明（默认），上限 1 全透；透所有内容表面
 * （含设置侧边栏），弹窗与阅读/播放内恢复不透明保可读。
 * 胶囊透明度独立一档：源/分类/标签/底栏胶囊统一跟随，默认 0。
 * 无自定义背景时调了也无害（规则只在背景开启时生效）。 */
export const CUSTOM_CARD_TRANSPARENCY_DEFAULT = 0;
export const CUSTOM_CARD_TRANSPARENCY_MIN = 0;
export const CUSTOM_CARD_TRANSPARENCY_MAX = 1;
export const CUSTOM_CAPSULE_TRANSPARENCY_DEFAULT = 0;
export const CUSTOM_CAPSULE_TRANSPARENCY_MIN = 0;
export const CUSTOM_CAPSULE_TRANSPARENCY_MAX = 1;

export interface CustomBackgroundState {
  /** 是否启用（默认关；上传图片后自动开，关掉保留图片可再开）。 */
  on: boolean;
  /** 压缩后的 JPEG data URL；空串表示未上传。 */
  image: string;
  /** 背景透明度 0.15–0.9，越大越淡（保证文字可读下限）。 */
  transparency: number;
  /** 卡片透明度 0–1，0 为官方不透明。 */
  cardTransparency: number;
  /** 胶囊透明度 0–1，0 为官方不透明。 */
  capsuleTransparency: number;
}

const DEFAULT_STATE: CustomBackgroundState = { on: false, image: "", transparency: CUSTOM_BG_TRANSPARENCY_DEFAULT, cardTransparency: CUSTOM_CARD_TRANSPARENCY_DEFAULT, capsuleTransparency: CUSTOM_CAPSULE_TRANSPARENCY_DEFAULT };

let state: CustomBackgroundState | null = null;
const listeners = new Set<() => void>();

function clampCardTransparency(value: number): number {
  if (!Number.isFinite(value)) return CUSTOM_CARD_TRANSPARENCY_DEFAULT;
  return Math.min(CUSTOM_CARD_TRANSPARENCY_MAX, Math.max(CUSTOM_CARD_TRANSPARENCY_MIN, value));
}

function clampCapsuleTransparency(value: number): number {
  if (!Number.isFinite(value)) return CUSTOM_CAPSULE_TRANSPARENCY_DEFAULT;
  return Math.min(CUSTOM_CAPSULE_TRANSPARENCY_MAX, Math.max(CUSTOM_CAPSULE_TRANSPARENCY_MIN, value));
}

function clampTransparency(value: number): number {
  if (!Number.isFinite(value)) return CUSTOM_BG_TRANSPARENCY_DEFAULT;
  return Math.min(CUSTOM_BG_TRANSPARENCY_MAX, Math.max(CUSTOM_BG_TRANSPARENCY_MIN, value));
}

export function customBackgroundState(): CustomBackgroundState {
  if (state === null) {
    state = DEFAULT_STATE;
    try {
      const raw = localStorage.getItem(CUSTOM_BG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CustomBackgroundState> & { dim?: number };
        state = {
          on: parsed.on === true && typeof parsed.image === "string" && parsed.image.startsWith("data:image/"),
          image: typeof parsed.image === "string" && parsed.image.startsWith("data:image/") ? parsed.image : "",
          transparency: clampTransparency(Number(parsed.transparency ?? parsed.dim)),
          cardTransparency: clampCardTransparency(Number(parsed.cardTransparency)),
          capsuleTransparency: clampCapsuleTransparency(Number(parsed.capsuleTransparency)),
        };
      }
    } catch { /* 损坏数据按默认关处理，不挡启动 */ }
  }
  return state;
}

function applyToDocument(next: CustomBackgroundState) {
  const root = document.documentElement;
  if (next.on && next.image) {
    root.classList.add("hg-custom-bg");
    root.style.setProperty("--hg-custom-bg-image", `url("${next.image}")`);
    root.style.setProperty("--hg-custom-bg-transparency", String(clampTransparency(next.transparency)));
    root.style.setProperty("--hg-card-transparency", String(clampCardTransparency(next.cardTransparency)));
    root.style.setProperty("--hg-capsule-transparency", String(clampCapsuleTransparency(next.capsuleTransparency)));
  } else {
    root.classList.remove("hg-custom-bg");
    root.style.removeProperty("--hg-custom-bg-image");
    root.style.removeProperty("--hg-custom-bg-transparency");
    root.style.removeProperty("--hg-card-transparency");
    root.style.removeProperty("--hg-capsule-transparency");
  }
}

let persistTimer: number | undefined;
let pendingPersist: CustomBackgroundState | null = null;

function persistNow(next: CustomBackgroundState): boolean {
  try {
    localStorage.setItem(CUSTOM_BG_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

function commit(next: CustomBackgroundState): boolean {
  if (!persistNow(next)) return false;
  pendingPersist = null;
  state = next;
  applyToDocument(next);
  listeners.forEach((fn) => fn());
  return true;
}

/* 透明度滑杆拖动时每格都触发：整份状态含背景图 data URL，逐格
 * JSON.stringify+写盘+durable 镜像 fsync 会卡手。先即时上屏，
 * 落盘合并到停手 400ms 后一次；切后台由 pagehide 兜底 flush。 */
let applyRaf = 0;
function commitDebounced(next: CustomBackgroundState): boolean {
  /* 滑杆拖动：只更新 CSS 变量（rAF 合并一帧一次），不通知 React
   * 订阅者重渲染；滑杆行自己维护本地显示值。落盘仍合并。 */
  state = next;
  if (!applyRaf) {
    applyRaf = window.requestAnimationFrame(() => {
      applyRaf = 0;
      if (state) applyToDocument(state);
    });
  }
  pendingPersist = next;
  if (persistTimer === undefined) {
    persistTimer = window.setTimeout(() => {
      persistTimer = undefined;
      if (pendingPersist) { persistNow(pendingPersist); pendingPersist = null; }
    }, 400);
  }
  return true;
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (pendingPersist) { persistNow(pendingPersist); pendingPersist = null; }
  });
}

export function useCustomBackground(): CustomBackgroundState {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    customBackgroundState,
    () => DEFAULT_STATE,
  );
}

/** 应用根部挂载一次：把已保存的背景铺到 document 上（引导页也套）。 */
export function CustomBackgroundHost() {
  useEffect(() => {
    applyToDocument(customBackgroundState());
    return () => applyToDocument(DEFAULT_STATE);
  }, []);
  return null;
}

export function setCustomBackgroundOn(on: boolean): boolean {
  const current = customBackgroundState();
  if (on && !current.image) return false;
  return commit({ ...current, on });
}

export function setCustomCardTransparency(cardTransparency: number): boolean {
  const current = customBackgroundState();
  return commitDebounced({ ...current, cardTransparency: clampCardTransparency(cardTransparency) });
}

export function setCustomCapsuleTransparency(capsuleTransparency: number): boolean {
  const current = customBackgroundState();
  return commitDebounced({ ...current, capsuleTransparency: clampCapsuleTransparency(capsuleTransparency) });
}

export function setCustomBackgroundTransparency(transparency: number): boolean {
  const current = customBackgroundState();
  return commitDebounced({ ...current, transparency: clampTransparency(transparency) });
}

/** 上传新图并自动开启。 */
export function setCustomBackgroundImage(image: string): boolean {
  const current = customBackgroundState();
  return commit({ ...current, image, on: Boolean(image) });
}

/** 一键恢复官方：清掉图片与开关，透明度回到默认。 */
export function clearCustomBackground(): boolean {
  return commit({ ...DEFAULT_STATE });
}

/** 上传背景图处理：等比缩到长边 1600、JPEG 压缩成 data URL（不裁切，铺满靠 cover）。
 *  解码失败返回空串，调用方提示用户换一张。照小说自定义封面 fileToCoverDataUrl 的路子。 */
export async function fileToBackgroundDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  const draw = (source: CanvasImageSource, width: number, height: number): string => {
    if (!width || !height) return "";
    const scale = Math.min(1, 1600 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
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
