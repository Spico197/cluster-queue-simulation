import React, { useEffect, useRef, useState } from 'react';
import {
  CATEGORY_MAP,
  FragSizeProfile,
  JOB_CATEGORIES,
  JobCategoryId,
  PartitionConfig,
  PlacementPolicy,
  QueuePolicy,
  SimConfig,
} from '../simulation/types';
import {
  computeArrivalRates,
  computeAutoFitQueueANodes,
  getCategoryMinNodes,
} from '../simulation/engine';
import {
  AlertTriangle,
  Bookmark,
  Calendar,
  ChevronDown,
  Cpu,
  Download,
  FastForward,
  FileJson,
  FileSpreadsheet,
  Gauge,
  GitFork,
  Layers,
  List,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Server,
  SunMoon,
  Trash2,
  Wand2,
} from 'lucide-react';

interface ControlBarProps {
  config: SimConfig;
  isRunning: boolean;
  speed: number;
  simTime: number;
  tideMultiplier: number;
  effectiveOfferedLoadPct: number;
  hasBaseline: boolean;
  baselineLabel?: string;
  onToggleRun: () => void;
  onRestart: () => void;
  onReset: () => void;
  onFastForward: () => void;
  onChangeSpeed: (s: number) => void;
  onChangeConfig: (partial: Partial<SimConfig>) => void;
  onSaveBaseline: () => void;
  onClearBaseline: () => void;
  onExportReportJson: () => void;
  onExportTimeSeriesCsv: () => void;
  onExportJobLogsCsv: () => void;
}

const NODE_OPTIONS = [64, 96, 128, 192, 256, 384];
const SPEED_OPTIONS = [0.5, 1, 4, 15, 50];

interface SplitPreset {
  label: string;
  queueACategories: JobCategoryId[];
}

const SPLIT_PRESETS: SplitPreset[] = [
  { label: '仅隔离碎卡', queueACategories: ['frag'] },
  { label: '单机(≤8卡) vs 多机', queueACategories: ['frag', 'g8'] },
  { label: '中小(≤64卡) vs 大模型', queueACategories: ['frag', 'g8', 'g16', 'g32', 'g64'] },
];

export function formatSimTime(minutes: number): string {
  if (minutes < 60) {
    return `${minutes.toFixed(0)}m`;
  }
  const h = Math.floor(minutes / 60);
  const m = Math.floor(minutes % 60);
  if (h < 24) return `${h}h ${m.toString().padStart(2, '0')}m`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return `${d}d ${rh}h`;
}

const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export function formatCalendarClock(minutes: number): string {
  const dayIdx = Math.floor(Math.max(0, minutes) / 1440) % 7;
  const minsInDay = Math.floor(Math.max(0, minutes) % 1440);
  const hh = Math.floor(minsInDay / 60)
    .toString()
    .padStart(2, '0');
  const mm = (minsInDay % 60).toString().padStart(2, '0');
  return `${WEEKDAY_NAMES[dayIdx]} ${hh}:${mm}`;
}

