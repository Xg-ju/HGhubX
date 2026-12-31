/* 系统默认封面：无封面书/漫画的统一占位，全局共用这一个组件。
   24 张同一版式（渐变底 + 细线边框 + 中央线条图案 + 底部装饰），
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
  { top: "#7f383e", bottom: "#a65552", accent: "#f6e3d3", text: "#fdf3e7", dark: true }, // 灯笼
  { top: "#385841", bottom: "#5f8965", accent: "#e6f0d8", text: "#f4f9e8", dark: true }, // 竹
  { top: "#495c7c", bottom: "#7e95b7", accent: "#e8eef6", text: "#f6f9fd", dark: true }, // 雪花
  { top: "#966d39", bottom: "#c49b5b", accent: "#f8ecd2", text: "#fdf6e3", dark: true }, // 帆船
  { top: "#30385f", bottom: "#555e95", accent: "#e2e4f6", text: "#f2f3fc", dark: true }, // 星轨
  { top: "#644372", bottom: "#936594", accent: "#f0e0ee", text: "#faf2fa", dark: true }, // 拱门
  { top: "#3e6471", bottom: "#67989f", accent: "#e0f0ee", text: "#f0faf8", dark: true }, // 桥
  { top: "#904a64", bottom: "#bb6f89", accent: "#f9e2e8", text: "#fdf0f3", dark: true }, // 玫瑰
  { top: "#584d37", bottom: "#887952", accent: "#f0e8d2", text: "#faf5e2", dark: true }, // 松
  { top: "#284064", bottom: "#476d9a", accent: "#dceaf6", text: "#eef6fc", dark: true }, // 鲸
  { top: "#a26030", bottom: "#cb8b4e", accent: "#faecd4", text: "#fdf6e6", dark: true }, // 羽毛
  { top: "#463e65", bottom: "#74679d", accent: "#e6e0f6", text: "#f4f1fc", dark: true }, // 钟楼
  { top: "#63869a", bottom: "#96bdcc", accent: "#eef6f8", text: "#f8fcfd", dark: true }, // 云雨
  { top: "#ae644b", bottom: "#d4936d", accent: "#fae8da", text: "#fdf3ea", dark: true }, // 伞
  { top: "#725841", bottom: "#a3825f", accent: "#f4e8d6", text: "#faf3e6", dark: true }, // 茶杯
  { top: "#4a7c63", bottom: "#77af8c", accent: "#e4f4e6", text: "#f2faf2", dark: true }, // 风车
  { top: "#9a5486", bottom: "#c781b3", accent: "#f9e4f2", text: "#fdf2f9", dark: true }, // 蝴蝶
  { top: "#384b73", bottom: "#5e7faa", accent: "#e2ecf8", text: "#f0f6fc", dark: true }, // 灯塔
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

    case 6: // 灯笼
      return (
        <g>
          <path d="M150 104 L150 128" {...s} />
          <rect x="128" y="128" width="44" height="12" rx="3" {...s} />
          <ellipse cx="150" cy="198" rx="56" ry="58" {...s} />
          <ellipse cx="150" cy="198" rx="34" ry="58" {...soft} />
          <ellipse cx="150" cy="198" rx="13" ry="58" {...soft} />
          <rect x="128" y="256" width="44" height="12" rx="3" {...s} />
          <path d="M134 268 L134 292 M150 268 L150 296 M166 268 L166 292" {...s} />
        </g>
      );
    case 7: // 竹
      return (
        <g>
          {[112, 150, 188].map((x, i) => (
            <g key={x}>
              <path d={`M${x} ${132 + (i % 2) * 22} L${x} 306`} {...s} />
              <path d={`M${x - 7} ${176 + (i % 2) * 22} L${x + 7} ${176 + (i % 2) * 22} M${x - 7} ${232 + (i % 2) * 14} L${x + 7} ${232 + (i % 2) * 14}`} {...soft} />
              <path d={`M${x} ${150 + (i % 2) * 20} q34 -14 58 -6 M${x} ${196 + (i % 2) * 16} q-32 -12 -54 -4 M${x} ${222 + (i % 2) * 10} q30 -10 50 -2`} {...soft} />
            </g>
          ))}
        </g>
      );
    case 8: // 雪花
      return (
        <g>
          {[0, 60, 120].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            const dx = Math.cos(rad) * 72; const dy = Math.sin(rad) * 72;
            return <path key={deg} d={`M${150 - dx} ${198 - dy} L${150 + dx} ${198 + dy}`} {...s} />;
          })}
          {[0, 60, 120, 180, 240, 300].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            const x = 150 + Math.cos(rad) * 52; const y = 198 + Math.sin(rad) * 52;
            const a1 = rad + 2.5; const a2 = rad - 2.5;
            return <path key={deg} d={`M${x + Math.cos(a1) * 20} ${y + Math.sin(a1) * 20} L${x} ${y} L${x + Math.cos(a2) * 20} ${y + Math.sin(a2) * 20}`} {...soft} />;
          })}
          <circle cx="150" cy="198" r="9" {...s} />
          <path d="M72 306 L228 306" {...soft} />
        </g>
      );
    case 9: // 帆船
      return (
        <g>
          <circle cx="216" cy="138" r="13" {...s} />
          <path d="M150 118 L150 252 M150 128 L204 238 L150 238 M150 152 L104 238 L150 238" {...s} />
          <path d="M82 256 L218 256 L196 282 L104 282 Z" {...s} />
          <path d="M76 300 q18 -10 37 0 t37 0 t37 0 t37 0" {...soft} />
        </g>
      );
    case 10: // 星轨
      return (
        <g>
          <circle cx="150" cy="204" r="24" {...s} />
          <circle cx="150" cy="204" r="4" fill={accent} stroke="none" />
          <ellipse cx="150" cy="204" rx="92" ry="34" transform="rotate(-18 150 204)" {...s} />
          <ellipse cx="150" cy="204" rx="92" ry="34" transform="rotate(22 150 204)" {...soft} />
          <path d="M228 146 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3 Z" fill={accent} stroke="none" />
          <path d="M72 248 l2.5 7 7 2.5 -7 2.5 -2.5 7 -2.5 -7 -7 -2.5 7 -2.5 Z" fill={accent} stroke="none" />
          <path d="M206 282 l2.5 7 7 2.5 -7 2.5 -2.5 7 -2.5 -7 -7 -2.5 7 -2.5 Z" fill={accent} stroke="none" />
        </g>
      );
    case 11: // 拱门
      return (
        <g>
          <path d="M84 306 L84 206 A66 66 0 0 1 216 206 L216 306" {...s} />
          <path d="M102 306 L102 212 A48 48 0 0 1 198 212 L198 306" {...soft} />
          <circle cx="150" cy="196" r="15" {...s} />
          <circle cx="150" cy="196" r="3.5" fill={accent} stroke="none" />
          <path d="M58 306 L242 306" {...s} />
        </g>
      );
    case 12: // 桥
      return (
        <g>
          <circle cx="150" cy="142" r="15" {...s} />
          <path d="M62 232 A96 62 0 0 1 238 232" {...s} />
          <path d="M62 232 L238 232" {...s} />
          {[96, 124, 150, 176, 204].map((x) => (
            <path key={x} d={`M${x} 232 L${x} ${232 - Math.round(52 * Math.sqrt(Math.max(0, 1 - ((x - 150) / 88) ** 2)))}`} {...soft} />
          ))}
          <path d="M70 268 q20 -11 40 0 t40 0 t40 0 t40 0 M84 294 q18 -10 36 0 t36 0 t36 0" {...soft} />
        </g>
      );
    case 13: // 玫瑰
      return (
        <g>
          <path d="M196 152 A52 52 0 1 0 196 236 A40 40 0 1 1 196 164 A27 27 0 1 0 196 218 A15 15 0 1 1 196 180" {...s} />
          <path d="M150 248 L150 308" {...s} />
          <path d="M150 282 q-36 2 -46 -26 M150 292 q36 2 46 -26" {...soft} />
        </g>
      );
    case 14: // 松
      return (
        <g>
          <circle cx="222" cy="150" r="12" {...s} />
          <path d="M150 118 L192 176 L108 176 Z" {...s} />
          <path d="M150 156 L212 226 L88 226 Z" {...s} />
          <path d="M150 198 L230 272 L70 272 Z" {...s} />
          <path d="M150 226 L150 306 M66 306 L234 306" {...s} />
        </g>
      );
    case 15: // 鲸
      return (
        <g>
          <circle cx="128" cy="138" r="6" {...soft} />
          <circle cx="150" cy="128" r="8" {...soft} />
          <circle cx="174" cy="140" r="5" {...soft} />
          <path d="M66 216 A96 74 0 0 1 224 186 L244 164 L240 214 A96 70 0 0 1 84 262" {...s} />
          <circle cx="104" cy="222" r="3.5" fill={accent} stroke="none" />
          <path d="M84 282 q66 26 132 0 M72 304 q20 -10 40 0 t40 0 t40 0" {...soft} />
        </g>
      );
    case 16: // 羽毛
      return (
        <g>
          <path d="M196 118 A78 104 0 1 0 196 300 A86 96 0 0 0 196 118 Z" {...s} />
          <path d="M104 316 L202 132" {...s} />
          {[0, 1, 2, 3, 4].map((i) => (
            <path key={i} d={`M${126 + i * 15} ${278 - i * 28} q-26 -2 -40 -16 M${140 + i * 14} ${258 - i * 27} q24 -8 34 -24`} {...soft} />
          ))}
        </g>
      );
    case 17: // 钟楼
      return (
        <g>
          <path d="M104 158 L150 116 L196 158 Z" {...s} />
          <rect x="116" y="158" width="68" height="148" {...s} />
          <circle cx="150" cy="198" r="19" {...s} />
          <path d="M150 198 L150 186 M150 198 L159 203" {...s} />
          <path d="M136 306 L136 278 A14 14 0 0 1 164 278 L164 306" {...soft} />
          <circle cx="76" cy="232" r="10" {...soft} />
          <circle cx="224" cy="232" r="10" {...soft} />
          <path d="M76 242 L76 306 M224 242 L224 306" {...soft} />
        </g>
      );
    case 18: // 云雨
      return (
        <g>
          <path d="M84 218 A34 30 0 0 1 104 160 A44 40 0 0 1 188 168 A32 28 0 0 1 218 218 Z" {...s} />
          {[104, 132, 160, 188].map((x) => (
            <path key={x} d={`M${x} 240 L${x - 12} 282 M${x + 6} 292 L${x - 2} 316`} {...soft} />
          ))}
        </g>
      );
    case 19: // 伞
      return (
        <g>
          <path d="M150 118 L150 132 M62 216 A88 78 0 0 1 238 216" {...s} />
          <path d="M62 216 L238 216" {...soft} />
          <path d="M104 216 A58 78 0 0 1 150 140 A58 78 0 0 1 196 216" {...soft} />
          <path d="M150 216 L150 292 A16 16 0 0 1 118 292" {...s} />
        </g>
      );
    case 20: // 茶杯
      return (
        <g>
          <path d="M118 150 q8 -16 0 -30 M150 150 q8 -16 0 -30 M182 150 q8 -16 0 -30" {...soft} />
          <path d="M84 196 L216 196 A66 48 0 0 1 84 196 Z" {...s} />
          <path d="M216 202 A24 20 0 1 1 208 238" {...s} />
          <path d="M70 272 L230 272 M92 288 L208 288" {...soft} />
        </g>
      );
    case 21: // 风车
      return (
        <g>
          {[45, 135, 225, 315].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            const x = 150 + Math.cos(rad) * 66; const y = 178 + Math.sin(rad) * 66;
            const px = Math.cos(rad + Math.PI / 2) * 15; const py = Math.sin(rad + Math.PI / 2) * 15;
            return <path key={deg} d={`M150 178 L${x + px} ${y + py} L${x - px} ${y - py} Z`} {...s} />;
          })}
          <circle cx="150" cy="178" r="8" {...s} />
          <path d="M132 306 L144 196 M168 306 L156 196 M124 306 L176 306 M64 306 L236 306" {...s} />
        </g>
      );
    case 22: // 蝴蝶
      return (
        <g>
          <path d="M150 150 L150 292" {...s} />
          <circle cx="150" cy="140" r="7" {...s} />
          <path d="M146 134 q-16 -18 -32 -14 M154 134 q16 -18 32 -14" {...soft} />
          <circle cx="104" cy="186" r="34" {...s} />
          <circle cx="196" cy="186" r="34" {...s} />
          <circle cx="108" cy="252" r="27" {...s} />
          <circle cx="192" cy="252" r="27" {...s} />
        </g>
      );
    case 23: // 灯塔
      return (
        <g>
          <path d="M122 148 L150 122 L178 148 Z" {...s} />
          <rect x="132" y="148" width="36" height="24" {...s} />
          <circle cx="150" cy="160" r="7" fill={accent} stroke="none" />
          <path d="M132 156 L76 132 L76 186 L132 168 M168 156 L224 132 L224 186 L168 168" {...soft} />
          <path d="M136 172 L128 292 L172 292 L164 172 M133 212 L167 212 M131 252 L169 252" {...s} />
          <path d="M70 308 q20 -10 40 0 t40 0 t40 0" {...soft} />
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

/** 系统封面主题色（详情页氛围光用），与封面本身同一张配色。 */
export function coverThemeColorForTitle(title: string): string {
  return VARIANTS[coverVariantForTitle(title)].bottom;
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
