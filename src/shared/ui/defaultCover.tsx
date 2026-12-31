/* 系统默认封面：无封面书/漫画的统一占位，全局共用这一个组件。
   6 张同一版式（渐变底 + 细线边框 + 中央线条图案 + 底部装饰），
   按书名哈希取模轮换，同一本书在所有页面都是同一张。
   书名印顶部、作者名印底部；长书名分行/缩小/截断规则见 splitTitle。 */

import { useSyncExternalStore } from "react";

/* 「统一系统封面」开关：默认开。开=小说全部用系统封面；
   关=恢复源站封面图，无图/加载失败仍用系统封面兜底。
   全局单例 + 订阅，切换后所有页面封面立即刷新。 */
const SYSTEM_COVER_KEY = "hghubx_novel_system_cover_v1";
let systemCoverOn: boolean | null = null;
const systemCoverListeners = new Set<() => void>();
export function novelSystemCoverOn(): boolean {
  if (systemCoverOn === null) {
    try { systemCoverOn = localStorage.getItem(SYSTEM_COVER_KEY) !== "0"; }
    catch { systemCoverOn = true; }
  }
  return systemCoverOn;
}
export function setNovelSystemCover(on: boolean) {
  systemCoverOn = on;
  try { localStorage.setItem(SYSTEM_COVER_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  systemCoverListeners.forEach((fn) => fn());
}
export function useNovelSystemCover(): boolean {
  return useSyncExternalStore(
    (fn) => { systemCoverListeners.add(fn); return () => { systemCoverListeners.delete(fn); }; },
    novelSystemCoverOn,
    () => true,
  );
}

type Variant = { top: string; bottom: string; accent: string; text: string; dark: boolean };

const VARIANTS: Variant[] = [
  { top: "#182642", bottom: "#344e74", accent: "#e8dcbe", text: "#faf6e6", dark: true }, // 月
  { top: "#f6eee0", bottom: "#e8d6bc", accent: "#927048", text: "#4a3622", dark: false }, // 书
  { top: "#4a6658", bottom: "#7e9880", accent: "#f0eed6", text: "#faf8e8", dark: true }, // 山
  { top: "#3e2c56", bottom: "#704c7a", accent: "#eedce6", text: "#faf0f6", dark: true }, // 花
  { top: "#96523e", bottom: "#c47c5c", accent: "#faeed6", text: "#fff8ec", dark: true }, // 浪
  { top: "#1c4a52", bottom: "#3a7a80", accent: "#e2f0e8", text: "#f0faf6", dark: true }, // 钥匙
];

function hashTitle(title: string): number {
  let h = 0x811c9dc5;
  for (const ch of title.trim()) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193);
  }
  return Math.abs(h);
}

const CLOSE_PUNCT = "，。！？、；：）】」』…·,.!?;:)";
const OPEN_PUNCT = "（【「『(";

/* ≤6 字一行；7–12 两行；13–18 三行；>18 截断加省略号。
   每行字数均分，标点不落在行首/行尾的怪位置。 */
export function splitCoverTitle(raw: string): string[] {
  let chars = Array.from(raw.trim());
  if (chars.length === 0) chars = ["·"];
  if (chars.length > 18) chars = [...chars.slice(0, 17), "…"];
  const lineCount = chars.length <= 6 ? 1 : chars.length <= 12 ? 2 : 3;
  const per = Math.ceil(chars.length / lineCount);
  const lines: string[][] = [];
  for (let i = 0; i < chars.length; i += per) lines.push(chars.slice(i, i + per));
  for (let i = 1; i < lines.length; i++) {
    while (lines[i].length > 1 && CLOSE_PUNCT.includes(lines[i][0])) {
      lines[i - 1].push(lines[i].shift() as string);
    }
    while (lines[i - 1].length > 1 && OPEN_PUNCT.includes(lines[i - 1][lines[i - 1].length - 1])) {
      lines[i].unshift(lines[i - 1].pop() as string);
    }
  }
  return lines.map((l) => l.join(""));
}

