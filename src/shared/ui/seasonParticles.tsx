/* 季节粒子。
 * 粒子：全页面背景淡淡飘（冬雪/春花瓣/夏星点/秋叶），默认开，
 * 设置「外观与通用」可关；阅读器/播放页与弹窗打开时由 App 停掉；
 * 画布 fixed 盖在页面之上、弹窗（z260）之下，不挡点击，页面不可见即停。
 * 流畅度（2027-01-01 真机反馈卡）：30fps 上限、画布按 CSS 像素 1:1
 * （粒子是柔光点，不需要视网膜分辨率）、滚动期间冻结最后一帧停绘，
 * 免得全屏画布重绘与玻璃底栏 backdrop-blur 叠加抢滚动帧。
 * 形状（雪花六臂/花瓣/叶/星芒）预渲染成一张精灵图逐帧 drawImage，
 * 不再每帧重建路径描边；清除也只擦每个粒子上一帧的小方块（脏区），
 * 不再全屏 clearRect 把整层画布标脏重传。
 */

import { useEffect, useRef, useSyncExternalStore } from "react";

const PARTICLES_KEY = "hghubx_season_particles_v1";
/* 首页粒子单独开关：默认开（首页视频流播放时也飘，用户喜欢）；
   关掉只首页不飘、其他页面照常；总开关关则全关。 */
const HOME_PARTICLES_KEY = "hghubx_season_particles_home_v1";
let particlesOn: boolean | null = null;
let homeParticlesOn: boolean | null = null;
const listeners = new Set<() => void>();
/* 已移除的视频页/阅读页粒子开关偏好残留清理 */
try {
  localStorage.removeItem("hghubx_season_particles_video_v1");
  localStorage.removeItem("hghubx_season_particles_reader_v1");
} catch { /* ignore */ }

export function seasonParticlesOn(): boolean {
  if (particlesOn === null) {
    try { particlesOn = localStorage.getItem(PARTICLES_KEY) !== "0"; }
    catch { particlesOn = true; }
  }
  return particlesOn;
}

