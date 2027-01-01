/* 长按浮起菜单（漫画/小说共用）。海报放大转场已按用户要求移除，
   点卡直接进详情；长按菜单保留，预览克隆真实封面 DOM。 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { tr } from "../i18n";
import { registerOverlayBack } from "../lib/back";
import { IBook, IChevR, IStar, IStarF } from "./icons";
import "./poster-fx.css";

function cleanClone(el: HTMLElement): HTMLElement {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.removeAttribute("id");
  clone.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  clone.querySelectorAll(
    ".ios-poster-badge,.ios-poster-badges,.ios-score-badge,.ios-poster-progress,.ios-poster-watchbar,.ios-poster-play,.ios-poster-select,.category-hero-score",
  ).forEach((n) => n.remove());
  clone.classList.add("poster-fx-clone");
  clone.setAttribute("aria-hidden", "true");
  return clone;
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
  onOpenDetail: () => void;
}) {
  const previewRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!state) return;
    const host = previewRef.current;
    if (host) {
      host.replaceChildren(cleanClone(state.sourceEl));
    }
    const removeBack = registerOverlayBack(() => { onClose(); return true; });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { removeBack(); window.removeEventListener("keydown", onKey); };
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
            onClick={onOpenDetail}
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
