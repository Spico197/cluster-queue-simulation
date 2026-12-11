import { DurationConfig, JobCategoryId } from './types';

export const MIN_DURATION_MINUTES = 5; // minimum 5 simulated minutes

export const DEFAULT_DURATION_CONFIG: DurationConfig = {
  maxDurationDays: 7, // default 7 days (168h = 10080 min)
  sigma: 0.95, // realistic heavy-tailed GPU cluster trace (Alibaba PAI / Philly / Helios)
  mediansMinutes: {
    frag: 90,    // 1.5h
    g8: 180,     // 3h
    g16: 300,    // 5h
    g32: 480,    // 8h
    g64: 660,    // 11h
    g128: 840,   // 14h
    g256: 1200,  // 20h
    g512: 1680,  // 28h
  },
};

export interface DurationPreset {
  id: string;
  name: string;
  desc: string;
  config: DurationConfig;
}

export const DURATION_PRESETS: DurationPreset[] = [
  {
    id: 'realistic',
    name: '真实集群重尾 (默认)',
    desc: '参考 PAI / Helios 轨迹：大量短调试 + 多天大模型训练长尾，上限 7 天',
    config: {
      maxDurationDays: 7,
      sigma: 0.95,
      mediansMinutes: {
        frag: 90,
        g8: 180,
        g16: 300,
        g32: 480,
        g64: 660,
        g128: 840,
        g256: 1200,
        g512: 1680,
      },
    },
  },
  {
    id: 'long_frag',
    name: '碎卡长驻 (Notebook/推理)',
    desc: '碎卡任务常驻 12h+（交互式开发/推理常驻），对整机碎片化破坏力最强',
    config: {
      maxDurationDays: 7,
      sigma: 0.85,
      mediansMinutes: {
        frag: 720,   // 12h
        g8: 360,     // 6h
        g16: 360,    // 6h
        g32: 480,    // 8h
        g64: 600,    // 10h
        g128: 720,   // 12h
        g256: 960,   // 16h
        g512: 1440,  // 24h
      },
    },
  },
  {
    id: 'short_ci',
    name: '短周期评测/微调',
    desc: '整体运行偏短、周转快（上限 3 天，σ=0.60）',
    config: {
      maxDurationDays: 3,
      sigma: 0.6,
      mediansMinutes: {
        frag: 25,
        g8: 45,
        g16: 90,
        g32: 150,
        g64: 195,
        g128: 240,
        g256: 360,
        g512: 480,
      },
    },
  },
  {
    id: 'heavy_pretrain',
    name: '长周期预训练 (极重长尾)',
    desc: '大任务中位 2 天起、高长尾拖尾，大量任务逼近 7 天上限',
    config: {
      maxDurationDays: 7,
      sigma: 1.25,
      mediansMinutes: {
        frag: 60,
        g8: 240,
        g16: 480,
        g32: 960,
        g64: 1440,   // 24h
        g128: 1800,  // 30h
        g256: 2880,  // 48h
        g512: 4320,  // 72h
      },
    },
  },
];

// Abramowitz & Stegun 7.1.26 erf approximation (max error ~1.5e-7)
function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

// Peter John Acklam's rational approximation for inverse standard normal CDF
export function normInvCdf(p: number): number {
  const clamped = Math.max(1e-12, Math.min(1 - 1e-12, p));
  const a = [
    -3.969683028665376e1,
    2.209460984245205e2,
    -2.759285104469687e2,
    1.38357751867269e2,
    -3.066479806614716e1,
    2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1,
    1.615858368580409e2,
    -1.556989798598866e2,
    6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3,
    -3.223964580411365e-1,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3,
    3.224671290700398e-1,
    2.445134137142996,
    3.754408661907416,
  ];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return -(
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

/**
 * Computes the exact analytical mean of a Log-Normal(mu = ln(median), sigma) distribution
 * truncated to [minMin, maxMin].
 */
export function truncatedLogNormalMean(
  medianMinutes: number,
  sigma: number,
  maxMinutes: number,
  minMinutes: number = MIN_DURATION_MINUTES
): number {
  const safeMax = Math.max(minMinutes + 1, maxMinutes);
  const safeMedian = Math.max(minMinutes, Math.min(safeMax, medianMinutes));
  const s = Math.max(0.05, sigma);

  const mu = Math.log(safeMedian);
  const a = Math.log(minMinutes);
  const b = Math.log(safeMax);

  const za = (a - mu) / s;
  const zb = (b - mu) / s;
  const pa = normCdf(za);
  const pb = normCdf(zb);
  const denom = pb - pa;

  if (denom < 1e-9) return safeMedian;

  const num = normCdf(zb - s) - normCdf(za - s);
  const mean = Math.exp(mu + 0.5 * s * s) * (num / denom);
  return Math.max(minMinutes, Math.min(safeMax, mean));
}

/**
 * Exact inverse-CDF sampler for Truncated Log-Normal on [minMinutes, maxMinutes].
 * Guaranteed to never exceed maxMinutes (x days).
 */
export function sampleTruncatedLogNormal(
  medianMinutes: number,
  sigma: number,
  maxMinutes: number,
  minMinutes: number = MIN_DURATION_MINUTES
): number {
  const safeMax = Math.max(minMinutes + 1, maxMinutes);
  const safeMedian = Math.max(minMinutes, Math.min(safeMax, medianMinutes));
  const s = Math.max(0.05, sigma);

  const mu = Math.log(safeMedian);
  const a = Math.log(minMinutes);
  const b = Math.log(safeMax);

  const pa = normCdf((a - mu) / s);
  const pb = normCdf((b - mu) / s);
  const span = pb - pa;
  if (span < 1e-9) return safeMedian;

  const u = Math.random();
  const p = pa + u * span;
  const z = normInvCdf(p);
  const val = Math.exp(mu + s * z);
  return Math.max(minMinutes, Math.min(safeMax, val));
}

/**
 * Evaluates the PDF of log10(duration) (i.e. density on a log-time axis, which makes
 * multi-order-of-magnitude distributions from 5m to 7d visually clean and intuitive!).
 */
export function truncatedLogNormalLogAxisDensity(
  tMinutes: number,
  medianMinutes: number,
  sigma: number,
  maxMinutes: number,
  minMinutes: number = MIN_DURATION_MINUTES
): number {
  if (tMinutes < minMinutes || tMinutes > maxMinutes) return 0;
  const safeMax = Math.max(minMinutes + 1, maxMinutes);
  const safeMedian = Math.max(minMinutes, Math.min(safeMax, medianMinutes));
  const s = Math.max(0.05, sigma);
  const mu = Math.log(safeMedian);
  const a = Math.log(minMinutes);
  const b = Math.log(safeMax);

  const denom = normCdf((b - mu) / s) - normCdf((a - mu) / s);
  if (denom < 1e-9) return 0;

  const z = (Math.log(tMinutes) - mu) / s;
  const stdPdf = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
  // Density w.r.t. ln(t): stdPdf / (s * denom)
  return stdPdf / (s * denom);
}

export function getCategoryMeanDuration(
  catId: JobCategoryId,
  durationConfig: DurationConfig
): number {
  const maxMin = durationConfig.maxDurationDays * 1440;
  return truncatedLogNormalMean(
    durationConfig.mediansMinutes[catId],
    durationConfig.sigma,
    maxMin
  );
}

export function formatDurationShort(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const h = minutes / 60;
  if (h < 24) {
    return h >= 10 ? `${h.toFixed(0)}h` : `${h.toFixed(1)}h`;
  }
  const d = h / 24;
  return `${d.toFixed(1)}d`;
}
