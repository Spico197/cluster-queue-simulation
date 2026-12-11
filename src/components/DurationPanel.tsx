import React, { useMemo, useState } from 'react';
import { DurationConfig, JOB_CATEGORIES, JobCategoryId } from '../simulation/types';
import {
  DURATION_PRESETS,
  MIN_DURATION_MINUTES,
  formatDurationShort,
  getCategoryMeanDuration,
  truncatedLogNormalLogAxisDensity,
} from '../simulation/duration';
import { ChevronDown, ChevronUp, Clock, Sparkles } from 'lucide-react';

interface DurationPanelProps {
  duration: DurationConfig;
  onChangeDuration: (next: DurationConfig) => void;
}

const LOG_MIN = Math.log(MIN_DURATION_MINUTES);

function describeSigma(sigma: number): string {
  if (sigma <= 0.35) return '集中对称 (类正态)';
  if (sigma <= 0.7) return '轻度右偏';
  if (sigma <= 1.1) return '典型 GPU 集群重尾';
  return '极重长尾 (多短任务 + 长周期训练)';
}

export const DurationPanel: React.FC<DurationPanelProps> = ({ duration, onChangeDuration }) => {
  const [expanded, setExpanded] = useState(true);
  const [focusedCat, setFocusedCat] = useState<JobCategoryId | null>(null);

  const maxMinutes = duration.maxDurationDays * 1440;
  const logMax = Math.log(maxMinutes);

  // Build dynamic log-axis tick marks up to maxDurationDays
  const xTicks = useMemo(() => {
    const candidates = [
      { m: 5, label: '5m' },
      { m: 30, label: '30m' },
      { m: 120, label: '2h' },
      { m: 480, label: '8h' },
      { m: 1440, label: '1d' },
      { m: 4320, label: '3d' },
      { m: 10080, label: '7d' },
      { m: 20160, label: '14d' },
      { m: 43200, label: '30d' },
    ];
    const filtered = candidates.filter((c) => c.m <= maxMinutes * 1.001);
    const last = filtered[filtered.length - 1];
    if (!last || Math.abs(last.m - maxMinutes) / maxMinutes > 0.12) {
      filtered.push({ m: maxMinutes, label: `${duration.maxDurationDays}d` });
    }
    return filtered;
  }, [maxMinutes, duration.maxDurationDays]);

  // Sample exact truncated log-normal PDF curves on log-time axis
  const chartModel = useMemo(() => {
    const steps = 110;
    const xs: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const t = Math.exp(LOG_MIN + frac * (logMax - LOG_MIN));
      xs.push(t);
    }

    let globalMaxY = 0.05;
    const curves = JOB_CATEGORIES.map((cat) => {
      const med = Math.min(maxMinutes, duration.mediansMinutes[cat.id]);
      const ys = xs.map((t) =>
        truncatedLogNormalLogAxisDensity(t, med, duration.sigma, maxMinutes)
      );
      for (const y of ys) {
        if (y > globalMaxY) globalMaxY = y;
      }
      return { cat, med, ys };
    });

    return { xs, curves, globalMaxY };
  }, [duration, logMax, maxMinutes]);

  const handleChangeMaxDays = (days: number) => {
    const clampedDays = Math.max(1, Math.min(30, Math.round(days)));
    const nextMaxMin = clampedDays * 1440;
    const nextMedians = { ...duration.mediansMinutes };
    for (const c of JOB_CATEGORIES) {
      if (nextMedians[c.id] > nextMaxMin * 0.85) {
        nextMedians[c.id] = Math.max(MIN_DURATION_MINUTES, Math.round(nextMaxMin * 0.85));
      }
    }
    onChangeDuration({
      ...duration,
      maxDurationDays: clampedDays,
      mediansMinutes: nextMedians,
    });
  };

  const handleChangeMedianLogSlider = (catId: JobCategoryId, sliderVal: number) => {
    // sliderVal in [0..1000] mapped logarithmically to [5m .. 0.85 * maxMinutes]
    const upper = Math.max(MIN_DURATION_MINUTES * 2, maxMinutes * 0.85);
    const t = Math.exp(LOG_MIN + (sliderVal / 1000) * (Math.log(upper) - LOG_MIN));
    // Snap cleanly to nice minute steps
    let rounded: number;
    if (t < 60) rounded = Math.max(5, Math.round(t / 5) * 5);
    else if (t < 360) rounded = Math.round(t / 15) * 15;
    else if (t < 1440) rounded = Math.round(t / 60) * 60;
    else rounded = Math.round(t / 120) * 120;

    onChangeDuration({
      ...duration,
      mediansMinutes: {
        ...duration.mediansMinutes,
        [catId]: Math.max(MIN_DURATION_MINUTES, Math.min(maxMinutes, rounded)),
      },
    });
  };

  const medianToSliderVal = (minutes: number): number => {
    const upper = Math.max(MIN_DURATION_MINUTES * 2, maxMinutes * 0.85);
    const clamped = Math.max(MIN_DURATION_MINUTES, Math.min(upper, minutes));
    const frac = (Math.log(clamped) - LOG_MIN) / (Math.log(upper) - LOG_MIN);
    return Math.round(Math.max(0, Math.min(1000, frac * 1000)));
  };

  const svgW = 540;
  const svgH = 210;
  const padL = 16;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const toX = (t: number) =>
    padL + ((Math.log(Math.max(MIN_DURATION_MINUTES, t)) - LOG_MIN) / (logMax - LOG_MIN)) * plotW;
  const toY = (y: number) => padT + plotH - (y / (chartModel.globalMaxY * 1.08)) * plotH;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 p-4 md:p-5 shadow-sm dark:shadow-xl dark:shadow-black/30 transition-colors">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2.5 text-left cursor-pointer group"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-500/12 dark:bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/25 dark:border-purple-500/35">
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
              任务运行时长分布配置
              <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/35">
                截断对数正态 (重尾) · 最长 {duration.maxDurationDays} 天 · σ={duration.sigma.toFixed(2)}
              </span>
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              真实 GPU 集群任务时长呈右偏重尾分布（大量短调试/评测 + 少量跨天大模型训练，受限于集群最大 Wall-Time）
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-white cursor-pointer"
        >
          {expanded ? (
            <>
              收起分布面板 <ChevronUp className="w-3.5 h-3.5" />
            </>
          ) : (
            <>
              展开调节时长分布 <ChevronDown className="w-3.5 h-3.5" />
            </>
          )}
        </button>
      </div>

      {/* Collapsed Quick Summary */}
      {!expanded && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] font-mono-num">
          {JOB_CATEGORIES.map((cat) => (
            <span
              key={cat.id}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
            >
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: cat.color }} />
              {cat.shortLabel} 中位 {formatDurationShort(duration.mediansMinutes[cat.id])}
            </span>
          ))}
        </div>
      )}

      {/* Expanded Content */}
      {expanded && (
        <div className="mt-4 space-y-4">
          {/* Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mr-1">
              <Sparkles className="w-3.5 h-3.5 text-purple-500 dark:text-purple-400" />
              分布形态预设：
            </span>
            {DURATION_PRESETS.map((preset) => {
              const isMatch =
                preset.config.maxDurationDays === duration.maxDurationDays &&
                Math.abs(preset.config.sigma - duration.sigma) < 0.01 &&
                JOB_CATEGORIES.every(
                  (c) => preset.config.mediansMinutes[c.id] === duration.mediansMinutes[c.id]
                );
              return (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.desc}
                  onClick={() =>
                    onChangeDuration({
                      maxDurationDays: preset.config.maxDurationDays,
                      sigma: preset.config.sigma,
                      mediansMinutes: { ...preset.config.mediansMinutes },
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    isMatch
                      ? 'bg-purple-50 dark:bg-purple-500/20 border-purple-400 dark:border-purple-500/60 text-purple-700 dark:text-purple-200'
                      : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  {preset.name}
                </button>
              );
            })}
          </div>

          {/* 2-Column Layout: Left PDF Chart + Global Sliders, Right 7 Per-Category Median Sliders */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left 6 cols: Live PDF Distribution Curve + Max Days + Sigma */}
            <div className="lg:col-span-6 space-y-3">
              {/* Live SVG PDF Curve */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/85 p-3">
                <div className="flex items-center justify-between mb-1 px-1">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    各卡量运行时长概率密度曲线（对数时间轴）
                  </span>
                  <span className="text-[10px] font-mono-num text-rose-600 dark:text-rose-400 font-semibold">
                    硬上限 T_max = {duration.maxDurationDays} 天 ({duration.maxDurationDays * 24}h)
                  </span>
                </div>

                <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-auto overflow-visible">
                  {/* Vertical Gridlines & Log-Time Ticks */}
                  {xTicks.map((tick) => {
                    const x = toX(tick.m);
                    return (
                      <g key={tick.label}>
                        <line
                          x1={x}
                          y1={padT}
                          x2={x}
                          y2={svgH - padB}
                          className="stroke-slate-200 dark:stroke-slate-800"
                          strokeWidth="1"
                        />
                        <text
                          x={x}
                          y={svgH - 8}
                          textAnchor="middle"
                          className="fill-slate-500 text-[10px] font-mono-num"
                        >
                          {tick.label}
                        </text>
                      </g>
                    );
                  })}

                  {/* Baseline */}
                  <line
                    x1={padL}
                    y1={svgH - padB}
                    x2={svgW - padR}
                    y2={svgH - padB}
                    className="stroke-slate-300 dark:stroke-slate-700"
                    strokeWidth="1"
                  />

                  {/* Truncated Log-Normal Curves */}
                  {chartModel.curves.map(({ cat, ys }) => {
                    const isFocused = focusedCat === cat.id;
                    const isDimmed = focusedCat !== null && !isFocused;
                    const linePath = chartModel.xs
                      .map(
                        (t, idx) =>
                          `${idx === 0 ? 'M' : 'L'} ${toX(t).toFixed(1)} ${toY(ys[idx]).toFixed(1)}`
                      )
                      .join(' ');
                    const areaPath = `${linePath} L ${toX(
                      chartModel.xs[chartModel.xs.length - 1]
                    ).toFixed(1)} ${(svgH - padB).toFixed(1)} L ${toX(chartModel.xs[0]).toFixed(
                      1
                    )} ${(svgH - padB).toFixed(1)} Z`;

                    return (
                      <g key={cat.id}>
                        {(isFocused || focusedCat === null) && (
                          <path
                            d={areaPath}
                            fill={cat.color}
                            fillOpacity={isFocused ? 0.22 : 0.06}
                          />
                        )}
                        <path
                          d={linePath}
                          fill="none"
                          stroke={cat.color}
                          strokeWidth={isFocused ? 2.8 : 1.75}
                          strokeOpacity={isDimmed ? 0.22 : 0.95}
                          strokeLinejoin="round"
                        />
                      </g>
                    );
                  })}

                  {/* Hard Wall-Time Cutoff Line at T_max */}
                  <line
                    x1={toX(maxMinutes)}
                    y1={padT - 4}
                    x2={toX(maxMinutes)}
                    y2={svgH - padB}
                    stroke="#f43f5e"
                    strokeWidth="1.6"
                    strokeDasharray="4 3"
                  />
                </svg>

                {/* Interactive Category Legend Pills */}
                <div className="flex flex-wrap items-center justify-center gap-1.5 mt-1">
                  {JOB_CATEGORIES.map((cat) => {
                    const active = focusedCat === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onMouseEnter={() => setFocusedCat(cat.id)}
                        onMouseLeave={() => setFocusedCat(null)}
                        onClick={() => setFocusedCat((prev) => (prev === cat.id ? null : cat.id))}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border transition-all cursor-pointer ${
                          active
                            ? 'bg-white dark:bg-slate-800 border-slate-400 dark:border-slate-500 text-slate-900 dark:text-white shadow-xs'
                            : 'bg-transparent border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: cat.color }}
                        />
                        {cat.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2 Global Distribution Shape Sliders: Max Days + Sigma */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Max Duration Cap (Days) */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      单任务最长运行上限
                    </span>
                    <span className="font-mono-num font-bold text-rose-600 dark:text-rose-400">
                      ≤ {duration.maxDurationDays} 天
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={30}
                    step={1}
                    value={duration.maxDurationDays}
                    onChange={(e) => handleChangeMaxDays(Number(e.target.value))}
                    className="w-full accent-rose-500 cursor-pointer h-2 bg-slate-200 dark:bg-slate-800 rounded-lg"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500 font-mono-num">
                    <span>1 天</span>
                    <span>7 天 (默认)</span>
                    <span>30 天</span>
                  </div>
                </div>

                {/* Tail Spread Sigma */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      长尾离散度 (σ)
                    </span>
                    <span className="font-mono-num font-bold text-purple-600 dark:text-purple-400">
                      {duration.sigma.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1.6}
                    step={0.05}
                    value={duration.sigma}
                    onChange={(e) =>
                      onChangeDuration({ ...duration, sigma: Number(e.target.value) })
                    }
                    className="w-full accent-purple-500 cursor-pointer h-2 bg-slate-200 dark:bg-slate-800 rounded-lg"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>集中</span>
                    <span className="text-purple-600 dark:text-purple-300 font-medium truncate px-1">
                      {describeSigma(duration.sigma)}
                    </span>
                    <span>极重尾</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Right 6 cols: 7 Per-Category Median Duration Sliders */}
            <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  各卡量任务运行时长调节（对数滑块）
                </span>
                <span className="text-[11px] text-slate-500 font-mono-num">
                  中位时长 / 截断均值
                </span>
              </div>

              <div className="space-y-2.5">
                {JOB_CATEGORIES.map((cat) => {
                  const med = duration.mediansMinutes[cat.id];
                  const mean = getCategoryMeanDuration(cat.id, duration);
                  const isFocused = focusedCat === cat.id;

                  return (
                    <div
                      key={cat.id}
                      onMouseEnter={() => setFocusedCat(cat.id)}
                      onMouseLeave={() => setFocusedCat(null)}
                      className={`grid grid-cols-12 items-center gap-2 rounded-lg px-2 py-1 transition-colors ${
                        isFocused
                          ? 'bg-white dark:bg-slate-900 shadow-xs'
                          : 'hover:bg-white/70 dark:hover:bg-slate-900/50'
                      }`}
                    >
                      <div className="col-span-3 sm:col-span-2 flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {cat.shortLabel}
                        </span>
                      </div>

                      <div className="col-span-5 sm:col-span-6">
                        <input
                          type="range"
                          min={0}
                          max={1000}
                          step={5}
                          value={medianToSliderVal(med)}
                          onChange={(e) =>
                            handleChangeMedianLogSlider(cat.id, Number(e.target.value))
                          }
                          aria-label={`调节 ${cat.shortLabel} 中位运行时长`}
                          style={{ accentColor: cat.color }}
                          className="w-full cursor-pointer h-1.5 bg-slate-200 dark:bg-slate-800 rounded-lg"
                        />
                      </div>

                      <div className="col-span-4 flex items-center justify-end gap-1.5 text-[11px] font-mono-num">
                        <span className="font-bold text-slate-900 dark:text-slate-100 min-w-[38px] text-right">
                          {formatDurationShort(med)}
                        </span>
                        <span className="text-slate-400">/</span>
                        <span
                          className="text-slate-500 dark:text-slate-400 min-w-[44px] text-right"
                          title="受上限截断后的理论平均运行时长"
                        >
                          均 {formatDurationShort(mean)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-2.5 pt-2 border-t border-slate-200/80 dark:border-slate-800/80 text-[10px] text-slate-500 dark:text-slate-400">
                提示：所有规格到达率会依据「截断均值」自动重算以保持目标负载 ρ 恒定；调大「碎卡」时长可模拟长驻 Notebook / 推理服务对整机碎片化的长期毒化效应。
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
