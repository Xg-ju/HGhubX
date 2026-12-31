/* 背景音乐：默认关。内置三段为本地 WebAudio 合成的无版权环境音
 * （钢琴琶音/雨声/海浪，零文件体积、天然循环），也可导入自己的音频
 * 文件本地循环。播放视频时自动暂停、退出恢复；切后台暂停；
 * 阅读时继续。首次开启由用户手势触发，符合 iOS 自动播放限制；
 * 重启后若开关还开着，等第一次点按再出声。 */

import { useEffect, useSyncExternalStore } from "react";
import { useNavigation, useNavigationStack, useSourceState } from "../model/store";

export const BGM_KEY = "hghubx_bgm_v1";
export const BGM_CUSTOM_KEY = "hghubx_bgm_custom_v1";
export const BGM_CUSTOM_MAX_BYTES = 6 * 1024 * 1024;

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

export function setBgmOn(on: boolean): boolean {
  return commit({ ...bgmState(), on });
}

export function setBgmTrack(track: BgmTrack): boolean {
  return commit({ ...bgmState(), track });
}

export function setBgmVolume(volume: number): boolean {
  return commit({ ...bgmState(), volume: Math.min(1, Math.max(0, volume)) });
}

/** 导入自己的音频（本地存储，不进备份）。超限或存不下返回 false。 */
export async function importBgmCustom(file: File): Promise<boolean> {
  if (file.size > BGM_CUSTOM_MAX_BYTES) return false;
  const dataUrl = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => resolve("");
    reader.readAsDataURL(file);
  });
  if (!dataUrl.startsWith("data:audio/") && !dataUrl.startsWith("data:application/octet-stream")) {
    return false;
  }
  try {
    localStorage.setItem(BGM_CUSTOM_KEY, JSON.stringify({ name: file.name, dataUrl }));
  } catch {
    return false;
  }
  engine.customDataUrl = dataUrl;
  return commit({ ...bgmState(), track: "custom", customName: file.name });
}

export function clearBgmCustom(): boolean {
  try {
    localStorage.removeItem(BGM_CUSTOM_KEY);
  } catch { /* ignore */ }
  engine.customDataUrl = "";
  const current = bgmState();
  return commit({
    ...current,
    customName: "",
    track: current.track === "custom" ? "piano" : current.track,
  });
}

function readCustomDataUrl(): string {
  try {
    const raw = localStorage.getItem(BGM_CUSTOM_KEY);
    if (!raw) return "";
    const parsed = JSON.parse(raw) as { dataUrl?: string };
    return typeof parsed.dataUrl === "string" ? parsed.dataUrl : "";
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
  /** 视频页/切后台等外部暂停原因。 */
  suspended: boolean;
  sync: () => void;
  setSuspended: (suspended: boolean) => void;
}

const engine: Engine = {
  ctx: null,
  master: null,
  stopCurrent: null,
  playingTrack: null,
  audioEl: null,
  customDataUrl: "",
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
      if (!engine.customDataUrl) engine.customDataUrl = readCustomDataUrl();
      if (!engine.customDataUrl) return;
      if (!engine.audioEl) {
        engine.audioEl = new Audio();
        engine.audioEl.loop = true;
      }
      if (engine.audioEl.src !== engine.customDataUrl) {
        engine.audioEl.src = engine.customDataUrl;
      }
      engine.audioEl.volume = current.volume;
      void engine.audioEl.play().catch(() => { /* 等用户手势时由 host 再触发 */ });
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
      if (bgmState().on) {
        if (engine.ctx?.state === "suspended") void engine.ctx.resume().catch(() => {});
        engine.sync();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pointerdown", onGesture);
    window.addEventListener("keydown", onGesture);
    engine.sync();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, []);

  return null;
}