function Motif({ variant, accent }: { variant: number; accent: string }) {
  const s = { fill: "none", stroke: accent, strokeWidth: 2.2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const soft = { ...s, opacity: 0.55, strokeWidth: 1.8 };
  switch (variant) {
    case 0: // 月
      return (
        <g>
          <path d="M168 128 A52 52 0 1 0 168 232 A66 66 0 1 1 168 128 Z" {...s} />
          <path d="M206 138 l3.5 9 9 3.5 -9 3.5 -3.5 9 -3.5 -9 -9 -3.5 9 -3.5 Z" fill={accent} stroke="none" />
          <path d="M92 262 q58 20 116 0" {...soft} />
          <path d="M104 280 q46 16 92 0" {...soft} />
          <path d="M116 297 q34 12 68 0" {...soft} />
        </g>
      );
    case 1: // 书
      return (
        <g>
          <circle cx="150" cy="140" r="17" {...s} />
          <circle cx="150" cy="140" r="3" fill={accent} stroke="none" />
          <path d="M150 196 L72 168 L72 262 L150 290 Z" {...s} />
          <path d="M150 196 L228 168 L228 262 L150 290 Z" {...s} />
          <path d="M150 196 L150 290" {...s} />
          <path d="M92 196 L132 208 M92 218 L132 230 M92 240 L132 252" {...soft} />
          <path d="M208 196 L168 208 M208 218 L168 230 M208 240 L168 252" {...soft} />
        </g>
      );
    case 2: // 山
      return (
        <g>
          <circle cx="150" cy="150" r="26" {...s} />
          <path d="M84 138 q12 -10 24 0 M192 138 q12 -10 24 0" {...s} />
          <path d="M52 282 L126 190 L168 240 L202 202 L250 282" {...s} />
          <path d="M52 302 L250 302" {...soft} />
        </g>
      );
    case 3: // 花
      return (
        <g>
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            return <circle key={deg} cx={150 + Math.cos(rad) * 40} cy={196 + Math.sin(rad) * 40} r="29" {...s} strokeWidth={2} />;
          })}
          <circle cx="150" cy="196" r="16" {...s} />
          <circle cx="150" cy="196" r="4" fill={accent} stroke="none" />
          <path d="M150 262 L150 310" {...s} />
          <path d="M150 288 q34 -4 44 -30 M150 298 q-34 -4 -44 -30" {...soft} />
        </g>
      );
    case 4: // 浪
      return (
        <g>
          <path d="M88 206 A62 62 0 0 1 212 206 Z" {...s} />
          {[232, 258, 284, 310].map((y, i) => (
            <path key={y} d={`M62 ${y} q22 -14 44 0 t44 0 t44 0 t44 0`} {...(i % 2 ? soft : s)} />
          ))}
        </g>
      );
    default: // 钥匙
      return (
        <g>
          <rect x="92" y="118" width="116" height="196" rx="58" {...s} />
          <rect x="108" y="134" width="84" height="180" rx="42" {...soft} />
          <circle cx="150" cy="206" r="17" {...s} />
          <path d="M150 223 L150 278 M150 256 L168 256 M150 278 L168 278" {...s} />
        </g>
      );
  }
}

export function coverVariantForTitle(title: string): number {
  return hashTitle(title) % VARIANTS.length;
}

/* 列表相邻不撞图：与前一本同图则顺延一张。只影响列表渲染，
   详情/收藏/历史仍用书名哈希原图（被顺延的那本在列表与详情
   可能差一张，这是相邻不撞与全局一致不可兼得的取舍）。 */
export function adjacentCoverVariants(titles: readonly string[]): number[] {
  const out: number[] = [];
  for (const title of titles) {
    let v = coverVariantForTitle(title);
    if (out.length > 0 && v === out[out.length - 1]) v = (v + 1) % VARIANTS.length;
    out.push(v);
  }
  return out;
}

export function DefaultCover({ title, author, variant }: { title: string; author?: string; variant?: number }) {
  const variantIndex = variant !== undefined ? ((variant % VARIANTS.length) + VARIANTS.length) % VARIANTS.length : coverVariantForTitle(title);
  const v = VARIANTS[variantIndex];
  const lines = splitCoverTitle(title);
  const cleanAuthor = author?.trim() ? Array.from(author.trim()).slice(0, 12).join("") : "";
  return (
    <div
      className={`ios-default-cover${v.dark ? " is-dark" : " is-light"}${lines.length >= 3 ? " is-long-title" : ""}`}
      role="img"
      aria-label={title}
      style={{
        background: `radial-gradient(ellipse 90% 55% at 50% 42%, ${v.accent}2e, transparent 70%), linear-gradient(180deg, ${v.top}, ${v.bottom})`,
        color: v.text,
        ["--dc-accent" as string]: v.accent,
      }}
    >
      <svg className="ios-default-cover-art" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <rect x="13" y="13" width="274" height="374" rx="10" fill="none" stroke={v.accent} strokeWidth="1.4" opacity="0.85" />
        <rect x="19" y="19" width="262" height="362" rx="8" fill="none" stroke={v.accent} strokeWidth="0.7" opacity="0.6" />
        {[[13, 13], [287, 13], [13, 387], [287, 387]].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="2.4" fill={v.accent} />
        ))}
        <g className="ios-default-cover-motif">
          <Motif variant={variantIndex} accent={v.accent} />
        </g>
        <g stroke={v.accent} strokeWidth="1.4" opacity="0.9">
          <path d="M104 344 L138 344 M162 344 L196 344" />
          <path d="M150 337 l7 7 -7 7 -7 -7 Z" fill="none" />
        </g>
        <circle cx="88" cy="344" r="2" fill={v.accent} />
        <circle cx="212" cy="344" r="2" fill={v.accent} />
      </svg>
      <div className={`ios-default-cover-title lines-${lines.length}`}>
        {lines.map((line, i) => (
          <span key={i}>{line}</span>
        ))}
      </div>
      {cleanAuthor && <div className="ios-default-cover-author">{cleanAuthor}</div>}
    </div>
  );
}
