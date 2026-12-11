import React, { useState } from 'react';
import {
  BaselineSnapshot,
  CATEGORY_MAP,
  HeadBlockDiagnosis,
  JOB_CATEGORIES,
  Job,
  PartitionId,
  SimSnapshot,
  TimeSeriesPoint,
} from '../simulation/types';
import { formatWait } from './KpiCards';
import { formatSimTime } from './ControlBar';
import { formatDurationShort } from '../simulation/duration';
import { AlertOctagon, BarChart3, Clock, ListOrdered, TrendingUp } from 'lucide-react';

interface ChartsPanelProps {
  snapshot: SimSnapshot;
  baseline: BaselineSnapshot | null;
}

interface LineSeries {
  label: string;
  color: string;
  dashed?: boolean;
  accessor: (p: TimeSeriesPoint) => number;
}

const MiniLineChart: React.FC<{
  data: TimeSeriesPoint[];
  series: LineSeries[];
  yMaxFixed?: number;
  yUnit: string;
  height?: number;
}> = ({ data, series, yMaxFixed, yUnit, height = 165 }) => {
  const width = 520;
  const padL = 42;
  const padR = 12;
  const padT = 12;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxDataVal = React.useMemo(() => {
    if (yMaxFixed !== undefined) return yMaxFixed;
    let m = 5;
    for (const p of data) {
      for (const s of series) {
        const v = s.accessor(p);
        if (v > m) m = v;
      }
    }
    if (m <= 10) return Math.ceil(m / 2) * 2;
    if (m <= 60) return Math.ceil(m / 10) * 10;
    if (m <= 200) return Math.ceil(m / 25) * 25;
    return Math.ceil(m / 50) * 50;
  }, [data, series, yMaxFixed]);

  const tMin = data.length > 0 ? data[0].time : 0;
  const tMax = data.length > 1 ? Math.max(tMin + 1, data[data.length - 1].time) : tMin + 10;

  const toX = (t: number) => padL + ((t - tMin) / (tMax - tMin)) * plotW;
  const toY = (v: number) =>
    padT + plotH - (Math.min(maxDataVal, Math.max(0, v)) / maxDataVal) * plotH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible">
        {yTicks.map((frac) => {
          const val = maxDataVal * frac;
          const y = toY(val);
          return (
            <g key={frac}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-700/45"
                strokeWidth="1"
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-500 text-[10px] font-mono-num"
              >
                {yUnit === '%' ? `${Math.round(val)}%` : formatWait(val)}
              </text>
            </g>
          );
        })}

        {data.length > 1 &&
          series.map((s) => {
            const pathD = data
              .map(
                (p, i) =>
                  `${i === 0 ? 'M' : 'L'} ${toX(p.time).toFixed(1)} ${toY(s.accessor(p)).toFixed(1)}`
              )
              .join(' ');
            return (
              <path
                key={s.label}
                d={pathD}
                fill="none"
                stroke={s.color}
                strokeWidth={s.dashed ? 1.7 : 2.2}
                strokeDasharray={s.dashed ? '4 3' : undefined}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            );
          })}

        <text x={padL} y={height - 4} className="fill-slate-500 text-[9px] font-mono-num">
          {formatSimTime(tMin)}
        </text>
        <text
          x={padL + plotW / 2}
          y={height - 4}
          textAnchor="middle"
          className="fill-slate-500 text-[9px] font-mono-num"
        >
          {formatSimTime((tMin + tMax) / 2)}
        </text>
        <text
          x={width - padR}
          y={height - 4}
          textAnchor="end"
          className="fill-slate-500 text-[9px] font-mono-num"
        >
          {formatSimTime(tMax)}
        </text>
      </svg>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 px-1">
        {series.map((s) => {
          const latest = data.length > 0 ? s.accessor(data[data.length - 1]) : 0;
          return (
            <div key={s.label} className="inline-flex items-center gap-1.5 text-[11px]">
              <span
                className="w-3 h-0.5 rounded-full inline-block"
                style={{
                  backgroundColor: s.color,
                  borderBottom: s.dashed ? `1px dashed ${s.color}` : undefined,
                }}
              />
              <span className="text-slate-500 dark:text-slate-400">{s.label}</span>
              <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                {yUnit === '%' ? `${latest.toFixed(1)}%` : formatWait(latest)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ChartsPanel: React.FC<ChartsPanelProps> = ({ snapshot, baseline }) => {
  const [activeQueueTab, setActiveQueueTab] = useState<PartitionId>('B');

  const maxCatWait = Math.max(
    10,
    ...JOB_CATEGORIES.map((c) =>
      Math.max(
        snapshot.categoryStats[c.id].avgWait,
        baseline?.avgWaitByCat[c.id] ?? 0
      )
    )
  );

  // Determine which diagnosis & queue preview to show in the Queue panel
  let activeDiag: HeadBlockDiagnosis | null = snapshot.headDiagnosis;
  let activeQueuePreview: Job[] = snapshot.queuePreview;
  let activeQueueTotal = snapshot.queuedJobsCount;
  let activePoolFreeGpus = snapshot.freeGpus;

  if (snapshot.partitionEnabled && snapshot.partitions) {
    const p = snapshot.partitions[activeQueueTab];
    activeDiag = p.headDiagnosis;
    activeQueuePreview = p.queuePreview;
    activeQueueTotal = p.queuedJobsCount;
    activePoolFreeGpus = p.freeGpus;
  }

  return (
    <div className="space-y-4">
      {/* Row 1: Two Live Time-Series Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 shadow-sm dark:shadow-xl dark:shadow-black/30 transition-colors">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              利用率与碎片率实时走势
            </h3>
            <span className="text-[11px] text-slate-500">单位: 占总集群 %</span>
          </div>
          <MiniLineChart
            data={snapshot.history}
            yMaxFixed={100}
            yUnit="%"
            series={[
              { label: 'GPU利用率', color: '#10b981', accessor: (p) => p.utilization },
              {
                label: '碎卡污染节点率',
                color: '#f97316',
                accessor: (p) => p.fragmentedNodeRatio,
              },
              {
                label: '受阻空卡率',
                color: '#d97706',
                dashed: true,
                accessor: (p) => p.strandedRatio,
              },
              {
                label: '纯空闲整机率',
                color: '#0ea5e9',
                dashed: true,
                accessor: (p) => p.freeWholeNodeRatio,
              },
            ]}
          />
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 shadow-sm dark:shadow-xl dark:shadow-black/30 transition-colors">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Clock className="w-4 h-4 text-pink-600 dark:text-pink-400" />
              预期等待时间变化趋势
            </h3>
            <span className="text-[11px] text-slate-500">含排队中任务 (自动换算 m / h / d)</span>
          </div>
          <MiniLineChart
            data={snapshot.history}
            yUnit="m"
            series={[
              { label: '大任务(≥128卡)', color: '#ec4899', accessor: (p) => p.avgWaitLarge },
              { label: '中任务(8~64卡)', color: '#6366f1', accessor: (p) => p.avgWaitMedium },
              { label: '全集群平均', color: '#64748b', dashed: true, accessor: (p) => p.avgWaitAll },
              { label: '碎卡(<8卡)', color: '#f97316', accessor: (p) => p.avgWaitFrag },
            ]}
          />
        </div>
      </div>

      {/* Row 2: Per-Category Expected Wait Bars + Live Queue & Blockage Diagnosis */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 7 cols: Per-Job-Size Expected Wait Breakdown */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 shadow-sm dark:shadow-xl dark:shadow-black/30 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              各规格任务预期等待时间对比
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {baseline ? '竖线为基线均值' : '展示平均等待 / P95 / 排队数'}
            </span>
          </div>

          <div className="space-y-2.5">
            {JOB_CATEGORIES.map((cat) => {
              const st = snapshot.categoryStats[cat.id];
              const pct = Math.min(100, (st.avgWait / maxCatWait) * 100);
              const baseVal = baseline?.avgWaitByCat[cat.id];
              const basePct =
                baseVal !== undefined ? Math.min(100, (baseVal / maxCatWait) * 100) : null;
              const partTag =
                snapshot.partitionEnabled && snapshot.partitions
                  ? snapshot.partitions.A.categories.includes(cat.id)
                    ? 'A'
                    : 'B'
                  : null;

              return (
                <div key={cat.id} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <div className="col-span-2 flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {cat.shortLabel}
                    </span>
                    {partTag && (
                      <span
                        className={`text-[9px] font-bold px-1 rounded text-white shrink-0 ${
                          partTag === 'A' ? 'bg-orange-500' : 'bg-indigo-600'
                        }`}
                      >
                        {partTag}
                      </span>
                    )}
                  </div>

                  {/* Bar */}
                  <div className="col-span-5 relative h-4 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80 overflow-hidden">
                    <div
                      className="h-full rounded-r-md transition-all duration-200"
                      style={{
                        width: `${Math.max(st.avgWait > 0.05 ? 2 : 0, pct)}%`,
                        backgroundColor: cat.color,
                        opacity: 0.9,
                      }}
                    />
                    {basePct !== null && (
                      <div
                        style={{ left: `${basePct}%` }}
                        title={`基线: ${formatWait(baseVal!)}`}
                        className="absolute top-0 bottom-0 w-0.5 bg-slate-900 dark:bg-white shadow"
                      />
                    )}
                  </div>

                  <div className="col-span-5 flex items-center justify-end gap-2 font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-bold text-slate-900 dark:text-slate-100 min-w-[44px] text-right">
                      {formatWait(st.avgWait)}
                    </span>
                    <span title="P95 等待时间" className="hidden sm:inline min-w-[60px] text-right">
                      P95 {formatWait(st.p95Wait)}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded ${
                        st.queuedCount > 0
                          ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30'
                          : 'bg-slate-100 dark:bg-slate-800/70 text-slate-500'
                      }`}
                      title="当前排队中任务数"
                    >
                      队 {st.queuedCount}
                    </span>
                    <span
                      className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300"
                      title="当前运行中任务数"
                    >
                      跑 {st.runningCount}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right 5 cols: Live Queue & Head-of-Line Diagnosis (supports Single or Dual Partition Tabs) */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 shadow-sm dark:shadow-xl dark:shadow-black/30 flex flex-col transition-colors">
          <div className="flex items-center justify-between mb-2.5 gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <ListOrdered className="w-4 h-4 text-amber-500 dark:text-amber-400" />
              实时等待队列与阻塞诊断
            </h3>
            <span className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
              总排队 {snapshot.queuedJobsCount}
            </span>
          </div>

          {/* Dual Queue Summary Switcher when partitionEnabled */}
          {snapshot.partitionEnabled && snapshot.partitions && (
            <div className="grid grid-cols-2 gap-2 mb-3">
              {(['A', 'B'] as PartitionId[]).map((pid) => {
                const p = snapshot.partitions![pid];
                const isSelected = activeQueueTab === pid;
                const isA = pid === 'A';
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setActiveQueueTab(pid)}
                    className={`rounded-xl border p-2 text-left transition-all cursor-pointer ${
                      isSelected
                        ? isA
                          ? 'border-orange-400 bg-orange-50/80 dark:bg-orange-500/15 ring-1 ring-orange-400/50'
                          : 'border-indigo-400 bg-indigo-50/80 dark:bg-indigo-500/15 ring-1 ring-indigo-400/50'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-0.5">
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded text-white ${
                          isA ? 'bg-orange-500' : 'bg-indigo-600'
                        }`}
                      >
                        队列 {pid} ({p.nodeCount}机)
                      </span>
                      <span className="text-[11px] font-mono-num font-bold text-slate-800 dark:text-slate-200">
                        {p.utilization.toFixed(0)}% 用
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono-num text-slate-600 dark:text-slate-400 mt-1">
                      <span>队 {p.queuedJobsCount}</span>
                      <span>均等 {formatWait(p.avgWait)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Head-of-Line Alert Box */}
          {activeDiag ? (
            <div
              className={`rounded-xl border p-3 mb-3 text-xs ${
                activeDiag.infeasiblePartition
                  ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-500/60 text-rose-950 dark:text-rose-100'
                  : activeDiag.blockedByFragmentation
                  ? 'bg-orange-50 dark:bg-orange-950/50 border-orange-300 dark:border-orange-500/60 text-orange-950 dark:text-orange-100'
                  : 'bg-slate-50 dark:bg-slate-950/90 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="flex items-start gap-2">
                <AlertOctagon
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    activeDiag.infeasiblePartition
                      ? 'text-rose-600 dark:text-rose-400'
                      : activeDiag.blockedByFragmentation
                      ? 'text-orange-600 dark:text-orange-400'
                      : 'text-sky-600 dark:text-sky-400'
                  }`}
                />
                <div className="space-y-1">
                  <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                    <span>
                      {snapshot.partitionEnabled ? `队列 ${activeQueueTab} ` : ''}队首 #
                      {activeDiag.job.id} ({activeDiag.job.gpus}卡 / 需 {activeDiag.neededNodes} 整机)
                    </span>
                    <span className="font-mono-num text-[11px] text-amber-700 dark:text-amber-300">
                      已等 {formatWait(activeDiag.waitedMinutes)}
                    </span>
                  </div>
                  {activeDiag.infeasiblePartition ? (
                    <p className="text-[11px] leading-relaxed text-rose-800 dark:text-rose-200">
                      <strong>分区容量不足！</strong>该分区节点总数少于该任务所需的{' '}
                      {activeDiag.neededNodes} 台整机，请调大该队列节点配比或点击「按算力自动配比」。
                    </p>
                  ) : activeDiag.blockedByFragmentation ? (
                    <p className="text-[11px] leading-relaxed text-orange-900/90 dark:text-orange-200/90">
                      <strong>碎卡阻塞！</strong>当前池总空闲{' '}
                      <span className="font-mono-num font-bold">{activePoolFreeGpus}</span> 卡（已大于所需{' '}
                      {activeDiag.job.gpus} 卡），但仅有{' '}
                      <span className="font-mono-num font-bold">{activeDiag.freeWholeNodes}</span> 台纯空闲整机（缺{' '}
                      {activeDiag.shortfallNodes} 台）——其余{' '}
                      <span className="font-mono-num font-bold">{activeDiag.strandedGpusCount}</span>{' '}
                      张空卡散落在{' '}
                      <span className="font-mono-num font-bold">{activeDiag.fragmentedNodesCount}</span>{' '}
                      台碎卡污染节点上无法拼凑！
                    </p>
                  ) : (
                    <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                      当前池可用整机{' '}
                      <span className="font-mono-num text-slate-900 dark:text-slate-200">
                        {activeDiag.freeWholeNodes}
                      </span>{' '}
                      / {activeDiag.neededNodes} 台，总空闲卡 {activePoolFreeGpus} 卡（其中碎卡受阻空卡{' '}
                      {activeDiag.strandedGpusCount} 卡）。
                    </p>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 dark:border-slate-800 bg-emerald-50/70 dark:bg-slate-950/70 p-3 mb-3 text-xs text-emerald-700 dark:text-emerald-300/90">
              {snapshot.partitionEnabled ? `队列 ${activeQueueTab} ` : '当前队列'}空闲，所有到达任务均已立即调度上卡。
            </div>
          )}

          {/* Queue list preview */}
          <div className="flex-1 overflow-y-auto max-h-[185px] space-y-1.5 pr-1">
            {activeQueuePreview.map((job, idx) => {
              const meta = CATEGORY_MAP[job.category];
              const waited = Math.max(0, snapshot.time - job.arrivalTime);
              return (
                <div
                  key={job.id}
                  className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-950/80 border border-slate-200/90 dark:border-slate-800/80 px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono-num text-slate-400 dark:text-slate-500 w-4">
                      {idx === 0 ? '▸' : `#${idx + 1}`}
                    </span>
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {job.gpus}卡
                    </span>
                    <span className="text-slate-500 font-mono-num">
                      {job.nodesRequired > 1 ? `(${job.nodesRequired}机)` : '(单机)'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono-num">
                    <span className="text-slate-500">预计跑 {formatDurationShort(job.duration)}</span>
                    <span
                      className={`font-semibold ${
                        waited > 30
                          ? 'text-rose-600 dark:text-rose-400'
                          : waited > 10
                          ? 'text-amber-600 dark:text-amber-300'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      等 {formatWait(waited)}
                    </span>
                  </div>
                </div>
              );
            })}
            {activeQueueTotal > activeQueuePreview.length && (
              <div className="text-center text-[11px] text-slate-500 py-1 font-mono-num">
                … 还有 {activeQueueTotal - activeQueuePreview.length} 个排队任务
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
