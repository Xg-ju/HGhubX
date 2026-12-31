/* 背景音乐：默认关。内置三段为本地 WebAudio 合成的无版权环境音
 * （钢琴琶音/雨声/海浪，零文件体积、天然循环），也可导入自己的音频
 * 文件本地循环。播放视频时自动暂停、退出恢复；切后台暂停；
 * 阅读时继续。首次开启由用户手势触发，符合 iOS 自动播放限制；
 * 重启后若开关还开着，等第一次点按再出声。 */

import { useEffect, useSyncExternalStore } from "react";
import { useNavigation, useNavigationStack, useSourceState } from "../model/store";

export const BGM_KEY = "hghubx_bgm_v1";
export const BGM_CUSTOM_KEY = "hghubx_bgm_custom_v1";
export const BGM_CUSTOM_MAX_BYTES = 50 * 1024 * 1024;

export type BgmTrack = "piano" | "rain" | "waves" | "custom";

export interface BgmState {
  on: boolean;
  track: BgmTrack;
  volume: number;
  customName: string;
}

const DEFAULT_STATE: BgmState = { on: false, track: "piano", volume: 0.5, customName: "" };

let state: BgmState | null = null;
const listeners = new Set<() => void>();

export function bgmState(): BgmState {
  if (state === null) {
    state = DEFAULT_STATE;
    try {
      const raw = localStorage.getItem(BGM_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<BgmState>;
        state = {
          on: parsed.on === true,
          track: parsed.track === "rain" || parsed.track === "waves" || parsed.track === "custom"
            ? parsed.track : "piano",
          volume: typeof parsed.volume === "number"
            ? Math.min(1, Math.max(0, parsed.volume)) : DEFAULT_STATE.volume,
          customName: typeof parsed.customName === "string" ? parsed.customName : "",
        };
      }
    } catch { /* 损坏数据按默认关 */ }
  }
  return state;
}

function commit(next: BgmState): boolean {
  try {
    localStorage.setItem(BGM_KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  state = next;
  listeners.forEach((fn) => fn());
  engine.sync();
  return true;
}

export function useBgm(): BgmState {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    bgmState,
    () => DEFAULT_STATE,
  );
}

export type BgmPlayError = "blocked" | "failed" | null;
let playError: BgmPlayError = null;
export function useBgmPlayError(): BgmPlayError {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => playError,
    () => null,
  );
}
function setPlayError(next: BgmPlayError) {
  if (playError === next) return;
  playError = next;
  listeners.forEach((fn) => fn());
}
/** 用户点按重试（手势内调用，满足 iOS 自动播放限制）。 */
export function retryBgm() {
  setPlayError(null);
  engine.sync();
}

export function setBgmOn(on: boolean): boolean {
  return commit({ ...bgmState(), on });
}

export function setBgmTrack(track: BgmTrack): boolean {
  return commit({ ...bgmState(), track });
}

let volumePersistTimer: number | undefined;
export function setBgmVolume(volume: number): boolean {
  /* 音量拖动：即时调增益，不逐格写盘/通知 React，停手 400ms 落盘。 */
  state = { ...bgmState(), volume: Math.min(1, Math.max(0, volume)) };
  engine.applyVolume(state.volume);
  if (volumePersistTimer === undefined) {
    volumePersistTimer = window.setTimeout(() => {
      volumePersistTimer = undefined;
      try { localStorage.setItem(BGM_KEY, JSON.stringify(bgmState())); } catch { /* ignore */ }
    }, 400);
  }
  return true;
}

/* 导入音频本体存 IndexedDB（Blob 原样存，不占 localStorage 配额，
 * 上限 50MB）；旧版 localStorage dataURL 首次读取时自动迁移。 */
