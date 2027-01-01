/* 底栏图标果冻弹跳开关：默认开，设置「外观与通用」可关；
   关了完全官方无动画（html.hg-tab-jelly-off 门控 ios.css 动画）。 */
import { useSyncExternalStore } from "react";

const TAB_JELLY_KEY = "hghubx_tab_jelly_v1";
let jellyOn: boolean | null = null;
const listeners = new Set<() => void>();

function apply() {
  try { document.documentElement.classList.toggle("hg-tab-jelly-off", !tabJellyOn()); } catch { /* ignore */ }
}

export function tabJellyOn(): boolean {
  if (jellyOn === null) {
    try { jellyOn = localStorage.getItem(TAB_JELLY_KEY) !== "0"; }
    catch { jellyOn = true; }
  }
  return jellyOn;
}

export function setTabJelly(on: boolean) {
  jellyOn = on;
  try { localStorage.setItem(TAB_JELLY_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  apply();
  listeners.forEach((fn) => fn());
}

export function useTabJelly(): boolean {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    tabJellyOn,
    () => true,
  );
}

/* App 引入即按存量偏好落类，首帧前关掉动画不闪 */
apply();
