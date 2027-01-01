/* 季节粒子。
 * 粒子：全页面背景淡淡飘（冬雪/春花瓣/夏星点/秋叶），默认开，
 * 设置「外观与通用」可关；阅读器/播放页与弹窗打开时由 App 停掉；
 * 画布 fixed 盖在页面之上、弹窗（z260）之下，不挡点击，页面不可见即停。
 * 流畅度（2027-01-01 真机反馈卡）：30fps 上限、画布按 CSS 像素 1:1
 * （粒子是柔光点，不需要视网膜分辨率）、滚动期间冻结最后一帧停绘，
 * 免得全屏画布重绘与玻璃底栏 backdrop-blur 叠加抢滚动帧。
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
    const resize = () => {
      const dpr = 1;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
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
    }));
    for (const p of parts) p.style = `rgba(${color},${p.alpha})`;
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
      ctx.clearRect(0, 0, w, h);
      for (const p of parts) {
        p.y += p.speed * dt * (season === "star" ? 0.35 : 1);
        p.sway += p.swaySpeed * dt;
        p.rot += dt * 0.4;
        if (p.y > 1.02) { p.y = -0.02; p.x = Math.random(); }
        const x = (p.x + Math.sin(p.sway) * 0.012) * w;
        const y = p.y * h;
        ctx.fillStyle = p.style;
        ctx.strokeStyle = p.style;
        ctx.lineCap = "round";
        if (season === "snow" && p.flake) {
          /* 真雪花：六臂 + 每臂两道小枝，线条圆头，少而慢 */
          ctx.lineWidth = 3.2;
          ctx.globalAlpha = 0.35;
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = p.rot + (k * Math.PI) / 3;
            const ex = x + Math.cos(a) * p.size;
            const ey = y + Math.sin(a) * p.size;
            ctx.moveTo(x, y);
            ctx.lineTo(ex, ey);
            for (const t of [0.55, 0.8]) {
              const bx = x + Math.cos(a) * p.size * t;
              const by = y + Math.sin(a) * p.size * t;
              const bl = p.size * (1 - t) * 0.55;
              for (const dir of [-1, 1]) {
                const ba = a + dir * 0.7;
                ctx.moveTo(bx, by);
                ctx.lineTo(bx + Math.cos(ba) * bl, by + Math.sin(ba) * bl);
              }
            }
          }
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, 1.1, 0, Math.PI * 2);
          ctx.fill();
        } else if (season === "petal") {
          /* 花瓣：贝塞尔瓣形 + 瓣尖小缺口 */
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(p.rot);
          const s2 = p.size * 0.9;
          ctx.beginPath();
          ctx.moveTo(0, -s2);
          ctx.bezierCurveTo(s2 * 0.85, -s2 * 0.55, s2 * 0.7, s2 * 0.6, 0, s2);
          ctx.bezierCurveTo(-s2 * 0.7, s2 * 0.6, -s2 * 0.85, -s2 * 0.55, 0, -s2);
          ctx.fill();
          ctx.restore();
        } else if (season === "leaf") {
          /* 叶：尖头叶形 + 中脉 */
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(p.rot);
          const s2 = p.size;
          ctx.beginPath();
          ctx.moveTo(0, -s2);
          ctx.quadraticCurveTo(s2 * 0.75, -s2 * 0.2, 0, s2);
          ctx.quadraticCurveTo(-s2 * 0.75, -s2 * 0.2, 0, -s2);
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, -s2 * 0.85);
          ctx.lineTo(0, s2 * 1.15);
          ctx.stroke();
          ctx.restore();
        } else if (season === "star" && p.flake) {
          /* 星点：四角星芒 + 呼吸闪烁 */
          const tw = 0.65 + 0.35 * Math.sin(p.sway * 2.2);
          ctx.save();
          ctx.globalAlpha = tw;
          ctx.translate(x, y);
          ctx.rotate(p.rot * 0.3);
          const s2 = p.size * 0.85;
          ctx.beginPath();
          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4;
            const rr = k % 2 === 0 ? s2 : s2 * 0.22;
            const px = Math.cos(a) * rr;
            const py = Math.sin(a) * rr;
            if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else {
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