export function setSeasonParticles(on: boolean) {
  particlesOn = on;
  try { localStorage.setItem(PARTICLES_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  listeners.forEach((fn) => fn());
}

export function useSeasonParticles(): boolean {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    seasonParticlesOn,
    () => true,
  );
}

export function homeSeasonParticlesOn(): boolean {
  if (homeParticlesOn === null) {
    try { homeParticlesOn = localStorage.getItem(HOME_PARTICLES_KEY) !== "0"; }
    catch { homeParticlesOn = true; }
  }
  return homeParticlesOn;
}

export function setHomeSeasonParticles(on: boolean) {
  homeParticlesOn = on;
  try { localStorage.setItem(HOME_PARTICLES_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  listeners.forEach((fn) => fn());
}

export function useHomeSeasonParticles(): boolean {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    homeSeasonParticlesOn,
    () => true,
  );
}

type Season = "snow" | "petal" | "star" | "leaf";

function currentSeason(date = new Date()): Season {
  const m = date.getMonth() + 1;
  if (m === 12 || m <= 2) return "snow";
  if (m <= 5) return "petal";
  if (m <= 8) return "star";
  return "leaf";
}

const SEASON_COLORS: Record<Season, string> = {
  snow: "255,255,255",
  petal: "248,190,205",
  star: "250,225,160",
  leaf: "235,180,110",
};

/* 形状精灵：96px 离屏画布画一次，形状半径 36（留边给雪花柔光描边），
   逐帧按粒子 size 等比缩放绘制；颜色烘焙为不透明，逐粒子透明度走
   globalAlpha，与原逐帧路径绘制的合成结果一致。 */
const SPRITE_SIZE = 96;
const SPRITE_R = 36;

function makeSprite(season: Season, color: string): HTMLCanvasElement | null {
  const sprite = document.createElement("canvas");
  sprite.width = SPRITE_SIZE;
  sprite.height = SPRITE_SIZE;
  const g = sprite.getContext("2d");
  if (!g) return null;
  const c = SPRITE_SIZE / 2;
  const R = SPRITE_R;
  /* 原路径线宽是绝对值（雪花柔光 3.2/主线 1.4、叶脉 1），按典型
     size≈7 折算成相对半径，缩放后线宽随粒子大小等比，观感不变。 */
  const unit = R / 7;
  g.translate(c, c);
  g.fillStyle = `rgba(${color},1)`;
  g.strokeStyle = `rgba(${color},1)`;
  g.lineCap = "round";
  if (season === "snow") {
    /* 真雪花：六臂 + 每臂两道小枝，柔光粗描一遍 + 主线一遍 */
    g.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a) * R, Math.sin(a) * R);
      for (const t of [0.55, 0.8]) {
        const bx = Math.cos(a) * R * t;
        const by = Math.sin(a) * R * t;
        const bl = R * (1 - t) * 0.55;
        for (const dir of [-1, 1]) {
          const ba = a + dir * 0.7;
          g.moveTo(bx, by);
          g.lineTo(bx + Math.cos(ba) * bl, by + Math.sin(ba) * bl);
        }
      }
    }
    g.globalAlpha = 0.35;
    g.lineWidth = 2.4 * unit; /* 精灵缩小绘制会增粗细线，线宽预先收细对齐原版 */
    g.stroke();
    g.globalAlpha = 1;
    g.lineWidth = 1.05 * unit;
    g.stroke();
    g.beginPath();
    g.arc(0, 0, 0.9 * unit, 0, Math.PI * 2);
    g.fill();
  } else if (season === "petal") {
    /* 花瓣：贝塞尔瓣形（原 s2=size*0.9，精灵里瓣长=R，绘制时按 0.9 折） */
    g.beginPath();
    g.moveTo(0, -R);
    g.bezierCurveTo(R * 0.85, -R * 0.55, R * 0.7, R * 0.6, 0, R);
    g.bezierCurveTo(-R * 0.7, R * 0.6, -R * 0.85, -R * 0.55, 0, -R);
    g.fill();
  } else if (season === "leaf") {
    /* 叶：尖头叶形 + 中脉（叶柄伸到 1.15R，仍在精灵边内） */
    g.beginPath();
    g.moveTo(0, -R);
    g.quadraticCurveTo(R * 0.75, -R * 0.2, 0, R);
    g.quadraticCurveTo(-R * 0.75, -R * 0.2, 0, -R);
    g.fill();
    g.lineWidth = 1 * unit;
    g.beginPath();
    g.moveTo(0, -R * 0.85);
    g.lineTo(0, R * 1.15);
    g.stroke();
  } else {
    /* 星点：四角星芒（原 s2=size*0.85，绘制时按 0.85 折） */
    g.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const rr = k % 2 === 0 ? R : R * 0.22;
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr;
      if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
  }
  return sprite;
}