export const ControlBar: React.FC<ControlBarProps> = ({
  config,
  isRunning,
  speed,
  simTime,
  tideMultiplier,
  effectiveOfferedLoadPct,
  hasBaseline,
  baselineLabel,
  onToggleRun,
  onRestart,
  onReset,
  onFastForward,
  onChangeSpeed,
  onChangeConfig,
  onSaveBaseline,
  onClearBaseline,
  onExportReportJson,
  onExportTimeSeriesCsv,
  onExportJobLogsCsv,
}) => {
  const [exportOpen, setExportOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [exportOpen]);

  const anyTideEnabled = config.tide.diurnalEnabled || config.tide.weekdayEnabled;
  const loadPct = Math.round(config.targetLoad * 100);
  const loadBadgeColor =
    loadPct > 120
      ? 'text-rose-600 dark:text-rose-400'
      : loadPct > 95
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-emerald-600 dark:text-emerald-300';

  const { gpuShares } = computeArrivalRates(config);
  const partition = config.partition;
  const aCatSet = new Set(partition.queueACategories);
  const queueACats = JOB_CATEGORIES.filter((c) => aCatSet.has(c.id));
  const queueBCats = JOB_CATEGORIES.filter((c) => !aCatSet.has(c.id));
  const aDemandPct = queueACats.reduce((s, c) => s + gpuShares[c.id] * 100, 0);
  const bDemandPct = queueBCats.reduce((s, c) => s + gpuShares[c.id] * 100, 0);

  const queueANodes = Math.max(1, Math.min(config.nodeCount - 1, partition.queueANodes));
  const queueBNodes = config.nodeCount - queueANodes;

  const infeasibleA = queueACats.filter(
    (c) => (config.ratios[c.id] || 0) > 0 && getCategoryMinNodes(c.id) > queueANodes
  );
  const infeasibleB = queueBCats.filter(
    (c) => (config.ratios[c.id] || 0) > 0 && getCategoryMinNodes(c.id) > queueBNodes
  );

  const updatePartition = (partial: Partial<PartitionConfig>) => {
    onChangeConfig({
      partition: {
        ...partition,
        ...partial,
      },
    });
  };

  const handleEnablePartition = (enabled: boolean) => {
    if (enabled && !partition.enabled) {
      // Auto-fit node split when enabling for the first time or when stale
      const candidate: SimConfig = {
        ...config,
        partition: { ...partition, enabled: true },
      };
      const autoA = computeAutoFitQueueANodes(candidate);
      onChangeConfig({
        partition: {
          ...partition,
          enabled: true,
          queueANodes: autoA,
        },
      });
    } else {
      updatePartition({ enabled });
    }
  };

  const handleToggleCategoryPartition = (catId: JobCategoryId) => {
    const inA = aCatSet.has(catId);
    let nextA: JobCategoryId[];
    if (inA) {
      // Keep at least 1 category in Queue A
      if (partition.queueACategories.length <= 1) return;
      nextA = partition.queueACategories.filter((id) => id !== catId);
    } else {
      // Keep at least 1 category in Queue B
      if (queueBCats.length <= 1) return;
      nextA = [...partition.queueACategories, catId];
    }
    const nextCfg: SimConfig = {
      ...config,
      partition: { ...partition, queueACategories: nextA },
    };
    const autoA = computeAutoFitQueueANodes(nextCfg);
    onChangeConfig({
      partition: {
        ...partition,
        queueACategories: nextA,
        queueANodes: autoA,
      },
    });
  };

  const handleApplySplitPreset = (catsA: JobCategoryId[]) => {
    const nextCfg: SimConfig = {
      ...config,
      partition: { ...partition, enabled: true, queueACategories: catsA },
    };
    const autoA = computeAutoFitQueueANodes(nextCfg);
    onChangeConfig({
      partition: {
        ...partition,
        enabled: true,
        queueACategories: catsA,
        queueANodes: autoA,
      },
    });
  };

  const handleChangeNodeCount = (n: number) => {
    const ratioA = partition.queueANodes / Math.max(1, config.nodeCount);
    const scaledA = Math.max(1, Math.min(n - 1, Math.round(n * ratioA)));
    onChangeConfig({
      nodeCount: n,
      partition: {
        ...partition,
        queueANodes: scaledA,
      },
    });
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 shadow-sm dark:shadow-xl dark:shadow-black/30 backdrop-blur space-y-4 transition-colors">
      {/* Top Action Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleRun}
            className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm transition-all cursor-pointer shadow-md ${
              isRunning
                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/25'
                : 'bg-gradient-to-r from-orange-500 to-rose-500 hover:from-orange-400 hover:to-rose-400 text-white shadow-orange-500/30'
            }`}
          >
            {isRunning ? (
              <>
                <Pause className="w-4 h-4 fill-current" />
                暂停模拟
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-current" />
                {simTime > 0 ? '继续模拟' : '启动模拟'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onRestart}
            title="清空所有运行中与排队中任务、重置时钟与统计，并立即从零重新开始模拟"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-sky-500/12 dark:bg-sky-500/15 hover:bg-sky-500/22 dark:hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 border border-sky-500/30 dark:border-sky-500/40 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            重新开始模拟
          </button>

          <button
            type="button"
            onClick={onFastForward}
            title="瞬间推进 7 模拟天，快速观察多天长尾任务下的稳态预期等待时间"
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
          >
            <FastForward className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            快进 +7天
          </button>

          <button
            type="button"
            onClick={onReset}
            title="清空所有任务并保持暂停"
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-medium bg-white dark:bg-slate-950/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            清空暂停
          </button>

          <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-950/90 p-1 border border-slate-200 dark:border-slate-800">
            <span className="px-2 text-[11px] text-slate-500">倍速</span>
            {SPEED_OPTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onChangeSpeed(s)}
                className={`px-2 py-1 rounded-lg text-xs font-mono-num font-semibold transition-all cursor-pointer ${
                  speed === s
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>

        {/* Right: Export, Baseline Compare & Clock */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Data Export Dropdown */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setExportOpen((v) => !v)}
              title="导出实验配置、时间序列与任务明细日志用于 Python / Excel 分析"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/35 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              导出数据
              <ChevronDown className="w-3 h-3 opacity-75" />
            </button>

            {exportOpen && (
              <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl shadow-black/15 dark:shadow-black/50 p-1.5 z-50">
                <button
                  type="button"
                  onClick={() => {
                    onExportReportJson();
                    setExportOpen(false);
                  }}
                  className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <FileJson className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      完整实验报告 (JSON)
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      含参数配置、汇总指标、分档统计与走势
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onExportTimeSeriesCsv();
                    setExportOpen(false);
                  }}
                  className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      时间序列走势 (CSV)
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      利用率、受阻空卡、排队长度与等待曲线
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onExportJobLogsCsv();
                    setExportOpen(false);
                  }}
                  className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <List className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      任务明细日志 (CSV)
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      逐任务到达/开始/等待/耗时，便于画 CDF
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {!hasBaseline ? (
            <button
              type="button"
              onClick={onSaveBaseline}
              disabled={simTime < 10}
              title="记录当前稳态指标作为基线，开启双队列或调整碎卡比例后可直接查看对比增幅"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 disabled:opacity-40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/35 transition-colors cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5" />
              记录当前为对比基线
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/40">
              <Bookmark className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 fill-indigo-400/40" />
              <span>基线：{baselineLabel}</span>
              <button
                type="button"
                onClick={onSaveBaseline}
                className="ml-1 text-[11px] text-indigo-600 dark:text-indigo-300 underline hover:text-indigo-900 dark:hover:text-white cursor-pointer"
              >
                更新
              </button>
              <button
                type="button"
                onClick={onClearBaseline}
                className="ml-0.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                title="清除基线"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span
              className={`w-2 h-2 rounded-full ${
                isRunning
                  ? 'bg-emerald-500 dark:bg-emerald-400 animate-pulse'
                  : 'bg-slate-400 dark:bg-slate-600'
              }`}
            />
            <span className="text-[11px] text-slate-500 dark:text-slate-400">模拟时钟</span>
            <span className="text-sm font-mono-num font-bold text-slate-900 dark:text-slate-100 min-w-[54px] text-right">
              {formatSimTime(simTime)}
            </span>
            {anyTideEnabled && (
              <span className="text-[11px] font-mono-num text-indigo-600 dark:text-indigo-300 border-l border-slate-300 dark:border-slate-700 pl-2">
                {formatCalendarClock(simTime)} · 瞬时 {Math.round(effectiveOfferedLoadPct)}% (×
                {tideMultiplier.toFixed(2)})
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Parameter Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-3 border-t border-slate-200/90 dark:border-slate-800/80">
        {/* Node Count N */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              集群节点数 (N)
            </span>
            <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">
              {config.nodeCount} 节点 · {config.nodeCount * 8} 卡
            </span>
          </div>
          <div className="grid grid-cols-6 gap-1">
            {NODE_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => handleChangeNodeCount(n)}
                className={`py-1 rounded-md text-[11px] font-mono-num font-semibold border transition-colors cursor-pointer ${
                  config.nodeCount === n
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-700 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        {/* Target Offered Load (40% ~ 200%) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              目标任务负载 (ρ)
            </span>
            <span className={`font-mono-num font-bold ${loadBadgeColor}`}>{loadPct}%</span>
          </div>
          <input
            type="range"
            min={40}
            max={200}
            step={5}
            value={loadPct}
            onChange={(e) => onChangeConfig({ targetLoad: Number(e.target.value) / 100 })}
            className="w-full accent-emerald-500 dark:accent-emerald-400 cursor-pointer h-2 bg-slate-200 dark:bg-slate-800 rounded-lg"
          />
          <div className="flex justify-between text-[10px] text-slate-500 font-mono-num">
            <span>40% 空闲</span>
            <span>100% 满载</span>
            <span>200% 严重过载</span>
          </div>
        </div>

        {/* Fractional Placement Policy */}
        <div className="space-y-1.5">
          <label className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-orange-500 dark:text-orange-400" />
            碎卡节点放置策略
          </label>
          <select
            value={config.placementPolicy}
            onChange={(e) =>
              onChangeConfig({ placementPolicy: e.target.value as PlacementPolicy })
            }
            className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700/90 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 focus:border-orange-400 focus:outline-none cursor-pointer"
          >
            <option value="binpack">紧凑装箱 (Bin-Pack - 抗碎片，默认)</option>
            <option value="random">随机放置 (Random - 易碎)</option>
            <option value="spread">分散均衡 (Spread - 最易碎)</option>
          </select>
        </div>

        {/* Queue Scheduling Policy */}
        <div className="space-y-1.5">
          <label className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
            队列调度策略
          </label>
          <select
            value={config.queuePolicy}
            onChange={(e) => onChangeConfig({ queuePolicy: e.target.value as QueuePolicy })}
            className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700/90 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 focus:border-purple-400 focus:outline-none cursor-pointer"
          >
            <option value="backfill">FIFO + 宽松回填 (默认，易致大任务饥饿)</option>
            <option value="reservation">EASY 排空预留 (防大任务饥饿)</option>
            <option value="fifo">严格 FIFO (队头阻塞显著)</option>
          </select>
        </div>

        {/* Fractional Size Profile */}
        <div className="space-y-1.5">
          <label className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-orange-500 inline-block" />
            碎卡粒度分布
          </label>
          <select
            value={config.fragSizeProfile}
            onChange={(e) =>
              onChangeConfig({ fragSizeProfile: e.target.value as FragSizeProfile })
            }
            className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700/90 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 focus:border-orange-400 focus:outline-none cursor-pointer"
          >
            <option value="micro">微碎 (1卡为主，均 1.6卡)</option>
            <option value="balanced">均衡 (1/2/4卡，均 2.0卡)</option>
            <option value="half">偏大碎卡 (4卡为主，均 3.4卡)</option>
          </select>
        </div>
      </div>

      {/* Time Tide Fluctuations Row (Default OFF) */}
      <div className="pt-3 border-t border-slate-200/90 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
            <SunMoon className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
            到达潮汐波动（默认关闭）
          </span>

          <button
            type="button"
            onClick={() =>
              onChangeConfig({
                tide: { ...config.tide, diurnalEnabled: !config.tide.diurnalEnabled },
              })
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
              config.tide.diurnalEnabled
                ? 'bg-amber-50 dark:bg-amber-500/20 border-amber-400 dark:border-amber-500/60 text-amber-800 dark:text-amber-200 shadow-xs'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
            title="开启后按 24 小时波动：凌晨 ~03:30 谷值 0.58×，下午 ~15:30 峰值 1.42×（全天均值保持为目标负载 ρ）"
          >
            <SunMoon className="w-3.5 h-3.5" />
            昼夜潮汐
            <span
              className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                config.tide.diurnalEnabled
                  ? 'bg-amber-500 text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
              }`}
            >
              {config.tide.diurnalEnabled ? '开' : '关'}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              onChangeConfig({
                tide: { ...config.tide, weekdayEnabled: !config.tide.weekdayEnabled },
              })
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
              config.tide.weekdayEnabled
                ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200 shadow-xs'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
            title="开启后按周周期波动：周一~周五 1.10×~1.22×，周末降至 ~0.60×（整周均值保持为目标负载 ρ）"
          >
            <Calendar className="w-3.5 h-3.5" />
            工作日潮汐
            <span
              className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                config.tide.weekdayEnabled
                  ? 'bg-sky-500 text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
              }`}
            >
              {config.tide.weekdayEnabled ? '开' : '关'}
            </span>
          </button>
        </div>

        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          {anyTideEnabled
            ? `已启用非齐次泊松潮汐（周均仍为 ${loadPct}%）：当前 ${formatCalendarClock(simTime)}，倍率 ×${tideMultiplier.toFixed(2)}`
            : '开启后可模拟白天高峰 / 夜间低谷、工作日繁忙 / 周末排空的真实集群波峰波谷'}
        </span>
      </div>

      {/* Dual-Queue Partitioning Section (default OFF) */}
      <div className="pt-3 border-t border-slate-200/90 dark:border-slate-800/80">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <GitFork className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              队列与节点池拆分实验
            </span>
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => handleEnablePartition(false)}
                className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                  !partition.enabled
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                不拆分 · 单队列共享池（默认）
              </button>
              <button
                type="button"
                onClick={() => handleEnablePartition(true)}
                className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                  partition.enabled
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                开启双队列分区隔离 (队列 A / 队列 B)
              </button>
            </div>
          </div>

          {!partition.enabled ? (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              开启后可将碎卡或任意规格拆入独立队列与专属节点池，对比隔离碎片与池化损耗的权衡
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">快速拆分：</span>
              {SPLIT_PRESETS.map((sp) => {
                const isSame =
                  sp.queueACategories.length === partition.queueACategories.length &&
                  sp.queueACategories.every((id) => aCatSet.has(id));
                return (
                  <button
                    key={sp.label}
                    type="button"
                    onClick={() => handleApplySplitPreset(sp.queueACategories)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                      isSame
                        ? 'bg-indigo-50 dark:bg-indigo-500/20 border-indigo-400 dark:border-indigo-500/60 text-indigo-700 dark:text-indigo-200'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    {sp.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Expanded Dual-Queue Partition Configurator */}
        {partition.enabled && (
          <div className="mt-3 rounded-xl border border-indigo-200/90 dark:border-indigo-500/35 bg-indigo-50/40 dark:bg-indigo-950/20 p-3.5 space-y-3">
            {/* Queue A vs Queue B Category Assignment */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Queue A Box */}
              <div className="rounded-xl border border-orange-300/80 dark:border-orange-500/40 bg-white/90 dark:bg-slate-950/70 p-3">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-orange-500 text-white">
                      队列 A
                    </span>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      专属节点池 {queueANodes} 机 ({queueANodes * 8}卡)
                    </span>
                  </div>
                  <span className="text-[11px] font-mono-num text-orange-600 dark:text-orange-300">
                    算力需求占 {aDemandPct.toFixed(1)}%
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {queueACats.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => handleToggleCategoryPartition(cat.id)}
                      disabled={queueACats.length <= 1}
                      title="点击移至队列 B"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-orange-50 dark:bg-orange-500/15 text-slate-800 dark:text-slate-100 border border-orange-300 dark:border-orange-500/45 hover:bg-orange-100 dark:hover:bg-orange-500/25 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                      {cat.shortLabel}
                      <span className="text-[10px] text-slate-400">→B</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Queue B Box */}
              <div className="rounded-xl border border-indigo-300/80 dark:border-indigo-500/40 bg-white/90 dark:bg-slate-950/70 p-3">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-600 text-white">
                      队列 B
                    </span>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      专属节点池 {queueBNodes} 机 ({queueBNodes * 8}卡)
                    </span>
                  </div>
                  <span className="text-[11px] font-mono-num text-indigo-600 dark:text-indigo-300">
                    算力需求占 {bDemandPct.toFixed(1)}%
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {queueBCats.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => handleToggleCategoryPartition(cat.id)}
                      disabled={queueBCats.length <= 1}
                      title="点击移至队列 A"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-slate-800 dark:text-slate-100 border border-indigo-300 dark:border-indigo-500/45 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                      {cat.shortLabel}
                      <span className="text-[10px] text-slate-400">→A</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Node Pool Split Slider + Auto-Fit */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
              <div className="flex-1 space-y-1">
                <div className="flex items-center justify-between text-xs font-mono-num">
                  <span className="text-orange-700 dark:text-orange-300 font-semibold">
                    队列 A：{queueANodes} 节点 ({((queueANodes / config.nodeCount) * 100).toFixed(0)}%)
                  </span>
                  <span className="text-slate-500 text-[11px] font-sans">
                    拖动调节两队列节点配比
                  </span>
                  <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                    队列 B：{queueBNodes} 节点 ({((queueBNodes / config.nodeCount) * 100).toFixed(0)}%)
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={config.nodeCount - 1}
                  step={1}
                  value={queueANodes}
                  onChange={(e) => updatePartition({ queueANodes: Number(e.target.value) })}
                  className="w-full accent-indigo-600 dark:accent-indigo-400 cursor-pointer h-2 bg-slate-200 dark:bg-slate-800 rounded-lg"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  updatePartition({ queueANodes: computeAutoFitQueueANodes(config) })
                }
                title="根据当前任务比例中队列 A 与队列 B 的算力占比自动分配节点数，并优先保证大任务可放下"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-500/45 shadow-xs transition-colors cursor-pointer shrink-0"
              >
                <Wand2 className="w-3.5 h-3.5" />
                按算力自动配比
              </button>
            </div>

            {/* Infeasible Partition Warning */}
            {(infeasibleA.length > 0 || infeasibleB.length > 0) && (
              <div className="flex items-center gap-2 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-500/50 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" />
                <div>
                  {infeasibleA.length > 0 && (
                    <span>
                      队列 A 仅 {queueANodes} 节点，无法容纳{' '}
                      <strong>
                        {infeasibleA.map((c) => `${CATEGORY_MAP[c.id].shortLabel}(需${getCategoryMinNodes(c.id)}机)`).join('、')}
                      </strong>
                      ；
                    </span>
                  )}
                  {infeasibleB.length > 0 && (
                    <span>
                      队列 B 仅 {queueBNodes} 节点，无法容纳{' '}
                      <strong>
                        {infeasibleB.map((c) => `${CATEGORY_MAP[c.id].shortLabel}(需${getCategoryMinNodes(c.id)}机)`).join('、')}
                      </strong>
                      ，请增大该队列节点数或点击「按算力自动配比」。
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
