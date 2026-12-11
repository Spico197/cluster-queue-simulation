import React, { useRef, useState } from 'react';
import { JOB_CATEGORIES, JobCategoryId, RatioMode, SimConfig } from '../simulation/types';
import { computeArrivalRates } from '../simulation/engine';
import { Sliders, Sparkles } from 'lucide-react';

interface MultiRatioSliderProps {
  config: SimConfig;
  onChangeRatios: (ratios: Record<JobCategoryId, number>) => void;
  onChangeRatioMode: (mode: RatioMode) => void;
}

interface Preset {
  name: string;
  desc: string;
  ratios: Record<JobCategoryId, number>;
}

const PRESETS: Preset[] = [
  {
    name: 'Acme 真实轨迹 (默认 · 70% 碎卡数)',
    desc: '参考上海 AI Lab Acme (NSDI\'24) Kalos/Seren 论文：<8卡 70%、8卡 22%、>8卡合计 8%（其中 512卡 0.1%、256卡 0.3%、128卡 0.6%）',
    ratios: { frag: 70, g8: 22, g16: 3.8, g32: 2, g64: 1.2, g128: 0.6, g256: 0.3, g512: 0.1 },
  },
  {
    name: '纯净大模型 (0% 碎卡)',
    desc: '无碎卡基线对照（同样保持真实多机递减结构）',
    ratios: { frag: 0, g8: 68, g16: 14, g32: 7.5, g64: 5, g128: 3, g256: 1.8, g512: 0.7 },
  },
  {
    name: '高频碎卡压测 (85% 碎卡数)',
    desc: '大量调试/评测/推理碎卡与大模型训练混部',
    ratios: { frag: 85, g8: 11, g16: 1.6, g32: 1, g64: 0.6, g128: 0.4, g256: 0.3, g512: 0.1 },
  },
  {
    name: '均衡多规格 (各档接近)',
    desc: '适合在「按算力占比」或压测多档并行时使用',
    ratios: { frag: 16, g8: 14, g16: 12, g32: 12, g64: 12, g128: 12, g256: 12, g512: 10 },
  },
];

