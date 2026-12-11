import React from 'react';
import { BaselineSnapshot, SimSnapshot } from '../simulation/types';
import { Activity, AlertTriangle, Clock, Flame } from 'lucide-react';

interface KpiCardsProps {
  snapshot: SimSnapshot;
  baseline: BaselineSnapshot | null;
}

export function formatWait(minutes: number): string {
  if (minutes < 0.05) return '0.0m';
  if (minutes < 60) return `${minutes.toFixed(1)}m`;
  const h = minutes / 60;
  if (h < 24) return `${h.toFixed(1)}h`;
  return `${(h / 24).toFixed(1)}d`;
}

function DeltaBadge({
  current,
  base,
  higherIsBad = true,
  unit = '',
  isPercentRel = false,
}: {
  current: number;
  base: number;
  higherIsBad?: boolean;
  unit?: string;
  isPercentRel?: boolean;
}) {
  const diff = current - base;
  if (Math.abs(diff) < 0.05) {
    return (
      <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
        ≈ 基线
      </span>
    );
  }
  const isWorse = higherIsBad ? diff > 0 : diff < 0;
  const sign = diff > 0 ? '+' : '';
  let text = `${sign}${diff.toFixed(1)}${unit}`;
  if (isPercentRel && base > 0.1) {
    const pct = ((current - base) / base) * 100;
    text = `${sign}${pct.toFixed(0)}%`;
  }
  return (
    <span
      className={`text-[10px] font-mono-num font-semibold px-1.5 py-0.5 rounded border ${
        isWorse
          ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/35'
          : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35'
      }`}
    >
      {text} vs 基线
    </span>
  );
}

