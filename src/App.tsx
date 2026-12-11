import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ClusterSimulator } from './simulation/engine';
import { DEFAULT_DURATION_CONFIG } from './simulation/duration';
import {
  exportJobLogsCsv,
  exportReportJson,
  exportTimeSeriesCsv,
} from './simulation/exportData';
import {
  BaselineSnapshot,
  DurationConfig,
  JOB_CATEGORIES,
  Job,
  JobCategoryId,
  RatioMode,
  SimConfig,
  SimSnapshot,
} from './simulation/types';
import { MultiRatioSlider } from './components/MultiRatioSlider';
import { ControlBar } from './components/ControlBar';
import { DurationPanel } from './components/DurationPanel';
import { KpiCards } from './components/KpiCards';
import { ClusterMap } from './components/ClusterMap';
import { ChartsPanel } from './components/ChartsPanel';
import { Cpu, Monitor, Moon, Sun } from 'lucide-react';

type ThemeMode = 'system' | 'light' | 'dark';

const THEME_STORAGE_KEY = 'gpu-sim-theme';

const DEFAULT_CONFIG: SimConfig = {
  nodeCount: 128,
  // 参考上海 AI Lab Acme (NSDI'24) 论文 Fig.3 真实生产数据（0.1% 精度）：
  // <8卡占 70.0% 任务数(约 3.5% 算力)，8卡占 22.0%，>8卡多机任务合计 8.0%（16/32/64/128/256/512卡递减）
  ratios: {
    frag: 70,
    g8: 22,
    g16: 3.8,
    g32: 2,
    g64: 1.2,
    g128: 0.6,
    g256: 0.3,
    g512: 0.1,
  },
  ratioMode: 'jobCount',
  targetLoad: 1.0, // 真实繁忙生产集群负载（100% 满载，大小卡自然同队列排队）
  placementPolicy: 'binpack', // 默认紧凑装箱（Bin-Pack）
  queuePolicy: 'backfill', // 默认 FIFO + 宽松回填
  fragSizeProfile: 'balanced',
  partition: {
    enabled: false, // 默认不做队列拆分
    queueACategories: ['frag'],
    queueANodes: 6,
  },
  duration: {
    maxDurationDays: DEFAULT_DURATION_CONFIG.maxDurationDays,
    sigma: DEFAULT_DURATION_CONFIG.sigma,
    mediansMinutes: { ...DEFAULT_DURATION_CONFIG.mediansMinutes },
  },
  tide: {
    diurnalEnabled: false, // 昼夜潮汐，默认不开启
    weekdayEnabled: false, // 工作日潮汐，默认不开启
  },
};

// At 1x speed, 1 simulated hour (60m) passes per real second
const BASE_SIM_MINUTES_PER_SEC = 60;

function getInitialThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

