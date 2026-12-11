import React, { useMemo, useState } from 'react';
import {
  CATEGORY_MAP,
  ClusterNode,
  Job,
  PartitionStats,
  SimSnapshot,
} from '../simulation/types';
import { Eye, Grid, LayoutGrid, ArrowUpDown } from 'lucide-react';
import { formatWait } from './KpiCards';
import { formatDurationShort } from '../simulation/duration';

interface ClusterMapProps {
  snapshot: SimSnapshot;
  getRunningJob: (jobId: number) => Job | undefined;
}

type ViewMode = 'all' | 'frag_xray';
type SortMode = 'physical' | 'status';

const STATUS_ORDER: Record<ClusterNode['status'], number> = {
  frag_partial: 0,
  frag_full: 1,
  full_job: 2,
  free: 3,
};

function sortNodesList(nodes: ClusterNode[], sortMode: SortMode): ClusterNode[] {
  if (sortMode === 'physical') return nodes;
  return [...nodes].sort((a, b) => {
    const diff = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    if (diff !== 0) return diff;
    if (a.status === 'frag_partial') return b.strandedGpus - a.strandedGpus;
    return a.id - b.id;
  });
}

export const ClusterMap: React.FC<ClusterMapProps> = ({ snapshot, getRunningJob }) => {
  const [viewMode, setViewMode] = useState<ViewMode>('all');
  const [sortMode, setSortMode] = useState<SortMode>('physical');
  const [hoveredNodeId, setHoveredNodeId] = useState<number | null>(null);

  const displayedNodes = useMemo(
    () => sortNodesList(snapshot.nodes, sortMode),
    [snapshot.nodes, sortMode]
  );

  const nodesA = useMemo(
    () =>
      snapshot.partitionEnabled
        ? sortNodesList(
            snapshot.nodes.filter((n) => n.partition === 'A'),
            sortMode
          )
        : [],
    [snapshot.nodes, snapshot.partitionEnabled, sortMode]
  );

  const nodesB = useMemo(
    () =>
      snapshot.partitionEnabled
        ? sortNodesList(
            snapshot.nodes.filter((n) => n.partition === 'B'),
            sortMode
          )
        : [],
    [snapshot.nodes, snapshot.partitionEnabled, sortMode]
  );

  const hoveredNode = useMemo(() => {
    if (hoveredNodeId === null) return null;
    return snapshot.nodes.find((n) => n.id === hoveredNodeId) ?? null;
  }, [snapshot.nodes, hoveredNodeId]);

  const isCompact = snapshot.nodeCount > 192;

  const fragPartialPct = (snapshot.fragPartialNodes / snapshot.nodeCount) * 100;
  const fragFullPct = (snapshot.fragFullNodes / snapshot.nodeCount) * 100;
  const fullJobPct = (snapshot.fullJobNodes / snapshot.nodeCount) * 100;
  const freePct = (snapshot.freeWholeNodes / snapshot.nodeCount) * 100;

  const renderNodeTile = (node: ClusterNode) => {
    const isFragPartial = node.status === 'frag_partial';
    const isFragFull = node.status === 'frag_full';
    const isFullJob = node.status === 'full_job';
    const isHovered = hoveredNodeId === node.id;

    const tileBorder = isFragPartial
      ? 'border-orange-400 dark:border-orange-500/80 bg-orange-50/90 dark:bg-orange-950/30 shadow-[0_0_8px_rgba(249,115,22,0.18)]'
      : isFragFull
      ? 'border-amber-400 dark:border-amber-500/70 bg-amber-50/80 dark:bg-amber-950/25'
      : isFullJob
      ? viewMode === 'frag_xray'
        ? 'border-slate-200 dark:border-slate-800/60 bg-slate-100/60 dark:bg-slate-900/35 opacity-40'
        : 'border-slate-300/90 dark:border-slate-700/70 bg-white dark:bg-slate-900/80'
      : viewMode === 'frag_xray'
      ? 'border-slate-200/70 dark:border-slate-800/40 bg-slate-50/70 dark:bg-slate-950/60 opacity-45'
      : 'border-slate-200 dark:border-slate-800/90 bg-white/80 dark:bg-slate-900/40';

    return (
      <div
        key={node.id}
        onMouseEnter={() => setHoveredNodeId(node.id)}
        onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
        className={`rounded-md border p-1 transition-all cursor-crosshair ${tileBorder} ${
          isHovered ? 'ring-2 ring-slate-900 dark:ring-white scale-[1.06] z-10' : ''
        }`}
      >
        {!isCompact && (
          <div className="flex items-center justify-between mb-1 px-0.5 leading-none">
            <span className="text-[9px] font-mono-num text-slate-400 dark:text-slate-500">
              N{node.id.toString().padStart(2, '0')}
            </span>
            {isFragPartial && (
              <span className="text-[8px] font-mono-num font-bold text-orange-600 dark:text-orange-300">
                -{node.strandedGpus}空
              </span>
            )}
            {isFragFull && (
              <span className="text-[8px] font-mono-num font-bold text-amber-700 dark:text-amber-300">
                碎满
              </span>
            )}
            {isFullJob && viewMode === 'all' && node.slots[0].category && (
              <span className="text-[8px] font-mono-num text-slate-500 dark:text-slate-400">
                {CATEGORY_MAP[node.slots[0].category].shortLabel}
              </span>
            )}
          </div>
        )}

        <div className="grid grid-cols-4 gap-0.5">
          {node.slots.map((slot, sIdx) => {
            const isEmpty = slot.jobId === null;
            if (isEmpty) {
              if (isFragPartial) {
                return (
                  <div
                    key={sIdx}
                    className={`${
                      isCompact ? 'h-1.5' : 'h-2.5'
                    } rounded-[2px] stranded-hatch border border-amber-500/50 dark:border-amber-500/40`}
                  />
                );
              }
              return (
                <div
                  key={sIdx}
                  className={`${
                    isCompact ? 'h-1.5' : 'h-2.5'
                  } rounded-[2px] bg-slate-200 dark:bg-slate-800/80`}
                />
              );
            }

            const catMeta = slot.category ? CATEGORY_MAP[slot.category] : null;
            const dimmed = viewMode === 'frag_xray' && !slot.isFractional;

            return (
              <div
                key={sIdx}
                style={{
                  backgroundColor: dimmed ? undefined : catMeta?.color ?? '#64748b',
                }}
                className={`${isCompact ? 'h-1.5' : 'h-2.5'} rounded-[2px] ${
                  dimmed
                    ? 'bg-slate-300 dark:bg-slate-700'
                    : slot.isFractional
                    ? 'brightness-105 dark:brightness-110'
                    : 'opacity-90 dark:opacity-85'
                }`}
              />
            );
          })}
        </div>
      </div>
    );
  };

  const renderPartitionSection = (
    partStats: PartitionStats,
    partNodes: ClusterNode[],
    accent: 'orange' | 'indigo'
  ) => {
    const isOrange = accent === 'orange';
    return (
      <div
        className={`rounded-xl border p-2.5 space-y-2 ${
          isOrange
            ? 'border-orange-300/80 dark:border-orange-500/40 bg-orange-50/40 dark:bg-orange-950/15'
            : 'border-indigo-300/80 dark:border-indigo-500/40 bg-indigo-50/40 dark:bg-indigo-950/15'
        }`}
      >
        {/* Partition Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-2 py-0.5 rounded-md text-[11px] font-bold text-white ${
                isOrange ? 'bg-orange-500' : 'bg-indigo-600'
              }`}
            >
              队列 {partStats.id} 节点池
            </span>
            <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
              {partStats.nodeCount} 节点 · {partStats.totalGpus} 卡
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              承接：{partStats.categories.map((id) => CATEGORY_MAP[id].shortLabel).join(' / ')}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 font-mono-num text-[11px]">
            <span className="text-slate-600 dark:text-slate-300">
              利用率 <strong>{partStats.utilization.toFixed(1)}%</strong>
            </span>
            <span className="text-orange-600 dark:text-orange-300">
              受阻空卡 <strong>{partStats.strandedGpus}</strong>
            </span>
            <span className="text-emerald-700 dark:text-emerald-300">
              空闲整机 <strong>{partStats.freeWholeNodes}</strong>
            </span>
            <span className="text-slate-600 dark:text-slate-300">
              排队 <strong>{partStats.queuedJobsCount}</strong> · 均等{' '}
              <strong>{formatWait(partStats.avgWait)}</strong>
            </span>
          </div>
        </div>

        {/* Partition Node Grid */}
        <div
          className={`grid gap-1.5 p-2 rounded-lg bg-slate-100/85 dark:bg-slate-950/85 border border-slate-200/80 dark:border-slate-800/80 max-h-[260px] overflow-y-auto ${
            isCompact
              ? 'grid-cols-8 sm:grid-cols-12 md:grid-cols-16'
              : 'grid-cols-4 sm:grid-cols-8 md:grid-cols-12 lg:grid-cols-16'
          }`}
        >
          {partNodes.map(renderNodeTile)}
        </div>
      </div>
    );
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 md:p-5 shadow-sm dark:shadow-xl dark:shadow-black/30 flex flex-col transition-colors">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-500/12 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400 border border-orange-500/25 dark:border-orange-500/35">
            <LayoutGrid className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
              集群碎卡分布全景面板 ({snapshot.nodeCount} 节点 × 8 卡 = {snapshot.totalGpus} GPU)
              {snapshot.partitionEnabled && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/40">
                  双队列物理隔离视图
                </span>
              )}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              每格代表 1 台 8 卡节点；橙色框为被碎卡切分的节点，斜纹格为无法供整机任务使用的「受阻空卡」
            </p>
          </div>
        </div>

        {/* View & Sort toggles */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('all')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                viewMode === 'all'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Grid className="w-3 h-3" />
              全任务视图
            </button>
            <button
              type="button"
              onClick={() => setViewMode('frag_xray')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                viewMode === 'frag_xray'
                  ? 'bg-orange-50 dark:bg-orange-500/25 text-orange-700 dark:text-orange-200 border border-orange-300 dark:border-orange-500/40 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Eye className="w-3 h-3" />
              碎卡透视模式
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSortMode((s) => (s === 'physical' ? 'status' : 'physical'))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-xs text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
            title="切换按物理机架顺序或按节点碎卡状态归类"
          >
            <ArrowUpDown className="w-3 h-3 text-sky-600 dark:text-sky-400" />
            {sortMode === 'physical' ? '物理节点序' : '按碎卡状态归类'}
          </button>
        </div>
      </div>

      {/* Node Status Stacked Distribution Bar */}
      <div className="mb-3 space-y-1.5">
        <div className="h-3 w-full rounded-full bg-slate-200 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 overflow-hidden flex">
          <div
            style={{ width: `${fragPartialPct}%` }}
            className="bg-orange-500 transition-all duration-200"
            title={`碎卡污染节点(含空卡): ${snapshot.fragPartialNodes}`}
          />
          <div
            style={{ width: `${fragFullPct}%` }}
            className="bg-amber-600 transition-all duration-200"
            title={`碎卡拼满节点(8/8): ${snapshot.fragFullNodes}`}
          />
          <div
            style={{ width: `${fullJobPct}%` }}
            className="bg-indigo-500/90 transition-all duration-200"
            title={`整机/多机任务节点: ${snapshot.fullJobNodes}`}
          />
          <div
            style={{ width: `${freePct}%` }}
            className="bg-slate-300 dark:bg-slate-800 transition-all duration-200"
            title={`纯空闲整节点: ${snapshot.freeWholeNodes}`}
          />
        </div>

        {/* Legend Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-orange-500 ring-1 ring-orange-400/60" />
              碎卡污染(含受阻空卡):
              <strong className="font-mono-num text-orange-600 dark:text-orange-300">
                {snapshot.fragPartialNodes}
              </strong>
              <span className="text-slate-500 font-mono-num">
                ({fragPartialPct.toFixed(0)}%)
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-600" />
              碎卡拼满(8/8):
              <strong className="font-mono-num text-amber-700 dark:text-amber-300">
                {snapshot.fragFullNodes}
              </strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500" />
              整机/多机任务:
              <strong className="font-mono-num text-indigo-700 dark:text-indigo-300">
                {snapshot.fullJobNodes}
              </strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-slate-200 dark:bg-slate-800 border border-slate-400 dark:border-slate-600" />
              纯空闲整机:
              <strong className="font-mono-num text-emerald-700 dark:text-emerald-300">
                {snapshot.freeWholeNodes}
              </strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm stranded-hatch border border-amber-500/70" />
              受阻空卡 ({snapshot.strandedGpus}卡)
            </span>
          </div>
        </div>
      </div>

      {/* Node Grid: Unified OR Split by Partition A / Partition B */}
      {snapshot.partitionEnabled && snapshot.partitions ? (
        <div className="space-y-3">
          {renderPartitionSection(snapshot.partitions.A, nodesA, 'orange')}
          {renderPartitionSection(snapshot.partitions.B, nodesB, 'indigo')}
        </div>
      ) : (
        <div
          className={`grid gap-1.5 p-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-950/85 border border-slate-200 dark:border-slate-800/90 max-h-[440px] overflow-y-auto ${
            isCompact
              ? 'grid-cols-8 sm:grid-cols-12 md:grid-cols-16'
              : 'grid-cols-4 sm:grid-cols-8 md:grid-cols-12 lg:grid-cols-16'
          }`}
        >
          {displayedNodes.map(renderNodeTile)}
        </div>
      )}

      {/* Pinned Node Inspector Footer */}
      <div className="mt-3 rounded-xl bg-slate-50 dark:bg-slate-950/90 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 min-h-[54px] flex flex-wrap items-center justify-between gap-2 text-xs">
        {hoveredNode ? (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono-num font-bold text-slate-900 dark:text-white bg-slate-200 dark:bg-slate-800 px-2 py-0.5 rounded">
                Node #{hoveredNode.id}
              </span>
              {hoveredNode.partition !== 'shared' && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[11px] font-bold text-white ${
                    hoveredNode.partition === 'A' ? 'bg-orange-500' : 'bg-indigo-600'
                  }`}
                >
                  队列 {hoveredNode.partition}
                </span>
              )}
              <span className="font-mono-num text-slate-700 dark:text-slate-300">
                已用 <strong>{hoveredNode.usedGpus}</strong> / 8 卡
              </span>
              {hoveredNode.status === 'frag_partial' && (
                <span className="px-2 py-0.5 rounded bg-orange-100 dark:bg-orange-500/20 text-orange-700 dark:text-orange-300 border border-orange-300 dark:border-orange-500/40 font-medium">
                  碎卡污染 · {hoveredNode.strandedGpus} 张空卡受阻
                </span>
              )}
              {hoveredNode.status === 'frag_full' && (
                <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40 font-medium">
                  碎卡拼满 (8/8)
                </span>
              )}
              {hoveredNode.status === 'free' && (
                <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-500/35 font-medium">
                  纯空闲整机 · 可接纳多机大模型任务
                </span>
              )}
              {hoveredNode.status === 'full_job' && (
                <span className="px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-500/40 font-medium">
                  整机/多机任务独占
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {hoveredNode.runningJobIds.length === 0 ? (
                <span className="text-slate-500">当前无运行任务</span>
              ) : (
                hoveredNode.runningJobIds.map((jid) => {
                  const j = getRunningJob(jid);
                  if (!j) return null;
                  const meta = CATEGORY_MAP[j.category];
                  const rem = Math.max(0, (j.endTime ?? snapshot.time) - snapshot.time);
                  return (
                    <span
                      key={jid}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono-num text-[11px]"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span className="text-slate-800 dark:text-slate-200">
                        #{j.id} ({j.gpus}卡{j.nodesRequired > 1 ? `/${j.nodesRequired}机` : ''})
                      </span>
                      <span className="text-slate-500">剩{formatDurationShort(rem)}</span>
                    </span>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between w-full text-slate-500 dark:text-slate-400 text-[11px]">
            <span>将鼠标悬停在任意节点方块上，可查看该节点 8 张 GPU 卡的具体任务归属与剩余时间</span>
            <span className="font-mono-num text-slate-500 hidden sm:inline">
              整机可用率 {freePct.toFixed(1)}% · 碎卡波及节点{' '}
              {(
                ((snapshot.fragPartialNodes + snapshot.fragFullNodes) / snapshot.nodeCount) *
                100
              ).toFixed(1)}
              %
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
