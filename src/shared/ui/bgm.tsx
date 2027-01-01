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
export const BGM_CUSTOM_LIST_KEY = "hghubx_bgm_custom_list_v1";
export const BGM_CUSTOM_MAX_TRACKS = 20;
export const BGM_CUSTOM_MAX_TOTAL_BYTES = 200 * 1024 * 1024;

export type BgmTrack = "piano" | "rain" | "waves" | "custom";

export interface BgmState {
  on: boolean;
  track: BgmTrack;
  volume: number;
  customName: string;
  /** 当前选中的导入曲目 id（多首列表里点哪首播哪首）。 */
  customId: string;
}

const DEFAULT_STATE: BgmState = { on: false, track: "piano", volume: 0.5, customName: "", customId: "" };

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
          customId: typeof parsed.customId === "string" ? parsed.customId : "",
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
export type BgmStatus = "idle" | "loading" | "playing" | "blocked" | "failed";
let playError: BgmPlayError = null;
let bgmStatus: BgmStatus = "idle";
export function useBgmStatus(): BgmStatus {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => bgmStatus,
    () => "idle" as BgmStatus,
  );
}
function setBgmStatus(next: BgmStatus) {
  if (bgmStatus === next) return;
  bgmStatus = next;
  listeners.forEach((fn) => fn());
}
export function useBgmPlayError(): BgmPlayError {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => playError,
    () => null,
  );
}
function setPlayError(next: BgmPlayError) {
  if (next) setBgmStatus(next);
  if (playError === next) return;
  playError = next;
  listeners.forEach((fn) => fn());
}
/** 用户点按重试（手势内调用，满足 iOS 自动播放限制）。 */
export function retryBgm() {
  setPlayError(null);
  engine.generation++;
  engine.sync();
}

export function setBgmOn(on: boolean): boolean {
  return commit({ ...bgmState(), on });
}

export function setBgmTrack(track: BgmTrack): boolean {
  const current = bgmState();
  if (track === "custom") {
    const selected = customTracks.find((t) => t.id === current.customId) ?? customTracks[0];
    if (!selected) return false;
    return commit({ ...current, track, customId: selected.id, customName: selected.name });
  }
  return commit({ ...current, track });
}