export function App() {
  const [themeMode, setThemeMode] = useState<ThemeMode>(getInitialThemeMode);
  const [config, setConfig] = useState<SimConfig>(DEFAULT_CONFIG);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(1);
  const [baseline, setBaseline] = useState<BaselineSnapshot | null>(null);

  const simRef = useRef<ClusterSimulator | null>(null);
  if (!simRef.current) {
    simRef.current = new ClusterSimulator(DEFAULT_CONFIG);
  }

  const [snapshot, setSnapshot] = useState<SimSnapshot>(() => simRef.current!.getSnapshot());

  // Sync theme mode with documentElement `.dark` class and system prefers-color-scheme
  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // ignore
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const isDark =
        themeMode === 'dark' || (themeMode === 'system' && mediaQuery.matches);
      document.documentElement.classList.toggle('dark', isDark);
    };

    applyTheme();
    mediaQuery.addEventListener('change', applyTheme);
    return () => mediaQuery.removeEventListener('change', applyTheme);
  }, [themeMode]);

  const applyConfigUpdate = useCallback((nextConfig: SimConfig) => {
    setConfig(nextConfig);
    const sim = simRef.current!;
    sim.updateConfig(nextConfig);
    setSnapshot(sim.getSnapshot());
  }, []);

  const handleChangeRatios = useCallback((ratios: Record<JobCategoryId, number>) => {
    setConfig((prev) => {
      const next = { ...prev, ratios };
      simRef.current!.updateConfig(next);
      setSnapshot(simRef.current!.getSnapshot());
      return next;
    });
  }, []);

  const handleChangeRatioMode = useCallback((ratioMode: RatioMode) => {
    setConfig((prev) => {
      const next = { ...prev, ratioMode };
      simRef.current!.updateConfig(next);
      setSnapshot(simRef.current!.getSnapshot());
      return next;
    });
  }, []);

  const handleChangeConfig = useCallback(
    (partial: Partial<SimConfig>) => {
      setConfig((prev) => {
        const next: SimConfig = {
          ...prev,
          ...partial,
          partition: partial.partition
            ? {
                ...prev.partition,
                ...partial.partition,
              }
            : prev.partition,
          duration: partial.duration
            ? {
                ...prev.duration,
                ...partial.duration,
                mediansMinutes: {
                  ...prev.duration.mediansMinutes,
                  ...(partial.duration.mediansMinutes ?? {}),
                },
              }
            : prev.duration,
          tide: partial.tide
            ? {
                ...prev.tide,
                ...partial.tide,
              }
            : prev.tide,
        };
        applyConfigUpdate(next);
        return next;
      });
    },
    [applyConfigUpdate]
  );

  const handleChangeDuration = useCallback(
    (duration: DurationConfig) => {
      handleChangeConfig({ duration });
    },
    [handleChangeConfig]
  );

  // Clear all running & queued tasks and stay paused
  const handleReset = useCallback(() => {
    setIsRunning(false);
    const sim = simRef.current!;
    sim.reset(config);
    setSnapshot(sim.getSnapshot());
  }, [config]);

  // Clear all running & queued tasks, reset clock/history, and immediately start fresh
  const handleRestart = useCallback(() => {
    const sim = simRef.current!;
    sim.reset(config);
    setSnapshot(sim.getSnapshot());
    setIsRunning(true);
  }, [config]);

  const handleFastForward = useCallback(() => {
    const sim = simRef.current!;
    // Advance 7 simulated days (10080 minutes) in chunks so charts converge smoothly
    const totalMins = 7 * 1440;
    const steps = 14;
    for (let i = 0; i < steps; i++) {
      sim.step(totalMins / steps);
    }
    setSnapshot(sim.getSnapshot());
  }, []);

  const handleSaveBaseline = useCallback(() => {
    const snap = simRef.current!.getSnapshot();
    const avgWaitByCat = {} as Record<JobCategoryId, number>;
    for (const c of JOB_CATEGORIES) {
      avgWaitByCat[c.id] = snap.categoryStats[c.id].avgWait;
    }
    const modeTag = config.partition.enabled
      ? `双队列(${config.partition.queueANodes}/${config.nodeCount - config.partition.queueANodes})`
      : '单池';
    setBaseline({
      label: `${modeTag} · 碎卡${config.ratios.frag}%`,
      fragRatio: config.ratios.frag,
      placementPolicy: config.placementPolicy,
      queuePolicy: config.queuePolicy,
      partitionEnabled: config.partition.enabled,
      utilization: snap.utilization,
      strandedOfTotalPct: snap.strandedOfTotalPct,
      fragNodesPct: (snap.fragPartialNodes / snap.nodeCount) * 100,
      avgWaitAll: snap.avgWaitAll,
      avgWaitLarge: snap.avgWaitLarge,
      avgWaitByCat,
    });
  }, [config]);

  const getRunningJob = useCallback((jobId: number): Job | undefined => {
    return simRef.current?.getRunningJob(jobId);
  }, []);

  const handleExportReportJson = useCallback(() => {
    const snap = simRef.current!.getSnapshot();
    exportReportJson(config, snap, baseline);
  }, [config, baseline]);

  const handleExportTimeSeriesCsv = useCallback(() => {
    const snap = simRef.current!.getSnapshot();
    exportTimeSeriesCsv(snap);
  }, []);

  const handleExportJobLogsCsv = useCallback(() => {
    const logs = simRef.current!.getExportJobLogs();
    exportJobLogsCsv(logs);
  }, []);

  // Main animation loop (~20fps UI updates)
  useEffect(() => {
    if (!isRunning) return;

    let rafId = 0;
    let lastFrameTime = performance.now();
    let accSimMinutes = 0;
    let lastUiRender = performance.now();

    const loop = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastFrameTime) / 1000);
      lastFrameTime = now;

      accSimMinutes += dtSec * BASE_SIM_MINUTES_PER_SEC * speed;

      if (now - lastUiRender >= 50) {
        if (accSimMinutes > 0) {
          simRef.current!.step(accSimMinutes);
          accSimMinutes = 0;
        }
        setSnapshot(simRef.current!.getSnapshot());
        lastUiRender = now;
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [isRunning, speed]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100 pb-10 transition-colors duration-200">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/90 dark:border-slate-800/80 bg-white/85 dark:bg-[#070b14]/90 backdrop-blur-md transition-colors">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-orange-500 to-rose-600 flex items-center justify-center shadow-md shadow-orange-500/25">
              <Cpu className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                GPU 集群碎卡与排队模拟器
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                实时观测碎卡任务 (&lt;8卡) 导致的整机碎片化、受阻空卡与大模型预期等待时间恶化
              </p>
            </div>
          </div>

          {/* Right: Theme Switcher + GitHub Repo Link */}
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setThemeMode('system')}
                title="跟随系统外观"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                  themeMode === 'system'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                跟随系统
              </button>
              <button
                type="button"
                onClick={() => setThemeMode('light')}
                title="浅色外观"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                  themeMode === 'light'
                    ? 'bg-white text-amber-600 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                浅色
              </button>
              <button
                type="button"
                onClick={() => setThemeMode('dark')}
                title="深色外观"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                  themeMode === 'dark'
                    ? 'bg-slate-800 text-sky-300 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                深色
              </button>
            </div>

            <a
              href="https://github.com/Spico197/cluster-queue-simulation"
              target="_blank"
              rel="noopener noreferrer"
              title="查看 GitHub 仓库"
              aria-label="GitHub 仓库"
              className="inline-flex items-center justify-center h-9 w-9 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
                className="w-4 h-4"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                />
              </svg>
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-[1440px] mx-auto px-4 sm:px-6 pt-5 space-y-4">
        <MultiRatioSlider
          config={config}
          onChangeRatios={handleChangeRatios}
          onChangeRatioMode={handleChangeRatioMode}
        />

        <ControlBar
          config={config}
          isRunning={isRunning}
          speed={speed}
          simTime={snapshot.time}
          tideMultiplier={snapshot.tideMultiplier}
          effectiveOfferedLoadPct={snapshot.effectiveOfferedLoadPct}
          hasBaseline={baseline !== null}
          baselineLabel={baseline?.label}
          onToggleRun={() => setIsRunning((r) => !r)}
          onRestart={handleRestart}
          onReset={handleReset}
          onFastForward={handleFastForward}
          onChangeSpeed={setSpeed}
          onChangeConfig={handleChangeConfig}
          onSaveBaseline={handleSaveBaseline}
          onClearBaseline={() => setBaseline(null)}
          onExportReportJson={handleExportReportJson}
          onExportTimeSeriesCsv={handleExportTimeSeriesCsv}
          onExportJobLogsCsv={handleExportJobLogsCsv}
        />

        <DurationPanel
          duration={config.duration}
          onChangeDuration={handleChangeDuration}
        />

        <KpiCards snapshot={snapshot} baseline={baseline} />

        <ClusterMap snapshot={snapshot} getRunningJob={getRunningJob} />

        <ChartsPanel snapshot={snapshot} baseline={baseline} />

        {/* Model Assumptions Footer */}
        <footer className="rounded-xl border border-slate-200 dark:border-slate-800/70 bg-white/80 dark:bg-slate-900/40 px-4 py-3 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed transition-colors">
          <strong className="text-slate-800 dark:text-slate-300">调度模型说明：</strong>
          集群包含 {config.nodeCount} 台 8 卡节点（共 {config.nodeCount * 8} 张 GPU）。
          <strong>8 / 16 / 32 / 64 / 128 / 256 / 512 卡任务</strong> 均遵循整机/多机 Gang Scheduling 约束（需占用整数台完全空闲的 8 卡节点，不可与其他任务混部节点）；
          <strong>碎卡任务 (&lt;8卡，1/2/4/6卡)</strong> 可调度至任意剩余卡数足够的单机节点。
          {config.partition.enabled ? (
            <span>
              当前已开启 <strong>双队列物理隔离</strong>：队列 A 独占 {config.partition.queueANodes} 台节点，队列 B 独占{' '}
              {config.nodeCount - config.partition.queueANodes} 台节点，两队列互不侵占整机资源，可直观对比「隔离碎卡碎片」与「双池统计复用下降（池化损耗）」之间的权衡。
            </span>
          ) : (
            <span>
              当前为 <strong>单队列共享池（默认）</strong>，所有规格任务共享全部节点；可点击上方「开启双队列分区隔离」做隔离对照实验。
            </span>
          )}
        </footer>
      </main>
    </div>
  );
}

export default App;
