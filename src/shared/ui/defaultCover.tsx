/* 系统默认封面：无封面书/漫画的统一占位，全局共用这一个组件。
   24 张同一版式（渐变底 + 细线边框 + 中央线条图案 + 底部装饰），
   按书名哈希取模轮换，同一本书在所有页面都是同一张。
   书名印顶部、作者名印底部；长书名分行/缩小/截断规则见 splitTitle。 */

import { memo, useSyncExternalStore } from "react";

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


/* 封面风格：旧版线条（默认）/清新插画/复古书皮/极简高级，
   入口在小说源管理「统一系统封面」开关旁，切换全局立即刷新。 */
export type NovelCoverStyle = "classic" | "fresh" | "vintage" | "minimal";
export const NOVEL_COVER_STYLES: NovelCoverStyle[] = ["classic", "fresh", "vintage", "minimal"];
const COVER_STYLE_KEY = "hghubx_novel_cover_style_v1";
let coverStyle: NovelCoverStyle | null = null;
const coverStyleListeners = new Set<() => void>();
export function novelCoverStyle(): NovelCoverStyle {
  if (coverStyle === null) {
    try {
      const raw = localStorage.getItem(COVER_STYLE_KEY);
      coverStyle = NOVEL_COVER_STYLES.includes(raw as NovelCoverStyle) ? (raw as NovelCoverStyle) : "classic";
    } catch { coverStyle = "classic"; }
  }
  return coverStyle;
}
export function setNovelCoverStyle(style: NovelCoverStyle) {
  coverStyle = style;
  try { localStorage.setItem(COVER_STYLE_KEY, style); } catch { /* ignore */ }
  coverStyleListeners.forEach((fn) => fn());
}
export function useNovelCoverStyle(): NovelCoverStyle {
  return useSyncExternalStore(
    (fn) => { coverStyleListeners.add(fn); return () => { coverStyleListeners.delete(fn); }; },
    novelCoverStyle,
    () => "classic" as NovelCoverStyle,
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


/* 清新插画：浅色天空 + 太阳云朵飞鸟 + 三层山丘，24 组配色轮换。 */
const FRESH: { sky: [string, string]; hills: [string, string, string]; sun: string; text: string }[] = [
  { sky: ["#bfe3f2", "#e8f6fb"], hills: ["#a8d5a2", "#7cb87e", "#4e8f5e"], sun: "#ffd97a", text: "#2c4a3e" },
  { sky: ["#fde8d8", "#fff6ec"], hills: ["#f2c9a4", "#e0a878", "#b97e52"], sun: "#ffb36b", text: "#5c3a26" },
  { sky: ["#d8ecfa", "#f2faff"], hills: ["#a9cfe8", "#7fb0d4", "#4f83ad"], sun: "#ffe9a3", text: "#2e4a63" },
  { sky: ["#e6f4dc", "#f8fdf2"], hills: ["#bcd9a0", "#93bf74", "#648f4c"], sun: "#ffdf8a", text: "#3c5230" },
  { sky: ["#fbe3ec", "#fff4f8"], hills: ["#f0b8cc", "#dd8cae", "#b45f85"], sun: "#ffd3a1", text: "#63344a" },
  { sky: ["#e2e0f7", "#f6f5ff"], hills: ["#bdb9e6", "#9891d4", "#6c64ad"], sun: "#ffe6b0", text: "#403a66" },
  { sky: ["#d9f2ec", "#f2fbf8"], hills: ["#a5d8c8", "#77bda6", "#4a8f78"], sun: "#ffe39a", text: "#2c5245" },
  { sky: ["#fdf0d5", "#fffaf0"], hills: ["#eed9a8", "#dcbc7d", "#b08d4e"], sun: "#ffc46b", text: "#5e4a26" },
  { sky: ["#cfe8f7", "#eef8fd"], hills: ["#9fd0c0", "#6fb098", "#46806a"], sun: "#ffd97a", text: "#2c4a42" },
  { sky: ["#fde2d0", "#fff5ec"], hills: ["#f4bfa0", "#e3966f", "#b96a44"], sun: "#ffb36b", text: "#613a28" },
  { sky: ["#e0f0e2", "#f6fbf4"], hills: ["#aed2ae", "#84b384", "#56845a"], sun: "#ffe9a3", text: "#33503a" },
  { sky: ["#dbe9fb", "#f4f9ff"], hills: ["#aecdf0", "#82aede", "#5583b8"], sun: "#ffdf8a", text: "#30496b" },
  { sky: ["#fbe9e2", "#fff7f2"], hills: ["#f2c4b2", "#e09c82", "#b06a52"], sun: "#ffc98f", text: "#5f3d30" },
  { sky: ["#dcf3f0", "#f4fcfa"], hills: ["#a8ddd4", "#7cc2b4", "#4e9182"], sun: "#ffe39a", text: "#2e554d" },
  { sky: ["#efe6fa", "#faf6ff"], hills: ["#cdb4ea", "#ab8ad6", "#7d5cad"], sun: "#ffd9a3", text: "#4a3866" },
  { sky: ["#e8f3d8", "#fbfdf4"], hills: ["#c4dc9e", "#9ec272", "#6f9448"], sun: "#ffd97a", text: "#42542c" },
  { sky: ["#d6ecf9", "#f0f9fe"], hills: ["#a2cbe8", "#74a8d2", "#4a7cab"], sun: "#ffe9a3", text: "#2e4c68" },
  { sky: ["#fce8dd", "#fff7f0"], hills: ["#f0c8ac", "#dda07c", "#b0734e"], sun: "#ffb36b", text: "#5e4028" },
  { sky: ["#dff2e4", "#f5fbf6"], hills: ["#aed8ba", "#82ba94", "#548c66"], sun: "#ffdf8a", text: "#31523e" },
  { sky: ["#e6e2f5", "#f8f6fe"], hills: ["#beb4e2", "#9a8ccc", "#6e5fa6"], sun: "#ffe6b0", text: "#423a63" },
  { sky: ["#fdeeda", "#fffaf2"], hills: ["#f2d2a2", "#e2b478", "#b5854a"], sun: "#ffc46b", text: "#5c4726" },
  { sky: ["#d9f0f7", "#f2fafd"], hills: ["#a6d4e2", "#7ab4c6", "#4c879c"], sun: "#ffd97a", text: "#2c4e5c" },
  { sky: ["#fbe4e8", "#fff5f7"], hills: ["#f0b6c2", "#de8a9c", "#b25a6e"], sun: "#ffd3a1", text: "#63323e" },
  { sky: ["#e4f2da", "#f9fdf3"], hills: ["#b8daa2", "#90be72", "#628c46"], sun: "#ffe39a", text: "#3a502c" },
];

/* 复古书皮：布面底（提亮版，不沉暗）+ 烫金框线徽记，24 组布色。 */
const VINTAGE: { cloth: [string, string]; gold: string; text: string }[] = [
  { cloth: ["#7a4a52", "#96606a"], gold: "#e3c07f", text: "#f7ead2" },
  { cloth: ["#4a5d7a", "#63789a"], gold: "#e0c184", text: "#f2ecd8" },
  { cloth: ["#4f6b58", "#688a72"], gold: "#e6c98c", text: "#f4efda" },
  { cloth: ["#7a5a3e", "#987450"], gold: "#eccf92", text: "#faf0d8" },
  { cloth: ["#5d4a72", "#776192"], gold: "#e2c48a", text: "#f4ecd9" },
  { cloth: ["#7c463c", "#9a5c4e"], gold: "#e8c78c", text: "#f9ecd4" },
  { cloth: ["#3f6468", "#568086"], gold: "#dec184", text: "#eef2dc" },
  { cloth: ["#6b4a5e", "#876278"], gold: "#e4c28a", text: "#f7ecda" },
  { cloth: ["#54603e", "#6e7c52"], gold: "#e8cb90", text: "#f6f0d8" },
  { cloth: ["#74503a", "#92684a"], gold: "#eecf92", text: "#faf0d8" },
  { cloth: ["#44597c", "#5c739c"], gold: "#e0c184", text: "#f2ecd8" },
  { cloth: ["#7c5468", "#9a6c84"], gold: "#e6c48e", text: "#f8ecdc" },
  { cloth: ["#4a6a6e", "#62888c"], gold: "#e2c68a", text: "#f0f2dc" },
  { cloth: ["#6e5240", "#8a6a54"], gold: "#eccf92", text: "#faf0d8" },
  { cloth: ["#584a78", "#726296"], gold: "#e2c48a", text: "#f4ecd9" },
  { cloth: ["#7a4e44", "#986456"], gold: "#e8c78c", text: "#f9ecd4" },
  { cloth: ["#486a54", "#60886e"], gold: "#e6c98c", text: "#f4efda" },
  { cloth: ["#6a5a3a", "#86744c"], gold: "#eed294", text: "#faf2da" },
  { cloth: ["#4e5a7c", "#66749c"], gold: "#e0c184", text: "#f2ecd8" },
  { cloth: ["#7c5a4a", "#9a7260"], gold: "#eacb8e", text: "#f9eeda" },
  { cloth: ["#54684a", "#6e8462"], gold: "#e8cb90", text: "#f6f0d8" },
  { cloth: ["#644a6e", "#7e628a"], gold: "#e2c48a", text: "#f4ecd9" },
  { cloth: ["#3e5e6a", "#547a88"], gold: "#dec184", text: "#eef2dc" },
  { cloth: ["#7a5c52", "#987468"], gold: "#e8c78c", text: "#f9ecd4" },
];

/* 极简高级：米白/墨黑/浅色底大留白 + 一个几何色块 + 编号，24 组。 */
const MINIMAL: { bg: string; ink: string; accent: string; dark: boolean }[] = [
  { bg: "#f4efe6", ink: "#2b2620", accent: "#c0563b", dark: false },
  { bg: "#23201d", ink: "#f2ede2", accent: "#d8a24a", dark: true },
  { bg: "#eef0ea", ink: "#2e332c", accent: "#5f7d5a", dark: false },
  { bg: "#f6f1e7", ink: "#33302a", accent: "#3e5c76", dark: false },
  { bg: "#2a2d33", ink: "#eef0f2", accent: "#c9d4e2", dark: true },
  { bg: "#f3ecec", ink: "#382c2e", accent: "#a65a6e", dark: false },
  { bg: "#ecefe9", ink: "#2c332e", accent: "#7d9b76", dark: false },
  { bg: "#f7f3ea", ink: "#2b2620", accent: "#b98a3e", dark: false },
  { bg: "#26221f", ink: "#f4eee0", accent: "#c0563b", dark: true },
  { bg: "#eef2f4", ink: "#2c363c", accent: "#4a7d94", dark: false },
  { bg: "#f4efe6", ink: "#2b2620", accent: "#6b5b95", dark: false },
  { bg: "#2e2a26", ink: "#f2ede2", accent: "#a8b89a", dark: true },
  { bg: "#f1ede3", ink: "#332e26", accent: "#8a6d4b", dark: false },
  { bg: "#e9efe9", ink: "#2c3830", accent: "#3e6b5c", dark: false },
  { bg: "#f6f0ea", ink: "#382e28", accent: "#c07a4a", dark: false },
  { bg: "#24262b", ink: "#eceef2", accent: "#8fa3c4", dark: true },
  { bg: "#f4f1e8", ink: "#2e2a24", accent: "#94524a", dark: false },
  { bg: "#edf0e6", ink: "#31362a", accent: "#7d8c4e", dark: false },
  { bg: "#f2ecec", ink: "#362c30", accent: "#7a5c7e", dark: false },
  { bg: "#28241f", ink: "#f4eee0", accent: "#d8a24a", dark: true },
  { bg: "#eff2ee", ink: "#2c3632", accent: "#4a7d72", dark: false },
  { bg: "#f5efe4", ink: "#33291e", accent: "#b06a3b", dark: false },
  { bg: "#eef0f4", ink: "#2c3038", accent: "#5a6b94", dark: false },
  { bg: "#2b2622", ink: "#f2ede2", accent: "#c48a6e", dark: true },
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

export const DefaultCover = memo(function DefaultCover({ title, author, variant }: { title: string; author?: string; variant?: number }) {
  const style = useNovelCoverStyle();
  const variantIndex = variant !== undefined ? ((variant % VARIANTS.length) + VARIANTS.length) % VARIANTS.length : coverVariantForTitle(title);
  const v = VARIANTS[variantIndex];
  const lines = splitCoverTitle(title);
  const cleanAuthor = author?.trim() ? Array.from(author.trim()).slice(0, 12).join("") : "";
  const fresh = FRESH[variantIndex];
  const vintage = VINTAGE[variantIndex];
  const minimal = MINIMAL[variantIndex];
  const dark = style === "fresh" ? false : style === "vintage" ? true : style === "minimal" ? minimal.dark : v.dark;
  const background =
    style === "fresh" ? `linear-gradient(180deg, ${fresh.sky[0]}, ${fresh.sky[1]} 62%)`
    : style === "vintage" ? `radial-gradient(ellipse 95% 60% at 50% 40%, ${vintage.gold}26, transparent 70%), linear-gradient(180deg, ${vintage.cloth[0]}, ${vintage.cloth[1]})`
    : style === "minimal" ? minimal.bg
    : `radial-gradient(ellipse 90% 55% at 50% 42%, ${v.accent}2e, transparent 70%), linear-gradient(180deg, ${v.top}, ${v.bottom})`;
  const color = style === "fresh" ? fresh.text : style === "vintage" ? vintage.text : style === "minimal" ? minimal.ink : v.text;
  const accent = style === "fresh" ? fresh.hills[2] : style === "vintage" ? vintage.gold : style === "minimal" ? minimal.accent : v.accent;
  return (
    <div
      className={`ios-default-cover style-${style}${dark ? " is-dark" : " is-light"}${lines.length >= 3 ? " is-long-title" : ""}`}
      role="img"
      aria-label={title}
      style={{ background, color, ["--dc-accent" as string]: accent }}
    >
      <svg className="ios-default-cover-art" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        {style === "classic" && (
          <>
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
          </>
        )}
        {style === "fresh" && (
          <>
            <circle cx={218 + (variantIndex % 3) * 14} cy={104 + (variantIndex % 4) * 12} r="30" fill={fresh.sun} opacity="0.92" />
            <g fill="#ffffff" opacity="0.85">
              <ellipse cx="72" cy="128" rx="42" ry="15" />
              <ellipse cx="102" cy="116" rx="30" ry="13" />
              <ellipse cx="196" cy="168" rx="36" ry="12" opacity="0.7" />
            </g>
            <g fill="none" stroke={fresh.text} strokeWidth="2.4" strokeLinecap="round" opacity="0.55">
              <path d="M118 158 q8 -8 16 0 q8 -8 16 0" />
              <path d="M158 182 q6 -6 12 0 q6 -6 12 0" />
            </g>
            <path d="M0 272 Q80 216 160 258 T300 244 L300 400 L0 400 Z" fill={fresh.hills[0]} />
            <path d="M0 312 Q90 262 180 300 T300 292 L300 400 L0 400 Z" fill={fresh.hills[1]} />
            <path d="M0 352 Q100 312 200 342 T300 338 L300 400 L0 400 Z" fill={fresh.hills[2]} />
            <g fill={fresh.hills[2]}>
              {[36, 84, 238].map((x, i) => (
                <g key={x}>
                  <path d={`M${x} ${300 + i * 18} l13 -30 l13 30 Z`} opacity="0.85" />
                  <rect x={x + 10} y={300 + i * 18} width="6" height="12" />
                </g>
              ))}
              <circle cx="140" cy="330" r="13" opacity="0.8" />
              <rect x="137" y="338" width="6" height="14" />
            </g>
          </>
        )}
        {style === "vintage" && (
          <>
            <rect x="0" y="0" width="17" height="400" fill="#000000" opacity="0.22" />
            <rect x="17" y="0" width="2" height="400" fill={vintage.gold} opacity="0.5" />
            <rect x="30" y="16" width="254" height="368" fill="none" stroke={vintage.gold} strokeWidth="1.8" opacity="0.95" />
            <rect x="37" y="23" width="240" height="354" fill="none" stroke={vintage.gold} strokeWidth="0.8" opacity="0.7" />
            {[[30, 16], [284, 16], [30, 384], [284, 384]].map(([x, y]) => (
              <path key={`${x}-${y}`} d={`M${x} ${y - 6} l6 6 l-6 6 l-6 -6 Z`} fill={vintage.gold} />
            ))}
            <g className="ios-default-cover-motif" transform="translate(8 6)">
              <Motif variant={variantIndex} accent={vintage.gold} />
            </g>
            <g stroke={vintage.gold} strokeWidth="1.4" opacity="0.9">
              <path d="M112 352 L146 352 M170 352 L204 352" />
              <path d="M158 345 l7 7 -7 7 -7 -7 Z" fill="none" />
            </g>
          </>
        )}
        {style === "minimal" && (
          <>
            {variantIndex % 4 === 0 && <circle cx="224" cy="292" r="52" fill={minimal.accent} />}
            {variantIndex % 4 === 1 && <rect x="178" y="242" width="92" height="92" fill={minimal.accent} />}
            {variantIndex % 4 === 2 && <path d="M224 238 L276 330 L172 330 Z" fill={minimal.accent} />}
            {variantIndex % 4 === 3 && <circle cx="224" cy="292" r="48" fill="none" stroke={minimal.accent} strokeWidth="13" />}
            <path d="M30 356 L118 356" stroke={minimal.accent} strokeWidth="2.4" />
            <text x="262" y="58" textAnchor="end" fontSize="17" letterSpacing="3" fill={minimal.accent} fontFamily="Georgia, serif">
              {String(variantIndex + 1).padStart(2, "0")}
            </text>
          </>
        )}
      </svg>
      <div className={`ios-default-cover-title lines-${lines.length}`}>
        {lines.map((line, i) => (
          <span key={i}>{line}</span>
        ))}
      </div>
      {cleanAuthor && <div className="ios-default-cover-author">{cleanAuthor}</div>}
    </div>
  );
});