const BGM_DB = "hghubx_bgm";
function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(BGM_DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore("files"); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbPutCustom(name: string, blob: Blob): Promise<boolean> {
  try {
    const db = await idbOpen();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction("files", "readwrite");
      tx.objectStore("files").put({ name, blob }, "custom");
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch { return false; }
}
async function idbGetCustom(): Promise<{ name: string; blob: Blob } | null> {
  try {
    const db = await idbOpen();
    return await new Promise((resolve) => {
      const req = db.transaction("files", "readonly").objectStore("files").get("custom");
      req.onsuccess = () => resolve(
        req.result && req.result.blob instanceof Blob ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch { return null; }
}
async function idbClearCustom(): Promise<void> {
  try {
    const db = await idbOpen();
    db.transaction("files", "readwrite").objectStore("files").delete("custom");
  } catch { /* ignore */ }
}

/** 导入自己的音频（IndexedDB 本地存储，不进备份）。超限或存不下返回 false。 */
export async function importBgmCustom(file: File): Promise<boolean> {
  if (file.size > BGM_CUSTOM_MAX_BYTES) return false;
  if (!(await idbPutCustom(file.name, file))) return false;
  try { localStorage.removeItem(BGM_CUSTOM_KEY); } catch { /* ignore */ }
  engine.customDataUrl = "";
  if (engine.customObjectUrl) URL.revokeObjectURL(engine.customObjectUrl);
  engine.customObjectUrl = URL.createObjectURL(file);
  engine.customSrcKey = "";
  engine.customLoaded = true;
  const current = bgmState();
  return commit({
    ...current,
    on: true,
    track: "custom",
    customName: file.name,
    volume: Math.max(current.volume, 0.4),
  });
}

export function clearBgmCustom(): boolean {
  try { localStorage.removeItem(BGM_CUSTOM_KEY); } catch { /* ignore */ }
  void idbClearCustom();
  engine.customDataUrl = "";
  if (engine.customObjectUrl) URL.revokeObjectURL(engine.customObjectUrl);
  engine.customObjectUrl = "";
  engine.customSrcKey = "";
  engine.customLoaded = false;
  setPlayError(null);
  const current = bgmState();
  return commit({
    ...current,
    customName: "",
    track: current.track === "custom" ? "piano" : current.track,
  });
}

function readLegacyDataUrl(): string {
  try {
    const raw = localStorage.getItem(BGM_CUSTOM_KEY);
    if (!raw) return "";
    const parsed = JSON.parse(raw) as { dataUrl?: string };
    return typeof parsed.dataUrl === "string" ? parsed.dataUrl : "";
  } catch {
    return "";
  }
}

/** 异步装载导入音频：IndexedDB 优先，旧 dataURL 迁移后删除。 */
async function loadCustomObjectUrl(): Promise<void> {
  if (engine.customLoaded || engine.customLoading) return;
  engine.customLoading = true;
  try {
    const stored = await idbGetCustom();
    if (stored) {
      engine.customObjectUrl = URL.createObjectURL(stored.blob);
    } else {
      const legacy = readLegacyDataUrl();
      if (legacy) {
        const url = dataUrlToObjectUrl(legacy);
        if (url) {
          engine.customObjectUrl = url;
          const blob = await (await fetch(url)).blob().catch(() => null);
          if (blob && await idbPutCustom(bgmState().customName, blob)) {
            try { localStorage.removeItem(BGM_CUSTOM_KEY); } catch { /* ignore */ }
          }
        }
      }
    }
    engine.customLoaded = true;
  } finally {
    engine.customLoading = false;
  }
  engine.sync();
}

function dataUrlToObjectUrl(dataUrl: string): string {
  try {
    const comma = dataUrl.indexOf(",");
    if (comma < 0) return "";
    const meta = dataUrl.slice(0, comma);
    const mime = /data:([^;]+)/.exec(meta)?.[1] || "audio/mpeg";
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  } catch {
    return "";
  }
}

/* ============ 合成引擎 ============ */

interface Engine {
  ctx: AudioContext | null;
  master: GainNode | null;
  stopCurrent: (() => void) | null;
  playingTrack: BgmTrack | null;
  audioEl: HTMLAudioElement | null;
  customDataUrl: string;
  customObjectUrl: string;
  customSrcKey: string;
  playPending: boolean;
  customLoaded: boolean;
  customLoading: boolean;
  /** 视频页/切后台等外部暂停原因。 */
  suspended: boolean;
  sync: () => void;
  applyVolume: (volume: number) => void;
  setSuspended: (suspended: boolean) => void;
}

const engine: Engine = {
  ctx: null,
  master: null,
  stopCurrent: null,
  playingTrack: null,
  audioEl: null,
  customDataUrl: "",
  customObjectUrl: "",
  customSrcKey: "",
  playPending: false,
  customLoaded: false,
  customLoading: false,
  suspended: false,
  sync() {
    const current = bgmState();
    const shouldPlay = current.on && !engine.suspended;
    if (!shouldPlay) {
      engine.stopCurrent?.();
      engine.stopCurrent = null;
      engine.playingTrack = null;
      engine.audioEl?.pause();
      return;
    }
    if (current.track === "custom") {
      engine.stopCurrent?.();
      engine.stopCurrent = null;
      engine.playingTrack = "custom";
      if (!engine.customObjectUrl) {
        if (!engine.customLoaded) {
          void loadCustomObjectUrl();
          return;
        }
        setPlayError("failed");
        return;
      }
      if (!engine.audioEl) {
        engine.audioEl = new Audio();
        engine.audioEl.loop = true;
        engine.audioEl.preload = "auto";
        engine.audioEl.setAttribute("playsinline", "");
        engine.audioEl.addEventListener("playing", () => setPlayError(null));
        engine.audioEl.addEventListener("error", () => {
          if (bgmState().on && bgmState().track === "custom") setPlayError("failed");
        });
      }
      /* src 只在曲目变化时赋值：反复赋同一 dataURL 会打断加载，
       * play() 以 AbortError 失败且被吞，表现为一直没声。 */
      if (engine.customSrcKey !== engine.customObjectUrl) {
        engine.customSrcKey = engine.customObjectUrl;
        engine.audioEl.src = engine.customObjectUrl;
        engine.audioEl.load();
      }
      engine.audioEl.volume = current.volume;
      if (!engine.audioEl.paused || engine.playPending) return;
      engine.playPending = true;
      engine.audioEl.play().then(
        () => { engine.playPending = false; setPlayError(null); },
        (err: unknown) => {
          engine.playPending = false;
          const name = err instanceof Error ? err.name : "";
          /* 导入是异步读文件，手势激活已过期，iOS 会以
           * NotAllowedError 拒绝——别静默，提示用户点按播放。 */
          setPlayError(name === "NotAllowedError" ? "blocked" : "failed");
        },
      );
      return;
    }
    engine.audioEl?.pause();
    if (engine.playingTrack === current.track && engine.stopCurrent) {
      if (engine.master && engine.ctx) {
        engine.master.gain.setTargetAtTime(current.volume * 0.9, engine.ctx.currentTime, 0.1);
      }
      return;
    }
    engine.stopCurrent?.();
    engine.stopCurrent = startSynth(current.track, current.volume);
    engine.playingTrack = current.track;
  },
  applyVolume(volume: number) {
    if (engine.audioEl) engine.audioEl.volume = volume;
    if (engine.master && engine.ctx) {
      engine.master.gain.setTargetAtTime(volume * 0.9, engine.ctx.currentTime, 0.03);
    }
  },
  setSuspended(suspended: boolean) {
    if (engine.suspended === suspended) return;
    engine.suspended = suspended;
    engine.sync();
  },
};

function ensureContext(volume: number): { ctx: AudioContext; master: GainNode } | null {
  if (!engine.ctx) {
    const Ctor = window.AudioContext
      ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    engine.ctx = new Ctor();
    engine.master = engine.ctx.createGain();
    engine.master.connect(engine.ctx.destination);
  }
  if (engine.master) engine.master.gain.value = volume * 0.9;
  if (engine.ctx.state === "suspended") void engine.ctx.resume().catch(() => {});
  return { ctx: engine.ctx, master: engine.master! };
}

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.2;
  }
  return buffer;
}

function startSynth(track: Exclude<BgmTrack, "custom">, volume: number): (() => void) | null {
  const ready = ensureContext(volume);
  if (!ready) return null;
  const { ctx, master } = ready;
  const nodes: AudioNode[] = [];
  const timers: number[] = [];

  if (track === "rain" || track === "waves") {
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer(ctx);
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = track === "rain" ? "lowpass" : "bandpass";
    filter.frequency.value = track === "rain" ? 1100 : 520;
    filter.Q.value = track === "rain" ? 0.4 : 0.7;
    const gain = ctx.createGain();
    gain.gain.value = track === "rain" ? 0.5 : 0.55;
    source.connect(filter).connect(gain).connect(master);
    source.start();
    nodes.push(source, filter, gain);
    if (track === "waves") {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.09;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.3;
      lfo.connect(lfoGain).connect(gain.gain);
      const freqLfo = ctx.createOscillator();
      freqLfo.frequency.value = 0.07;
      const freqGain = ctx.createGain();
      freqGain.gain.value = 220;
      freqLfo.connect(freqGain).connect(filter.frequency);
      lfo.start();
      freqLfo.start();
      nodes.push(lfo, lfoGain, freqLfo, freqGain);
    }
  } else {
    /* 钢琴琶音：五声音阶慢速琶音 + 延时空间感，随机走动不重复成段。 */
    const delay = ctx.createDelay(1.2);
    delay.delayTime.value = 0.42;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.34;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    delay.connect(feedback).connect(delay);
    delay.connect(wet).connect(master);
    nodes.push(delay, feedback, wet);
    const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];
    let index = 3;
    const playNote = () => {
      index = Math.max(0, Math.min(scale.length - 1, index + [ -2, -1, -1, 1, 1, 2 ][Math.floor(Math.random() * 6)]));
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = scale[index];
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
      osc.connect(gain);
      gain.connect(master);
      gain.connect(delay);
      osc.start(now);
      osc.stop(now + 2.8);
      if (Math.random() < 0.22) {
        const bass = ctx.createOscillator();
        bass.type = "sine";
        bass.frequency.value = scale[index] / 2;
        const bassGain = ctx.createGain();
        bassGain.gain.setValueAtTime(0, now);
        bassGain.gain.linearRampToValueAtTime(0.07, now + 0.05);
        bassGain.gain.exponentialRampToValueAtTime(0.0001, now + 4.2);
        bass.connect(bassGain).connect(master);
        bass.start(now);
        bass.stop(now + 4.4);
      }
    };
    playNote();
    timers.push(window.setInterval(playNote, 1450));
  }

  return () => {
    timers.forEach((t) => window.clearInterval(t));
    nodes.forEach((node) => {
      try { (node as AudioBufferSourceNode).stop?.(); } catch { /* 已停 */ }
      try { node.disconnect(); } catch { /* ignore */ }
    });
  };
}

/** 应用根部挂载：视频页暂停、切后台暂停、首次手势补触发自动播放。 */
export function BgmHost() {
  const { tab } = useNavigation();
  const { stack } = useNavigationStack();
  const { capabilities } = useSourceState();
  const topKind = stack[stack.length - 1]?.kind;
  const onVideoPage =
    topKind === "feed" || topKind === "post" || topKind === "iptv"
    || (stack.length === 0 && tab === "home" && capabilities.home);

  useEffect(() => {
    engine.setSuspended(onVideoPage);
  }, [onVideoPage]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        engine.stopCurrent?.();
        engine.stopCurrent = null;
        engine.playingTrack = null;
        engine.audioEl?.pause();
      } else {
        engine.sync();
      }
    };
    const onGesture = () => {
      if (!bgmState().on) return;
      if (engine.ctx?.state === "suspended") void engine.ctx.resume().catch(() => {});
      /* 只在确实没出声时补触发，避免每次点按重走播放链。 */
      const customPaused = bgmState().track === "custom"
        && (!engine.audioEl || engine.audioEl.paused);
      if (customPaused || playError) engine.sync();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pointerdown", onGesture);
    window.addEventListener("touchend", onGesture);
    window.addEventListener("click", onGesture);
    window.addEventListener("keydown", onGesture);
    engine.sync();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("touchend", onGesture);
      window.removeEventListener("click", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, []);

  return null;
}