export const KpiCards: React.FC<KpiCardsProps> = ({ snapshot, baseline }) => {
  const fragNodesPct = (snapshot.fragPartialNodes / snapshot.nodeCount) * 100;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
      {/* Card 1: GPU Utilization */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 shadow-sm dark:shadow-lg dark:shadow-black/25 transition-colors">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            集群 GPU 利用率
          </span>
          {baseline && (
            <DeltaBadge
              current={snapshot.utilization}
              base={baseline.utilization}
              higherIsBad={false}
              unit="%"
            />
          )}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-mono-num font-bold text-slate-900 dark:text-slate-50">
            {snapshot.utilization.toFixed(1)}%
          </span>
          <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
            {snapshot.usedGpus} / {snapshot.totalGpus} 卡
          </span>
        </div>
        <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
          <div
            className="bg-orange-500 transition-all duration-200"
            style={{ width: `${(snapshot.fragUsedGpus / snapshot.totalGpus) * 100}%` }}
            title={`碎卡占用 ${snapshot.fragUsedGpus} 卡`}
          />
          <div
            className="bg-sky-500 dark:bg-sky-400 transition-all duration-200"
            style={{ width: `${(snapshot.fullUsedGpus / snapshot.totalGpus) * 100}%` }}
            title={`整机/多机占用 ${snapshot.fullUsedGpus} 卡`}
          />
          <div
            className="bg-amber-400/50 dark:bg-amber-400/35 transition-all duration-200"
            style={{ width: `${snapshot.strandedOfTotalPct}%` }}
            title={`受阻碎片空卡 ${snapshot.strandedGpus} 卡`}
          />
        </div>
        <div className="mt-2 flex items-center justify-between text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
          <span>
            碎卡占 <strong className="text-orange-600 dark:text-orange-400">{snapshot.fragUsedGpus}</strong> 卡
          </span>
          <span>
            整机可用 <strong className="text-emerald-600 dark:text-emerald-400">{snapshot.freeWholeNodes}</strong>/
            {snapshot.nodeCount} 机
          </span>
        </div>
      </div>

      {/* Card 2: Fragmentation & Stranded GPUs */}
      <div
        className={`rounded-2xl border p-4 shadow-sm dark:shadow-lg dark:shadow-black/25 transition-colors ${
          fragNodesPct >= 25
            ? 'border-orange-300 dark:border-orange-500/50 bg-gradient-to-br from-orange-50 via-white to-white dark:from-orange-950/40 dark:via-slate-900/80 dark:to-slate-900/80'
            : 'border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75'
        }`}
      >
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-orange-500 dark:text-orange-400" />
            碎卡受阻空卡 (碎片损耗)
          </span>
          {baseline && (
            <DeltaBadge
              current={snapshot.strandedOfTotalPct}
              base={baseline.strandedOfTotalPct}
              higherIsBad={true}
              unit="%"
            />
          )}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-mono-num font-bold text-orange-600 dark:text-orange-300">
            {snapshot.strandedGpus}
            <span className="text-sm font-normal text-orange-500 dark:text-orange-400/80 ml-1">卡</span>
          </span>
          <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
            占空闲卡 {snapshot.strandedOfFreePct.toFixed(0)}% · 总卡{' '}
            {snapshot.strandedOfTotalPct.toFixed(1)}%
          </span>
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[11px] font-mono-num text-slate-600 dark:text-slate-300">
          <span>
            被碎卡污染节点：
            <strong className="text-orange-600 dark:text-orange-400">
              {snapshot.fragPartialNodes}
            </strong>{' '}
            / {snapshot.nodeCount} ({fragNodesPct.toFixed(1)}%)
          </span>
        </div>
        <div className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
          这些节点因存在碎卡，其余空闲卡无法分配给 ≥8卡 任务
        </div>
      </div>

      {/* Card 3: Overall Expected Wait Time */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 shadow-sm dark:shadow-lg dark:shadow-black/25 transition-colors">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            全集群预期等待时间
          </span>
          {baseline && (
            <DeltaBadge
              current={snapshot.avgWaitAll}
              base={baseline.avgWaitAll}
              higherIsBad={true}
              isPercentRel={true}
            />
          )}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-mono-num font-bold text-slate-900 dark:text-slate-50">
            {formatWait(snapshot.avgWaitAll)}
          </span>
          <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
            P95: <strong className="text-slate-700 dark:text-slate-200">{formatWait(snapshot.p95WaitAll)}</strong>
          </span>
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
          <span>
            当前排队 <strong className="text-sky-600 dark:text-sky-300">{snapshot.queuedJobsCount}</strong> 任务
          </span>
          <span>
            积压 <strong className="text-slate-700 dark:text-slate-200">{snapshot.queuedGpusTotal}</strong> 卡需求
          </span>
        </div>
        <div className="mt-1 text-[10px] font-mono-num text-slate-500">
          运行中 {snapshot.runningJobsCount} 任务 · 吞吐 {snapshot.throughputJobsPerHour.toFixed(0)} 任务/时
        </div>
      </div>

      {/* Card 4: Large Job (>=128 GPU) Expected Wait Time */}
      <div
        className={`rounded-2xl border p-4 shadow-sm dark:shadow-lg dark:shadow-black/25 transition-colors ${
          snapshot.avgWaitLarge > 30
            ? 'border-pink-300 dark:border-pink-500/45 bg-gradient-to-br from-pink-50 via-white to-white dark:from-pink-950/35 dark:via-slate-900/80 dark:to-slate-900/80'
            : 'border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75'
        }`}
      >
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-pink-600 dark:text-pink-400" />
            大任务 (≥128卡) 预期等待
          </span>
          {baseline && (
            <DeltaBadge
              current={snapshot.avgWaitLarge}
              base={baseline.avgWaitLarge}
              higherIsBad={true}
              isPercentRel={true}
            />
          )}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-mono-num font-bold text-pink-600 dark:text-pink-300">
            {formatWait(snapshot.avgWaitLarge)}
          </span>
          <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
            vs 碎卡 {formatWait(snapshot.avgWaitFrag)}
          </span>
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
          <span>
            中任务(8~64卡):{' '}
            <strong className="text-indigo-600 dark:text-indigo-300">{formatWait(snapshot.avgWaitMedium)}</strong>
          </span>
          <span>
            512卡:{' '}
            <strong className="text-pink-600 dark:text-pink-300">
              {formatWait(snapshot.categoryStats.g512.avgWait)}
            </strong>
          </span>
        </div>
        <div className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
          {snapshot.headDiagnosis?.blockedByFragmentation
            ? '⚠ 队头大任务正因碎卡碎片化被阻塞！'
            : '大任务需连续多台纯空闲整机，对碎卡最敏感'}
        </div>
      </div>
    </div>
  );
};
