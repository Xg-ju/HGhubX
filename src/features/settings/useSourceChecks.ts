import { useEffect, useRef, useState } from "react";
import { api, type InstalledSourceSummary } from "../../shared/api/api";
import { classifyApiError } from "../../shared/api/errorFormat";
import { STORAGE_KEYS } from "../../shared/storage/storage";

const MAX_IN_FLIGHT = 2;
type Result = "passed" | "unreachable" | "failed";
export type SourceCheckSnapshot = {
  version: string;
  installedAt: number;
  checkedAt: number;
  result: Result;
  ms: number;
  itemCount: number;
  reason?: string;
  reasonCode?: string;
};
type SourceCheck = SourceCheckSnapshot;
type SourceCheckBatch = {
  done: number;
  total: number;
  passed: number;
  phase: "running" | "stopping" | "finished" | "stopped";
};

function readChecks() {
  const checks = new Map<string, SourceCheck>();
  const raw = localStorage.getItem(STORAGE_KEYS.sourceChecks);
  if (!raw) return checks;
  const value = JSON.parse(raw);
  if (!value || value.version !== 1 || !value.results || typeof value.results !== "object" || Array.isArray(value.results)) {
    throw new Error("invalid source check snapshot");
  }
  for (const [id, entry] of Object.entries(value.results as Record<string, Partial<SourceCheck> | null>)) {
    if (entry && typeof entry.version === "string" && typeof entry.installedAt === "number"
      && typeof entry.checkedAt === "number" && entry.checkedAt > 0 && entry.checkedAt <= 8.64e15
      && (entry.result === "passed" || entry.result === "unreachable" || entry.result === "failed")
      && typeof entry.ms === "number" && typeof entry.itemCount === "number") {
      const reason = typeof entry.reason === "string" && entry.reason.trim().length > 0 && entry.reason.length <= 200
        ? entry.reason.trim()
        : undefined;
      const reasonCode = typeof entry.reasonCode === "string" && entry.reasonCode.trim().length > 0 && entry.reasonCode.length <= 96
        ? entry.reasonCode.trim()
        : undefined;
      checks.set(id, { version: entry.version, installedAt: entry.installedAt, checkedAt: entry.checkedAt,
        result: entry.result, ms: entry.ms, itemCount: entry.itemCount,
        ...(reason ? { reason } : {}), ...(reasonCode ? { reasonCode } : {}) });
    }
  }
  return checks;
}

export function readSourceChecks(): ReadonlyMap<string, SourceCheckSnapshot> {
  return readChecks();
}

export function sourceCheckFor(
  checks: ReadonlyMap<string, SourceCheckSnapshot>,
  source: InstalledSourceSummary,
): SourceCheckSnapshot | undefined {
  const entry = checks.get(source.id);
  return entry?.version === source.version && entry.installedAt === source.installedAt ? entry : undefined;
}

