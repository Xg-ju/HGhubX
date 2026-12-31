/* 季节粒子。
 * 粒子：全页面背景淡淡飘（冬雪/春花瓣/夏星点/秋叶），默认开，
 * 设置「外观与通用」可关；阅读器/播放页与弹窗打开时由 App 停掉；
 * 画布 fixed 盖在页面之上、弹窗（z260）之下，不挡点击，页面不可见即停。
 */

import { useEffect, useRef, useSyncExternalStore } from "react";

const PARTICLES_KEY = "hghubx_season_particles_v1";
let particlesOn: boolean | null = null;
const listeners = new Set<() => void>();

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

export function SeasonParticles({ active }: { active: boolean }) {
  const on = useSeasonParticles();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const COUNT = 34;
    const parts = Array.from({ length: COUNT }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 1 + Math.random() * 2.2,
      speed: 0.008 + Math.random() * 0.02,
      sway: Math.random() * Math.PI * 2,
      swaySpeed: 0.3 + Math.random() * 0.7,
      alpha: 0.14 + Math.random() * 0.3,
      flake: Math.random() < 0.22,
      rot: Math.random() * Math.PI,
    }));
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = window.requestAnimationFrame(tick);
      if (document.visibilityState !== "visible") { last = now; return; }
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
        ctx.fillStyle = `rgba(${color},${p.alpha})`;
        ctx.strokeStyle = `rgba(${color},${p.alpha})`;
        if (season === "snow" && p.flake) {
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let k = 0; k < 3; k++) {
            const a = p.rot + (k * Math.PI) / 3;
            ctx.moveTo(x - Math.cos(a) * p.r * 2.4, y - Math.sin(a) * p.r * 2.4);
            ctx.lineTo(x + Math.cos(a) * p.r * 2.4, y + Math.sin(a) * p.r * 2.4);
          }
          ctx.stroke();
        } else if (season === "petal" || season === "leaf") {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(p.rot);
          ctx.beginPath();
          ctx.ellipse(0, 0, p.r * 1.7, p.r, 0, 0, Math.PI * 2);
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
    };
  }, [on, active, reducedMotion]);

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