/** 点列表里哪首播哪首：切到导入曲并开播，循环当前首。 */
export function selectBgmCustomTrack(id: string): boolean {
  const selected = customTracks.find((t) => t.id === id);
  if (!selected) return false;
  engine.generation++;
  if (engine.customBufferKey !== id) {
    engine.customBuffer = null;
    engine.customBufferKey = "";
  }
  setPlayError(null);
  const current = bgmState();
  return commit({
    ...current,
    on: true,
    track: "custom",
    customId: selected.id,
    customName: selected.name,
    volume: Math.max(current.volume, 0.4),
  });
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
async function idbPut(key: string, name: string, blob: Blob): Promise<boolean> {
  try {
    const db = await idbOpen();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction("files", "readwrite");
      tx.objectStore("files").put({ name, blob }, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch { return false; }
}
async function idbGet(key: string): Promise<{ name: string; blob: Blob } | null> {
  try {
    const db = await idbOpen();
    return await new Promise((resolve) => {
      const req = db.transaction("files", "readonly").objectStore("files").get(key);
      req.onsuccess = () => resolve(
        req.result && req.result.blob instanceof Blob ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch { return null; }
}
async function idbDelete(key: string): Promise<void> {
  try {
    const db = await idbOpen();
    db.transaction("files", "readwrite").objectStore("files").delete(key);
  } catch { /* ignore */ }
}
async function idbEntries(): Promise<{ key: string; name: string; blob: Blob }[]> {
  try {
    const db = await idbOpen();
    return await new Promise((resolve) => {
      const store = db.transaction("files", "readonly").objectStore("files");
      const keysReq = store.getAllKeys();
      const valsReq = store.getAll();
      valsReq.onsuccess = () => {
        const keys = keysReq.result ?? [];
        const vals = valsReq.result ?? [];
        const out: { key: string; name: string; blob: Blob }[] = [];
        keys.forEach((key, i) => {
          const val = vals[i];
          if (typeof key === "string" && val && val.blob instanceof Blob) {
            out.push({ key, name: typeof val.name === "string" ? val.name : "", blob: val.blob });
          }
        });
        resolve(out);
      };
      valsReq.onerror = () => resolve([]);
    });
  } catch { return []; }
}

/* 导入曲目列表：元数据（id/文件名/大小）在 localStorage 并进 durable
 * 镜像，本体 Blob 在 IndexedDB 按 custom:<id> 存。旧单首（IDB 的
 * "custom" 或更早的 dataURL）首次对账时迁进列表，不丢已导入的歌。 */
export interface BgmCustomTrack {
  id: string;
  name: string;
  size: number;
}

function loadCustomTrackList(): BgmCustomTrack[] {
  try {
    const raw = localStorage.getItem(BGM_CUSTOM_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((t): t is BgmCustomTrack =>
      !!t && typeof t === "object"
      && typeof (t as BgmCustomTrack).id === "string"
      && typeof (t as BgmCustomTrack).name === "string"
      && typeof (t as BgmCustomTrack).size === "number");
  } catch { return []; }
}

let customTracks: BgmCustomTrack[] = loadCustomTrackList();
let customTracksReconciled = false;
let customTracksReconciling: Promise<void> | null = null;

function persistCustomTracks() {
  try { localStorage.setItem(BGM_CUSTOM_LIST_KEY, JSON.stringify(customTracks)); } catch { /* ignore */ }
  listeners.forEach((fn) => fn());
}

export function useBgmCustomTracks(): BgmCustomTrack[] {
  useEffect(() => { void reconcileCustomTracks(); }, []);
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => customTracks,
    () => customTracks,
  );
}

function newTrackId(): string {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** 对账：IDB 里有、列表里没有的补进列表；旧单首迁入；选中 id 失效时
 * 回落到同名或第一首。只跑一次（并发去重）。 */
async function reconcileCustomTracks(): Promise<void> {
  if (customTracksReconciled) return;
  if (customTracksReconciling) return customTracksReconciling;
  customTracksReconciling = (async () => {
    const entries = await idbEntries();
    let changed = false;
    for (const entry of entries) {
      if (entry.key.startsWith("custom:")) {
        const id = entry.key.slice("custom:".length);
        if (!customTracks.some((t) => t.id === id)) {
          customTracks = [...customTracks, {
            id,
            name: entry.name || bgmState().customName || id,
            size: entry.blob.size,
          }];
          changed = true;
        }
      }
    }
    const legacy = entries.find((e) => e.key === "custom");
    const legacyDataUrl = legacy ? "" : readLegacyDataUrl();
    if (legacy || legacyDataUrl) {
      const name = legacy?.name || bgmState().customName || "custom.mp3";
      const blob = legacy
        ? withAudioType(name, legacy.blob)
        : (() => { const b = dataUrlToBlob(legacyDataUrl); return b ? withAudioType(name, b) : null; })();
      if (blob && !customTracks.some((t) => t.name === name && t.size === blob.size)) {
        const id = newTrackId();
        if (await idbPut(`custom:${id}`, name, blob)) {
          customTracks = [...customTracks, { id, name, size: blob.size }];
          changed = true;
        }
      }
      if (legacy) void idbDelete("custom");
      try { localStorage.removeItem(BGM_CUSTOM_KEY); } catch { /* ignore */ }
    }
    customTracksReconciled = true;
    if (changed) persistCustomTracks();
    const current = bgmState();
    const selected = customTracks.find((t) => t.id === current.customId)
      ?? customTracks.find((t) => t.name === current.customName)
      ?? customTracks[0];
    if (selected && (current.customId !== selected.id || current.customName !== selected.name)) {
      commit({ ...current, customId: selected.id, customName: selected.name });
    } else if (!selected && current.customId) {
      commit({ ...current, customId: "", customName: "" });
    }
  })();
  try { await customTracksReconciling; } finally { customTracksReconciling = null; }
}

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav",
  flac: "audio/flac", ogg: "audio/ogg", opus: "audio/ogg", aiff: "audio/aiff",
  caf: "audio/x-caf",
};
/** Blob.type 在迁移/部分文件系统里会丢或变成 octet-stream，按扩展名补回。 */
function withAudioType(name: string, blob: Blob): Blob {
  if (blob.type && blob.type !== "application/octet-stream") return blob;
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const type = AUDIO_MIME_BY_EXT[ext];
  return type ? new Blob([blob], { type }) : blob;
}

/** 导入自己的音频（可多选/多次添加，IndexedDB 本地存储，不进备份）。
 * 上限 20 首、单首 50MB、总量 200MB；每首导入当场用与播放相同的
 * WebAudio 路径解码验证，坏文件不落盘、不静默。导入后播本批第一首。 */
export async function importBgmCustomFiles(
  files: File[],
): Promise<{ added: number; failed: number }> {
  await reconcileCustomTracks();
  let added = 0;
  let failed = 0;
  let firstAdded: { track: BgmCustomTrack; buffer: AudioBuffer } | null = null;
  for (const file of files) {
    const total = customTracks.reduce((sum, t) => sum + t.size, 0);
    if (file.size === 0 || file.size > BGM_CUSTOM_MAX_BYTES
      || customTracks.length >= BGM_CUSTOM_MAX_TRACKS
      || total + file.size > BGM_CUSTOM_MAX_TOTAL_BYTES) {
      failed++;
      continue;
    }
    const blob = withAudioType(file.name, file);
    const buffer = await decodeCustomBlob(blob);
    if (!buffer) { failed++; continue; }
    const track: BgmCustomTrack = { id: newTrackId(), name: file.name, size: file.size };
    if (!(await idbPut(`custom:${track.id}`, file.name, blob))) { failed++; continue; }
    customTracks = [...customTracks, track];
    added++;
    if (!firstAdded) firstAdded = { track, buffer };
  }
  if (added > 0) persistCustomTracks();
  if (firstAdded) {
    engine.generation++;
    engine.customBuffer = firstAdded.buffer;
    engine.customBufferKey = firstAdded.track.id;
    engine.customLoaded = true;
    const current = bgmState();
    commit({
      ...current,
      on: true,
      track: "custom",
      customId: firstAdded.track.id,
      customName: firstAdded.track.name,
      volume: Math.max(current.volume, 0.4),
    });
  }
  return { added, failed };
}

export async function importBgmCustom(file: File): Promise<boolean> {
  return (await importBgmCustomFiles([file])).added > 0;
}

/** 删除列表里的一首；删的正是当前首时切到剩下的第一首，没有了回钢琴。 */
export async function removeBgmCustomTrack(id: string): Promise<void> {
  await reconcileCustomTracks();
  if (!customTracks.some((t) => t.id === id)) return;
  customTracks = customTracks.filter((t) => t.id !== id);
  persistCustomTracks();
  void idbDelete(`custom:${id}`);
  const current = bgmState();
  if (current.customId !== id) return;
  engine.generation++;
  engine.customBuffer = null;
  engine.customBufferKey = "";
  engine.customLoaded = false;
  setPlayError(null);
  const next = customTracks[0];
  commit({
    ...current,
    customId: next?.id ?? "",
    customName: next?.name ?? "",
    track: current.track === "custom" && !next ? "piano" : current.track,
  });
}

export function clearBgmCustom(): boolean {
  try { localStorage.removeItem(BGM_CUSTOM_KEY); } catch { /* ignore */ }
  const ids = customTracks.map((t) => t.id);
  customTracks = [];
  persistCustomTracks();
  ids.forEach((id) => { void idbDelete(`custom:${id}`); });
  void idbDelete("custom");
  engine.generation++;
  engine.customBuffer = null;
  engine.customBufferKey = "";
  engine.customLoaded = false;
  setPlayError(null);
  setBgmStatus("idle");
  const current = bgmState();
  return commit({
    ...current,
    customName: "",
    customId: "",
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

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const comma = dataUrl.indexOf(",");
    if (comma < 0) return null;
    const meta = dataUrl.slice(0, comma);
    const mime = /data:([^;]+)/.exec(meta)?.[1] || "audio/mpeg";
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.length ? new Blob([bytes], { type: mime }) : null;
  } catch {
    return null;
  }
}

/** 与内置合成音同路：WebAudio decodeAudioData 解码后 BufferSource 循环。
 * 旧版导入走游离的 Audio 元素 + Blob URL，iOS WKWebView 下开关开着、
 * 文件名在、就是没声且无报错；同路后解码成败当场可知。 */
async function decodeCustomBlob(blob: Blob): Promise<AudioBuffer | null> {
  const ready = ensureContext(bgmState().volume);
  if (!ready || blob.size === 0) return null;
  try {
    const bytes = await blob.arrayBuffer();
    return await ready.ctx.decodeAudioData(bytes);
  } catch {
    return null;
  }
}

/** 异步装载当前选中的导入曲：先对账迁移，再按 customId 取本体解码。
 * 装载/解码失败置 failed 状态，设置页提示重新导入，不静默。 */
async function loadCustomBuffer(): Promise<AudioBuffer | null> {
  await reconcileCustomTracks();
  const selected = customTracks.find((t) => t.id === bgmState().customId) ?? customTracks[0];
  if (!selected) return null;
  if (engine.customBuffer && engine.customBufferKey === selected.id) {
    return engine.customBuffer;
  }
  if (engine.customLoading) return engine.customLoading;
  engine.customLoading = (async () => {
    setBgmStatus("loading");
    const stored = await idbGet(`custom:${selected.id}`);
    const blob = stored ? withAudioType(stored.name || selected.name, stored.blob) : null;
    const buffer = blob ? await decodeCustomBlob(blob) : null;
    engine.customLoaded = true;
    if (buffer) {
      engine.customBuffer = buffer;
      engine.customBufferKey = selected.id;
    }
    return buffer;
  })();
  try {
    return await engine.customLoading;
  } finally {
    engine.customLoading = null;
  }
}

/* ============ 合成引擎 ============ */

interface Engine {
  ctx: AudioContext | null;
  master: GainNode | null;
  stopCurrent: (() => void) | null;
  playingTrack: BgmTrack | null;
  playingCustomId: string;
  customBuffer: AudioBuffer | null;
  customBufferKey: string;
  customLoaded: boolean;
  customLoading: Promise<AudioBuffer | null> | null;
  /** 每次切曲/开关/导入递增，异步装载回来先对代次，旧结果丢弃。 */
  generation: number;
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
  playingCustomId: "",
  customBuffer: null,
  customBufferKey: "",
  customLoaded: false,
  customLoading: null,
  generation: 0,
  suspended: false,
  sync() {
    const current = bgmState();
    const shouldPlay = current.on && !engine.suspended;
    if (!shouldPlay) {
      engine.generation++;
      engine.stopCurrent?.();
      engine.stopCurrent = null;
      engine.playingTrack = null;
      engine.playingCustomId = "";
      setBgmStatus("idle");
      return;
    }
    if (engine.playingTrack === current.track && engine.stopCurrent
      && (current.track !== "custom" || engine.playingCustomId === current.customId)) {
      if (engine.master && engine.ctx) {
        engine.master.gain.setTargetAtTime(current.volume * 0.9, engine.ctx.currentTime, 0.1);
      }
      return;
    }
    engine.stopCurrent?.();
    engine.stopCurrent = null;
    engine.playingTrack = null;
    engine.playingCustomId = "";
    const generation = ++engine.generation;
    if (current.track === "custom") {
      void startCustom(generation, current.volume);
      return;
    }
    engine.stopCurrent = startSynth(current.track, current.volume);
    engine.playingTrack = current.track;
    setPlayError(null);
    setBgmStatus(engine.stopCurrent ? "playing" : "failed");
  },
  applyVolume(volume: number) {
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

/** 导入曲播放：解码缓冲循环进 master 增益，与内置合成音完全同路。
 * 任一步失败都落到可见状态（blocked 点按重试 / failed 重新导入）。 */
async function startCustom(generation: number, volume: number): Promise<void> {
  const buffer = await loadCustomBuffer();
  if (generation !== engine.generation) return;
  const current = bgmState();
  if (!current.on || current.track !== "custom" || engine.suspended) return;
  if (!buffer) {
    setPlayError("failed");
    return;
  }
  const ready = ensureContext(volume);
  if (!ready) {
    setPlayError("failed");
    return;
  }
  if ((ready.ctx.state as AudioContextState) !== "running") {
    try { await ready.ctx.resume(); } catch { /* 落到 blocked */ }
    if (generation !== engine.generation) return;
    if ((ready.ctx.state as AudioContextState) !== "running") {
      setPlayError("blocked");
      return;
    }
  }
  const source = ready.ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(ready.master);
  source.start();
  engine.stopCurrent = () => {
    try { source.stop(); } catch { /* 已停 */ }
    try { source.disconnect(); } catch { /* ignore */ }
  };
  engine.playingTrack = "custom";
  engine.playingCustomId = current.customId;
  setPlayError(null);
  setBgmStatus("playing");
}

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
        engine.generation++;
        engine.stopCurrent?.();
        engine.stopCurrent = null;
        engine.playingTrack = null;
        engine.playingCustomId = "";
        setBgmStatus("idle");
      } else {
        engine.sync();
      }
    };
    const onGesture = () => {
      if (!bgmState().on) return;
      if (engine.ctx?.state === "suspended") void engine.ctx.resume().catch(() => {});
      /* 只在确实没出声时补触发，避免每次点按重走播放链。 */
      if (bgmStatus !== "playing" || playError) engine.sync();
    };
    void reconcileCustomTracks();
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
