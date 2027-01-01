import { useRef } from "react";
import { tr } from "../i18n";
import { Loader } from "./ios/effects";

/* 更新订阅进度（视频/漫画/小说共用）：逐源完成计数，按钮转圈 +
   「正在更新 x/y 个源」，下方一条细进度条。没有进度回报前（拉订阅
   清单阶段）只转圈显示「正在更新订阅…」，不编造数字。 */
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
  /* 单调不回退：清单阶段的不确定条（1/3 脉冲）切到 0/N、或回报乱序时，
     宽度只前进不后退，避免进度条回撤一下。 */
  maxPct.current = Math.max(maxPct.current, rawPct ?? 33);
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
      className="mx-1 h-1 rounded-full bg-s3 overflow-hidden"
    >
      <div
        className={`h-full rounded-full bg-primary transition-[width] duration-300 ${rawPct === null ? "animate-pulse" : ""}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