export function useSourceChecks(open: boolean) {
  const [checks, setChecks] = useState<ReadonlyMap<string, SourceCheck>>(() => new Map());
  const results = useRef(new Map<string, SourceCheck>());
  const storageReadable = useRef(true);
  const [storageError, setStorageError] = useState(false);
  const run = useRef<{ stopped: boolean; auto: boolean; promise: Promise<void> } | null>(null);
  /* 自动检测已尝试过的源（id@version@installedAt）：失败也写记录，
     此表只防记录写不进存储时 effect 反复重探同一源。 */
  const autoAttempted = useRef(new Set<string>());
  const [checkingIds, setCheckingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [batch, setBatch] = useState<SourceCheckBatch | null>(null);

  const stop = () => {
    if (!run.current || run.current.stopped) return;
    run.current.stopped = true;
    setBatch(previous => previous ? { ...previous, phase: "stopping" } : null);
  };

  useEffect(() => {
    if (!open) {
      /* 手动批量检测随面板关闭停止；自动检测让它在后台跑完写记录，
         否则导入后马上关面板，新源永远没有状态点。 */
      if (run.current && !run.current.auto) stop();
      return;
    }
    /* 每次打开重读持久化记录并与内存合并（取较新者）：管理页与切换
       弹窗各持一份 hook，只读一次会让另一处刚检测完的源没状态点。 */
    try {
      const merged = readChecks();
      for (const [id, entry] of results.current) {
        const stored = merged.get(id);
        if (!stored || entry.checkedAt >= stored.checkedAt) merged.set(id, entry);
      }
      results.current = merged;
      setChecks(merged);
      storageReadable.current = true;
    } catch {
      storageReadable.current = false;
      setStorageError(true);
    }
  }, [open]);

  useEffect(() => {
    const events = ["hg:source-changed", "hg:line-changed", "hg:proxy-changed"];
    events.forEach(event => window.addEventListener(event, stop));
    return () => {
      if (run.current) run.current.stopped = true;
      events.forEach(event => window.removeEventListener(event, stop));
    };
  }, []);

  const start = async (
    selected: readonly InstalledSourceSummary[],
    installed: readonly InstalledSourceSummary[],
    showBatch: boolean,
    auto = false,
  ) => {
    if (!selected.length) return;
    if (run.current) {
      /* 手动检测优先：停掉正在跑的自动检测，等它收尾再跑手动的。 */
      if (auto || !run.current.auto) return;
      run.current.stopped = true;
      await run.current.promise.catch(() => {});
      if (run.current) return;
    }
    const task = { stopped: false, auto, promise: Promise.resolve() };
    run.current = task;
    /* 自动检测不置 busy：不锁管理页导入/启用等操作，只显示行内转圈。 */
    if (auto) setAutoBusy(true); else setBusy(true);
    const ids = new Set<string>();
    const progress: SourceCheckBatch = { done: 0, total: selected.length, passed: 0, phase: "running" };
    setBatch(showBatch ? { ...progress } : null);
    let nextIndex = 0;

    const worker = async () => {
      while (!task.stopped && nextIndex < selected.length) {
        const source = selected[nextIndex++];
        ids.add(source.id);
        setCheckingIds(new Set(ids));
        const startTime = Date.now();
        let verdict: Pick<SourceCheck, "result" | "ms" | "itemCount" | "reason" | "reasonCode">;
        try {
          const response = await api.sourceTest(source.id);
          const classified = !response.ok && response.error ? classifyApiError(response.error) : null;
          const result = response.ok ? "passed" : classified?.networkish ? "unreachable" : "failed";
          verdict = {
            result,
            ms: response.ms,
            itemCount: response.itemCount,
            ...(classified ? {
              reason: classified.message,
              ...(classified.reasonCode !== "APP_ERROR" ? { reasonCode: classified.reasonCode } : {}),
            } : {}),
          };
        } catch {
          // An IPC error is not evidence that the upstream host is unreachable.
          verdict = { result: "failed", ms: Date.now() - startTime, itemCount: 0 };
        }
        ids.delete(source.id);
        setCheckingIds(new Set(ids));
        if (task.stopped) return;
        const next = new Map(results.current);
        next.set(source.id, { ...verdict, version: source.version, installedAt: source.installedAt, checkedAt: Date.now() });
        results.current = next;
        setChecks(next);
        progress.done++;
        if (verdict.result === "passed") progress.passed++;
        if (showBatch) setBatch({ ...progress });
      }
    };

    task.promise = (async () => {
    try {
      await Promise.all(Array.from({ length: Math.min(MAX_IN_FLIGHT, selected.length) }, worker));
    } finally {
      if (run.current === task) run.current = null;
      if (auto) setAutoBusy(false); else setBusy(false);
      if (task.stopped) {
        /* 被停掉的源没拿到结果：清掉自动尝试标记，下次打开/列表变化时重试。 */
        for (const source of selected) {
          if (!sourceCheckFor(results.current, source)) {
            autoAttempted.current.delete(`${source.id}@${source.version}@${source.installedAt}`);
          }
        }
      }
      if (showBatch) setBatch({ ...progress, phase: task.stopped ? "stopped" : "finished" });
      if (progress.done > 0 && storageReadable.current) {
        const entries = installed.flatMap(source => {
          const entry = results.current.get(source.id);
          return entry && entry.version === source.version && entry.installedAt === source.installedAt
            ? [[source.id, entry] as const] : [];
        });
        try {
          localStorage.setItem(STORAGE_KEYS.sourceChecks, JSON.stringify({ version: 1, results: Object.fromEntries(entries) }));
          setStorageError(false);
        } catch { setStorageError(true); }
      }
    }
    })();
    await task.promise;
  };

  /* 新导入/未检测过的源自动检测（管理页与切换弹窗共用）：
     无有效记录（版本或 installedAt 已变也算）且本会话没自动探过才探，
     并发 2，结果持久化，状态点随即出现。 */
  const checkUnchecked = (installed: readonly InstalledSourceSummary[]) => {
    if (run.current || !installed.length) return;
    const pending = installed.filter(source =>
      !sourceCheckFor(results.current, source)
      && !autoAttempted.current.has(`${source.id}@${source.version}@${source.installedAt}`));
    if (!pending.length) return;
    for (const source of pending) {
      autoAttempted.current.add(`${source.id}@${source.version}@${source.installedAt}`);
    }
    void start(pending, installed, false, true);
  };

  const resultFor = (source: InstalledSourceSummary) => sourceCheckFor(checks, source);

  return { start, stop, busy, autoBusy, batch, checkingIds, resultFor, checkUnchecked, storageError };
}