export function SeasonParticles({ active, lite = false, paused = false }: { active: boolean; lite?: boolean; paused?: boolean }) {
  const on = useSeasonParticles();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const reducedMotion = typeof window !== "undefined"
    && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    if (!on || !active || reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const season = currentSeason();
    const color = SEASON_COLORS[season];
    let w = 0;
    let h = 0;
    let partsRef: { drawn: boolean }[] | null = null;
    const resize = () => {
      const dpr = 1;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      /* 改画布尺寸即整幅清空，旧脏区作废（parts 在下方声明，resize
         首次调用时它还没初始化，故用可选链式守卫） */
      partsRef?.forEach((p) => { p.drawn = false; });
    };
    const sprite = makeSprite(season, color);
    /* 精灵绘制半径相对 size 的倍数：雪花 1、花瓣 0.9、叶 1（叶柄 1.15）、星芒 0.85 */
    const spriteScale = season === "petal" ? 0.9 : season === "star" ? 0.85 : 1;
    resize();
    window.addEventListener("resize", resize);

    const COUNT = lite ? 10 : 16;
    const parts = Array.from({ length: COUNT }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 1.2 + Math.random() * 1.8,
      size: 5 + Math.random() * 4.5,
      speed: 0.006 + Math.random() * 0.014,
      sway: Math.random() * Math.PI * 2,
      swaySpeed: 0.3 + Math.random() * 0.7,
      alpha: 0.3 + Math.random() * 0.35,
      style: "",
      flake: Math.random() < 0.55,
      rot: Math.random() * Math.PI,
      /* 上一帧画布坐标与包围半径，脏区清除用；drawn=false 表示画布上还没有它 */
      px: 0,
      py: 0,
      pr: 0,
      drawn: false,
    }));
    for (const p of parts) p.style = `rgba(${color},${p.alpha})`;
    partsRef = parts;
    let raf = 0;
    let last = performance.now();
    let lastDraw = 0;
    let scrollingUntil = 0;
    const onScroll = () => { scrollingUntil = performance.now() + 160; };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    /* 滑杆拖动期间冻结粒子，帧预算让给拖动与表面重绘。 */
    let sliderDragging = false;
    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input[type="range"]')) sliderDragging = true;
    };
    const onPointerUp = () => { sliderDragging = false; };
    window.addEventListener("pointerdown", onPointerDown, { passive: true, capture: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true, capture: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true, capture: true });
    const tick = (now: number) => {
      raf = window.requestAnimationFrame(tick);
      if (document.visibilityState !== "visible") { last = now; return; }
      /* 滚动/切页中冻结粒子、静置时 30fps：雪飘得慢，肉眼无差，帧预算让给滚动与过渡。 */
      if (pausedRef.current || sliderDragging || now < scrollingUntil || now - lastDraw < (lite ? 50 : 32)) { last = now; return; }
      lastDraw = now;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      /* 先更新位置并擦掉每个粒子上一帧的小方块，再统一绘制：
         清除区可能压到相邻粒子，但它们本帧都会重画，不留残影。 */
      const placed = parts.map((p) => {
        p.y += p.speed * dt * (season === "star" ? 0.35 : 1);
        p.sway += p.swaySpeed * dt;
        p.rot += dt * 0.4;
        if (p.y > 1.02) { p.y = -0.02; p.x = Math.random(); }
        const x = (p.x + Math.sin(p.sway) * 0.012) * w;
        const y = p.y * h;
        const shaped = sprite !== null && (season === "petal" || season === "leaf" || p.flake);
        /* 包围半径含精灵留边（48/36）与叶柄 1.15，旋转不改变包围圆 */
        const rad = shaped ? p.size * spriteScale * (season === "leaf" ? 1.15 : 1) * (SPRITE_SIZE / 2 / SPRITE_R) + 1 : p.r + 1;
        if (p.drawn) ctx.clearRect(p.px - p.pr, p.py - p.pr, p.pr * 2, p.pr * 2);
        p.px = x;
        p.py = y;
        p.pr = rad;
        p.drawn = true;
        return { p, x, y, shaped };
      });
      for (const { p, x, y, shaped } of placed) {
        if (shaped && sprite) {
          const half = p.size * spriteScale * (SPRITE_SIZE / 2 / SPRITE_R);
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(season === "star" ? p.rot * 0.3 : p.rot);
          /* 星芒呼吸闪烁，其余按粒子自身透明度 */
          ctx.globalAlpha = season === "star" ? p.alpha * (0.65 + 0.35 * Math.sin(p.sway * 2.2)) : p.alpha;
          ctx.drawImage(sprite, -half, -half, half * 2, half * 2);
          ctx.restore();
        } else {
          ctx.fillStyle = p.style;
          ctx.beginPath();
          ctx.arc(x, y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("pointerup", onPointerUp, { capture: true });
      window.removeEventListener("pointercancel", onPointerUp, { capture: true });
    };
  }, [on, active, reducedMotion, lite]);

  if (!on || !active || reducedMotion) return null;
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: "fixed",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
        zIndex: 90,
      }}
    />
  );
}