function fmtPct(v: number): string {
  const rounded = Math.round(v * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

export const MultiRatioSlider: React.FC<MultiRatioSliderProps> = ({
  config,
  onChangeRatios,
  onChangeRatioMode,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [draggingHandle, setDraggingHandle] = useState<number | null>(null);

  // Convert to exact tenths (0..1000) to avoid floating-point drift
  const tenthsValues = JOB_CATEGORIES.map((c) => Math.round((config.ratios[c.id] || 0) * 10));
  const boundariesTenths: number[] = [];
  let acc = 0;
  for (let i = 0; i < JOB_CATEGORIES.length - 1; i++) {
    acc += tenthsValues[i];
    boundariesTenths.push(acc);
  }

  const { gpuShares, jobShares } = computeArrivalRates(config);

  const commitBoundariesTenths = (newBounds: number[]) => {
    const nextRatios = { ...config.ratios };
    let prev = 0;
    for (let i = 0; i < JOB_CATEGORIES.length; i++) {
      const curr = i < newBounds.length ? newBounds[i] : 1000;
      nextRatios[JOB_CATEGORIES[i].id] = Math.max(0, curr - prev) / 10;
      prev = curr;
    }
    onChangeRatios(nextRatios);
  };

  const updateBoundary = (handleIdx: number, clientX: number) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const rawTenths = ((clientX - rect.left) / rect.width) * 1000;

    const minB = handleIdx === 0 ? 0 : boundariesTenths[handleIdx - 1];
    const maxB = handleIdx === boundariesTenths.length - 1 ? 1000 : boundariesTenths[handleIdx + 1];
    // Snap to 0.5% (5 tenths) on coarse drags, or 0.1% (1 tenth) when interval is small
    const stepTenths = maxB - minB <= 50 ? 1 : 5;
    const snapped = Math.round(rawTenths / stepTenths) * stepTenths;
    const clamped = Math.max(minB, Math.min(maxB, snapped));

    const newBounds = [...boundariesTenths];
    newBounds[handleIdx] = clamped;
    commitBoundariesTenths(newBounds);
  };

  const handlePointerDown = (handleIdx: number, e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingHandle(handleIdx);
    updateBoundary(handleIdx, e.clientX);
  };

  const handlePointerMove = (handleIdx: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingHandle !== handleIdx) return;
    updateBoundary(handleIdx, e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingHandle !== null) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setDraggingHandle(null);
    }
  };

  // Fine-tune a single category at 0.1% precision while redistributing delta across others (exact sum = 1000 tenths)
  const setSingleCategoryValue = (catId: JobCategoryId, targetPct: number) => {
    if (!Number.isFinite(targetPct)) return;
    const clampedTenths = Math.max(0, Math.min(1000, Math.round(targetPct * 10)));
    const oldTenths = Math.round((config.ratios[catId] || 0) * 10);
    if (clampedTenths === oldTenths) return;

    const nextTenths: Record<JobCategoryId, number> = {} as Record<JobCategoryId, number>;
    for (const c of JOB_CATEGORIES) {
      nextTenths[c.id] = Math.round((config.ratios[c.id] || 0) * 10);
    }
    nextTenths[catId] = clampedTenths;

    const others = JOB_CATEGORIES.map((c) => c.id).filter((id) => id !== catId);
    const othersSum = others.reduce((s, id) => s + nextTenths[id], 0);
    const targetOthersSum = 1000 - clampedTenths;

    if (othersSum === 0) {
      const base = Math.floor(targetOthersSum / others.length);
      let leftover = targetOthersSum - base * others.length;
      for (const id of others) {
        nextTenths[id] = base + (leftover > 0 ? 1 : 0);
        if (leftover > 0) leftover--;
      }
    } else {
      let assigned = 0;
      const floored = others.map((id) => {
        const exact = (nextTenths[id] / othersSum) * targetOthersSum;
        const val = Math.floor(exact);
        return { id, val, frac: exact - val };
      });
      for (const item of floored) {
        nextTenths[item.id] = item.val;
        assigned += item.val;
      }
      const remainder = targetOthersSum - assigned;
      floored.sort((a, b) => b.frac - a.frac);
      for (let i = 0; i < remainder && i < floored.length; i++) {
        nextTenths[floored[i].id]++;
      }
    }

    const nextRatios = {} as Record<JobCategoryId, number>;
    for (const c of JOB_CATEGORIES) {
      nextRatios[c.id] = nextTenths[c.id] / 10;
    }
    onChangeRatios(nextRatios);
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 md:p-5 shadow-sm dark:shadow-xl dark:shadow-black/30 backdrop-blur transition-colors">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-500/12 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400 border border-orange-500/25 dark:border-orange-500/30">
            <Sliders className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
              任务规格比例调节条
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                （支持 0.1% 精细占比，拖动滑块或用下方微调调整 8 类任务占比，总和恒为 100%）
              </span>
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950/90 p-0.5 border border-slate-200 dark:border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => onChangeRatioMode('jobCount')}
              className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                config.ratioMode === 'jobCount'
                  ? 'bg-white dark:bg-sky-500/20 text-sky-600 dark:text-sky-300 border border-sky-300 dark:border-sky-500/40 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
              }`}
              title="滑动条比例代表各规格任务占提交任务总数的比例（默认）"
            >
              按任务数量占比（默认）
            </button>
            <button
              type="button"
              onClick={() => onChangeRatioMode('gpuShare')}
              className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                config.ratioMode === 'gpuShare'
                  ? 'bg-white dark:bg-orange-500/20 text-orange-600 dark:text-orange-300 border border-orange-300 dark:border-orange-500/40 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
              }`}
              title="滑动条比例代表各规格任务占总算力（卡·小时）的比例"
            >
              按算力(卡时)占比
            </button>
          </div>
        </div>
      </div>

      {/* Presets Row */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mr-1">
          <Sparkles className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
          快速场景：
        </span>
        {PRESETS.map((preset) => {
          const isActive = JOB_CATEGORIES.every(
            (c) => Math.abs((config.ratios[c.id] || 0) - preset.ratios[c.id]) < 0.05
          );
          return (
            <button
              key={preset.name}
              type="button"
              onClick={() => onChangeRatios(preset.ratios)}
              title={preset.desc}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
                isActive
                  ? 'bg-orange-50 dark:bg-orange-500/20 border-orange-400 dark:border-orange-500/60 text-orange-700 dark:text-orange-200 shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {preset.name}
            </button>
          );
        })}
      </div>

      {/* BIG 8-SEGMENT MULTI-THUMB SLIDER */}
      <div className="relative pt-7 pb-3 select-none">
        <div
          ref={trackRef}
          className="relative h-14 w-full rounded-xl bg-slate-200 dark:bg-slate-950 border border-slate-300 dark:border-slate-700/80 flex overflow-hidden shadow-inner"
        >
          {JOB_CATEGORIES.map((cat) => {
            const pct = config.ratios[cat.id] || 0;
            const isFrag = cat.id === 'frag';
            return (
              <div
                key={cat.id}
                style={{
                  width: `${pct}%`,
                  backgroundColor: cat.color,
                }}
                className={`relative h-full flex flex-col items-center justify-center overflow-hidden transition-[filter] duration-150 ${
                  isFrag
                    ? 'shadow-[inset_0_0_24px_rgba(255,255,255,0.22)]'
                    : 'opacity-95 hover:opacity-100'
                }`}
              >
                {isFrag && pct > 0 && (
                  <div
                    className="absolute inset-0 opacity-20 pointer-events-none"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(45deg, #fff 0, #fff 2px, transparent 2px, transparent 8px)',
                    }}
                  />
                )}
                {pct >= 6 && (
                  <div className="relative z-10 text-center px-1 leading-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]">
                    <div className="text-[11px] font-bold text-white whitespace-nowrap">
                      {cat.shortLabel}
                    </div>
                    <div className="text-xs font-mono-num font-extrabold text-white/95">
                      {fmtPct(pct)}
                    </div>
                  </div>
                )}
                {pct >= 3 && pct < 6 && (
                  <div className="relative z-10 text-[10px] font-mono-num font-bold text-white drop-shadow">
                    {fmtPct(pct)}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 7 Draggable Thumbs / Dividers */}
        {boundariesTenths.map((posTenths, idx) => {
          const pos = posTenths / 10;
          const leftCat = JOB_CATEGORIES[idx];
          const rightCat = JOB_CATEGORIES[idx + 1];
          const isDragging = draggingHandle === idx;

          let stackOffset = 0;
          for (let j = 0; j < idx; j++) {
            if (Math.abs(boundariesTenths[j] - posTenths) < 8) stackOffset++;
          }

          return (
            <div
              key={`${leftCat.id}-${rightCat.id}`}
              role="slider"
              aria-label={`调整 ${leftCat.shortLabel} 与 ${rightCat.shortLabel} 边界`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pos}
              tabIndex={0}
              onPointerDown={(e) => handlePointerDown(idx, e)}
              onPointerMove={(e) => handlePointerMove(idx, e)}
              onPointerUp={handlePointerUp}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  const step = e.shiftKey ? 10 : 1; // 1% or 0.1%
                  const dir = e.key === 'ArrowRight' ? step : -step;
                  const minB = idx === 0 ? 0 : boundariesTenths[idx - 1];
                  const maxB =
                    idx === boundariesTenths.length - 1 ? 1000 : boundariesTenths[idx + 1];
                  const target = Math.max(minB, Math.min(maxB, posTenths + dir));
                  const newB = [...boundariesTenths];
                  newB[idx] = target;
                  commitBoundariesTenths(newB);
                }
              }}
              style={{
                left: `${pos}%`,
                zIndex: isDragging ? 40 : 20 + idx,
              }}
              className="group absolute top-5 bottom-1 -translate-x-1/2 w-4 flex flex-col items-center justify-center cursor-ew-resize touch-none focus:outline-none"
            >
              <div
                className={`pointer-events-none absolute -top-6 whitespace-nowrap rounded-md px-2 py-0.5 text-[10px] font-mono-num font-semibold shadow-lg border transition-opacity ${
                  isDragging
                    ? 'opacity-100 bg-slate-900 text-white border-orange-400/80'
                    : 'opacity-0 group-hover:opacity-100 bg-slate-900/95 text-slate-100 border-slate-700'
                }`}
              >
                {leftCat.shortLabel} {fmtPct(config.ratios[leftCat.id])} | {rightCat.shortLabel}{' '}
                {fmtPct(config.ratios[rightCat.id])}
              </div>

              <div
                style={{ transform: stackOffset ? `translateY(${stackOffset * 2}px)` : undefined }}
                className={`w-3 h-16 rounded-full border-2 flex items-center justify-center transition-all shadow-md ${
                  isDragging
                    ? 'bg-white border-orange-500 scale-110 shadow-orange-500/40'
                    : 'bg-white dark:bg-slate-900 border-slate-700 dark:border-slate-200/90 group-hover:bg-orange-50 dark:group-hover:bg-white group-hover:border-orange-500 dark:group-hover:border-orange-300 group-hover:scale-105'
                }`}
              >
                <div className="flex gap-0.5">
                  <span
                    className={`w-0.5 h-4 rounded-full ${
                      isDragging
                        ? 'bg-orange-600'
                        : 'bg-slate-500 dark:bg-slate-400 group-hover:bg-slate-800'
                    }`}
                  />
                  <span
                    className={`w-0.5 h-4 rounded-full ${
                      isDragging
                        ? 'bg-orange-600'
                        : 'bg-slate-500 dark:bg-slate-400 group-hover:bg-slate-800'
                    }`}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 8 Category Breakdown Cards with 0.1% Fine-Tune Controls */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 mt-2">
        {JOB_CATEGORIES.map((cat) => {
          const val = Math.round((config.ratios[cat.id] || 0) * 10) / 10;
          const isFrag = cat.id === 'frag';
          const stepDelta = val <= 3 ? 0.1 : 1;
          const secondaryLabel =
            config.ratioMode === 'gpuShare'
              ? `任务数 ${(jobShares[cat.id] * 100).toFixed(1)}%`
              : `算力 ${(gpuShares[cat.id] * 100).toFixed(1)}%`;

          return (
            <div
              key={cat.id}
              className={`rounded-xl border px-2 py-2 transition-colors ${
                isFrag
                  ? 'bg-orange-50/90 dark:bg-orange-950/30 border-orange-300 dark:border-orange-500/40'
                  : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800/90 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1 mb-1">
                <div className="flex items-center gap-1 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: cat.color }}
                  />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {cat.shortLabel}
                  </span>
                </div>
                <span className="text-[10px] text-slate-500 font-mono-num">
                  {isFrag ? '<8卡' : `${cat.gpus / 8}机`}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSingleCategoryValue(cat.id, val - (val <= 3.05 ? 0.1 : 1))}
                  disabled={val <= 0}
                  className="w-5 h-6 rounded bg-slate-200/90 dark:bg-slate-800/90 hover:bg-slate-300 dark:hover:bg-slate-700 disabled:opacity-30 text-slate-800 dark:text-slate-200 text-xs font-bold flex items-center justify-center cursor-pointer"
                  aria-label={`减少 ${cat.shortLabel} 比例`}
                >
                  -
                </button>
                <div className="relative flex-1 min-w-0">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    value={val}
                    onChange={(e) => setSingleCategoryValue(cat.id, Number(e.target.value))}
                    className="w-full h-6 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700/80 text-center text-[11px] font-mono-num font-bold text-slate-900 dark:text-slate-100 focus:border-orange-400 focus:outline-none pr-3"
                  />
                  <span className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-[9px] text-slate-400 dark:text-slate-500">
                    %
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSingleCategoryValue(cat.id, val + stepDelta)}
                  disabled={val >= 100}
                  className="w-5 h-6 rounded bg-slate-200/90 dark:bg-slate-800/90 hover:bg-slate-300 dark:hover:bg-slate-700 disabled:opacity-30 text-slate-800 dark:text-slate-200 text-xs font-bold flex items-center justify-center cursor-pointer"
                  aria-label={`增加 ${cat.shortLabel} 比例`}
                >
                  +
                </button>
              </div>

              <div className="mt-1 text-[10px] font-mono-num text-slate-500 dark:text-slate-400 text-center truncate">
                {secondaryLabel}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
