/* 主题色：只换强调色（开关/进度/选中描边/焦点），不动布局。
 * 默认官方色；选预设后把深/浅两份色写到 html 变量，index.css 按
 * theme-light 切换，并派生 pc/glow/tint。恢复官方即清掉变量。 */

import { useEffect, useSyncExternalStore } from "react";
import { N_, type MessageKey } from "../i18n";

export const ACCENT_COLOR_KEY = "hghubx_theme_color_v1";

export interface AccentPreset {
  id: string;
  nameKey: MessageKey;
  /** 深色主题下的强调色（亮，保证暗底可读）。 */
  dark: string;
  /** 浅色主题下的强调色（深，保证亮底可读）。 */
  light: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: "sakura", nameKey: N_("settings.themeColor.sakura"), dark: "#f78fb8", light: "#c2437b" },
  { id: "sky", nameKey: N_("settings.themeColor.sky"), dark: "#5cc8ff", light: "#0072b2" },
  { id: "mint", nameKey: N_("settings.themeColor.mint"), dark: "#5fd68b", light: "#1b7a43" },
  { id: "violet", nameKey: N_("settings.themeColor.violet"), dark: "#b79cff", light: "#6d4fc2" },
  { id: "amber", nameKey: N_("settings.themeColor.amber"), dark: "#f2b04e", light: "#a86a08" },
  { id: "teal", nameKey: N_("settings.themeColor.teal"), dark: "#3fd0c4", light: "#0f7a72" },
];

let currentId: string | null = null;
const listeners = new Set<() => void>();

export function accentColorId(): string {
  if (currentId === null) {
    try {
      const raw = localStorage.getItem(ACCENT_COLOR_KEY) ?? "";
      currentId = ACCENT_PRESETS.some((p) => p.id === raw) ? raw : "";
    } catch {
      currentId = "";
    }
  }
  return currentId;
}

function applyToDocument(id: string) {
  const root = document.documentElement;
  const preset = ACCENT_PRESETS.find((p) => p.id === id);
  if (preset) {
    root.dataset.hgAccent = preset.id;
    root.style.setProperty("--hg-accent-dark", preset.dark);
    root.style.setProperty("--hg-accent-light", preset.light);
  } else {
    delete root.dataset.hgAccent;
    root.style.removeProperty("--hg-accent-dark");
    root.style.removeProperty("--hg-accent-light");
  }
}

export function useAccentColorId(): string {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    accentColorId,
    () => "",
  );
}

/** 应用根部挂载一次：恢复已保存的主题色（引导页也跟随）。 */
export function AccentColorHost() {
  useEffect(() => {
    applyToDocument(accentColorId());
    return () => applyToDocument("");
  }, []);
  return null;
}

/** 传空串恢复官方色。 */
export function setAccentColor(id: string): boolean {
  const next = ACCENT_PRESETS.some((p) => p.id === id) ? id : "";
  try {
    if (next) localStorage.setItem(ACCENT_COLOR_KEY, next);
    else localStorage.removeItem(ACCENT_COLOR_KEY);
  } catch {
    return false;
  }
  currentId = next;
  applyToDocument(next);
  listeners.forEach((fn) => fn());
  return true;
}
