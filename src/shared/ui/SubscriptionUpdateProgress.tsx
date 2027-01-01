import { useRef } from "react";
import { tr } from "../i18n";
import { Loader } from "./ios/effects";

/* 更新订阅进度（视频/漫画/小说共用，照视频源）：一开始就 0/N 空条，
   逐源完成计数涨，「正在更新 x/y 个源」+ 下方细进度条。
   刷新了 0 个就是 0%，不预占进度；总数未知时只转圈、空条。 */
export type SubscriptionProgress = { done: number; total: number };

export function SubscriptionUpdateButtonLabel({
  progress,
  idleLabel,
}: {
  progress: SubscriptionProgress | null;
  idleLabel: string;
}) {
  if (!progress) return <>{idleLabel}</>;
  return (
    <span className="inline-flex items-center gap-1.5" aria-live="polite">
      <Loader className="w-3.5 h-3.5 shrink-0" />
      <span>
        {progress.total > 0
          ? tr("source.updatingSubscriptionProgress", progress.done, progress.total)
          : tr("source.updatingSubscription")}
      </span>
    </span>
  );
}

export function SubscriptionUpdateProgressBar({
  progress,
}: {
  progress: SubscriptionProgress | null;
}) {
  const maxPct = useRef(0);
  if (!progress) { maxPct.current = 0; return null; }
  const rawPct = progress.total > 0
    ? Math.min(100, Math.round((progress.done / progress.total) * 100))
    : null;
  /* 单调不回退：回报乱序时宽度只前进不后退；清单阶段（总数未知）
     保持已达宽度（起步 0%），不预占一段假进度。 */
  maxPct.current = Math.max(maxPct.current, rawPct ?? 0);
  const pct = maxPct.current;
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={progress.total > 0 ? progress.total : undefined}
      aria-valuenow={progress.total > 0 ? progress.done : undefined}
      aria-label={progress.total > 0
        ? tr("source.updatingSubscriptionProgress", progress.done, progress.total)
        : tr("source.updatingSubscription")}
      className={`mx-1 h-1 rounded-full bg-s3 overflow-hidden ${rawPct === null ? "animate-pulse" : ""}`}
    >
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-300"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
