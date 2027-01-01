/* 海报放大转场 + 长按浮起菜单（漫画/小说详情共用）。
   转场：点卡时把封面克隆成固定层留在原位，详情封面一出现就 FLIP 飞过去；
   详情迟迟不来（慢源）900ms 后淡出，不挡骨架屏。克隆的是真实 DOM，
   小说系统封面（CSS/SVG）和漫画图片封面都能原样飞。 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { tr } from "../i18n";
import { IBook, IChevR, IStar, IStarF } from "./icons";
import "./poster-fx.css";

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function cleanClone(el: HTMLElement): HTMLElement {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.removeAttribute("id");
  clone.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  /* 角标/评分/进度/播放钮是卡片语义，飞的时候只留封面本身 */
  clone.querySelectorAll(
    ".ios-poster-badge,.ios-poster-badges,.ios-score-badge,.ios-poster-progress,.ios-poster-watchbar,.ios-poster-play,.ios-poster-select,.category-hero-score",
  ).forEach((n) => n.remove());
  clone.classList.add("poster-fx-clone");
  clone.setAttribute("aria-hidden", "true");
  return clone;
}

type Pending = {
  key: string;
  rect: DOMRect;
  wrap: HTMLDivElement;
  backdrop: HTMLDivElement;
  timer: number;
  done: boolean;
};
let pending: Pending | null = null;

function finishPending(p: Pending, fadeMs = 160) {
  if (p.done) return;
  p.done = true;
  window.clearTimeout(p.timer);
  if (pending === p) pending = null;
  const anims = [
    p.wrap.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fadeMs, easing: "ease-out", fill: "forwards" }),
    p.backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fadeMs, easing: "ease-out", fill: "forwards" }),
  ];
  void Promise.allSettled(anims.map((a) => a.finished)).then(() => {
    p.wrap.remove();
    p.backdrop.remove();
  });
}

/** 点卡时调用：把封面元素克隆到固定层原位，等待详情封面出现。 */
export function capturePosterTransition(el: HTMLElement | null, key: string) {
  if (!el || reducedMotion()) return;
  const rect = el.getBoundingClientRect();
  if (rect.width < 24 || rect.height < 24) return;
  if (pending) finishPending(pending, 0);
  const backdrop = document.createElement("div");
  backdrop.className = "poster-fx-backdrop";
  const wrap = document.createElement("div");
  wrap.className = "poster-fx-wrap";
  wrap.style.left = `${rect.left}px`;
  wrap.style.top = `${rect.top}px`;
  wrap.style.width = `${rect.width}px`;
  wrap.style.height = `${rect.height}px`;
  const clone = cleanClone(el);
  clone.style.width = "100%";
  clone.style.height = "100%";
  wrap.appendChild(clone);
  document.body.append(backdrop, wrap);
  backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out", fill: "forwards" });
  const p: Pending = {
    key, rect, wrap, backdrop, done: false,
    timer: window.setTimeout(() => finishPending(p), 900),
  };
  pending = p;
}

/** 详情页封面挂这个 ref；ready 后若有同 key 的待飞克隆，FLIP 到它身上。 */
export function usePosterTransitionTarget(key: string, ready: boolean) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!ready || !ref.current || !pending || pending.key !== key || pending.done) return;
    const p = pending;
    const target = ref.current;
    const to = target.getBoundingClientRect();
    if (to.width < 24) { finishPending(p); return; }
    pending = null;
    p.done = true;
    window.clearTimeout(p.timer);
    target.style.opacity = "0";
    const dx = to.left - p.rect.left;
    const dy = to.top - p.rect.top;
    const sx = to.width / p.rect.width;
    const sy = to.height / p.rect.height;
    const fly = p.wrap.animate(
      [
        { transform: "translate(0,0) scale(1,1)", opacity: 1 },
        { transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})`, opacity: 1, offset: 0.82 },
        { transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})`, opacity: 0 },
      ],
      { duration: 340, easing: "cubic-bezier(.22,.9,.26,1)", fill: "forwards" },
    );
    p.backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: "ease-out", fill: "forwards" });
    void fly.finished.catch(() => {}).then(() => {
      target.style.opacity = "";
      p.wrap.remove();
      p.backdrop.remove();
    });
  }, [key, ready]);
  return ref;
}

/* ================= 长按浮起菜单 ================= */

export type PosterMenuState = {
  title: string;
  subtitle?: string;
  sourceEl: HTMLElement;
  favorited: boolean;
};

export function PosterLongPressMenu({ state, onClose, onToggleFavorite, onOpenDetail }: {
  state: PosterMenuState | null;
  onClose: () => void;
  onToggleFavorite: () => void;
  onOpenDetail: (el: HTMLElement) => void;
}) {
  const previewRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!state) return;
    const host = previewRef.current;
    if (host) {
      host.replaceChildren(cleanClone(state.sourceEl));
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, onClose]);
  if (!state) return null;
  return createPortal(
    <div className="poster-menu-backdrop" role="presentation" onClick={onClose}>
      <div
        className="poster-menu"
        role="menu"
        aria-label={state.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div ref={previewRef} className="poster-menu-preview" aria-hidden="true" />
        <div className="poster-menu-title">{state.title}</div>
        {state.subtitle ? <div className="poster-menu-sub">{state.subtitle}</div> : null}
        <div className="poster-menu-actions">
          <button
            type="button"
            role="menuitem"
            className="poster-menu-action"
            onClick={() => { onToggleFavorite(); onClose(); }}
          >
            {state.favorited ? <IStarF size={19} className="hg-gold" /> : <IStar size={19} />}
            <span>{state.favorited ? tr("account.unfavorite") : tr("common.favorite")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="poster-menu-action"
            onClick={() => onOpenDetail(state.sourceEl)}
          >
            <IBook size={19} />
            <span>{tr("common.viewDetails")}</span>
            <IChevR size={15} className="poster-menu-chev" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
