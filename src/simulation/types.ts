export type JobCategoryId = 'frag' | 'g8' | 'g16' | 'g32' | 'g64' | 'g128' | 'g256' | 'g512';

export interface JobCategoryMeta {
  id: JobCategoryId;
  label: string;
  shortLabel: string;
  gpus: number; // nominal GPUs (for frag, this is the average; actual is 1..7)
  isFractional: boolean;
  defaultMeanDuration: number; // simulated minutes
  color: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
}

export const JOB_CATEGORIES: JobCategoryMeta[] = [
  {
    id: 'frag',
    label: '碎卡 (<8卡)',
    shortLabel: '碎卡',
    gpus: 2,
    isFractional: true,
    defaultMeanDuration: 18,
    color: '#f97316',
    bgClass: 'bg-orange-500',
    textClass: 'text-orange-400',
    borderClass: 'border-orange-500',
  },
  {
    id: 'g8',
    label: '8卡任务',
    shortLabel: '8卡',
    gpus: 8,
    isFractional: false,
    defaultMeanDuration: 22,
    color: '#0ea5e9',
    bgClass: 'bg-sky-500',
    textClass: 'text-sky-400',
    borderClass: 'border-sky-400',
  },
  {
    id: 'g16',
    label: '16卡任务',
    shortLabel: '16卡',
    gpus: 16,
    isFractional: false,
    defaultMeanDuration: 26,
    color: '#3b82f6',
    bgClass: 'bg-blue-500',
    textClass: 'text-blue-400',
    borderClass: 'border-blue-500',
  },
  {
    id: 'g32',
    label: '32卡任务',
    shortLabel: '32卡',
    gpus: 32,
    isFractional: false,
    defaultMeanDuration: 30,
    color: '#6366f1',
    bgClass: 'bg-indigo-500',
    textClass: 'text-indigo-400',
    borderClass: 'border-indigo-500',
  },
  {
    id: 'g64',
    label: '64卡任务',
    shortLabel: '64卡',
    gpus: 64,
    isFractional: false,
    defaultMeanDuration: 35,
    color: '#a855f7',
    bgClass: 'bg-purple-500',
    textClass: 'text-purple-400',
    borderClass: 'border-purple-500',
  },
  {
    id: 'g128',
    label: '128卡任务',
    shortLabel: '128卡',
    gpus: 128,
    isFractional: false,
    defaultMeanDuration: 40,
    color: '#10b981',
    bgClass: 'bg-emerald-500',
    textClass: 'text-emerald-400',
    borderClass: 'border-emerald-500',
  },
  {
    id: 'g256',
    label: '256卡任务',
    shortLabel: '256卡',
    gpus: 256,
    isFractional: false,
    defaultMeanDuration: 48,
    color: '#06b6d4',
    bgClass: 'bg-cyan-500',
    textClass: 'text-cyan-400',
    borderClass: 'border-cyan-500',
  },
  {
    id: 'g512',
    label: '512卡任务',
    shortLabel: '512卡',
    gpus: 512,
    isFractional: false,
    defaultMeanDuration: 55,
    color: '#ec4899',
    bgClass: 'bg-pink-500',
    textClass: 'text-pink-400',
    borderClass: 'border-pink-500',
  },
];

export const CATEGORY_MAP: Record<JobCategoryId, JobCategoryMeta> = Object.fromEntries(
  JOB_CATEGORIES.map((c) => [c.id, c])
) as Record<JobCategoryId, JobCategoryMeta>;

export type PlacementPolicy = 'random' | 'spread' | 'binpack';
export type QueuePolicy = 'backfill' | 'fifo' | 'reservation';
export type RatioMode = 'gpuShare' | 'jobCount';
export type FragSizeProfile = 'micro' | 'balanced' | 'half';
export type PartitionId = 'A' | 'B';

export interface PartitionConfig {
  enabled: boolean; // default false (single shared pool)
  queueACategories: JobCategoryId[]; // assigned to Queue A; remaining categories go to Queue B
  queueANodes: number; // nodes dedicated to Queue A; Queue B gets nodeCount - queueANodes
}

export interface DurationConfig {
  maxDurationDays: number; // hard cap per job in days (default 7)
  sigma: number; // log-normal tail spread (0.2 .. 1.6, default 0.95)
  mediansMinutes: Record<JobCategoryId, number>; // per-category median runtime in minutes
}

export interface TideConfig {
  diurnalEnabled: boolean; // 昼夜潮汐，默认 false
  weekdayEnabled: boolean; // 工作日/周末潮汐，默认 false
}

export interface SimConfig {
  nodeCount: number; // N nodes, N * 8 GPUs
  ratios: Record<JobCategoryId, number>; // 0.1% precision numbers summing to 100.0
  ratioMode: RatioMode;
  targetLoad: number; // offered GPU load 0.4 .. 2.0
  placementPolicy: PlacementPolicy;
  queuePolicy: QueuePolicy;
  fragSizeProfile: FragSizeProfile;
  partition: PartitionConfig;
  duration: DurationConfig;
  tide: TideConfig;
}

export interface Job {
  id: number;
  category: JobCategoryId;
  gpus: number; // actual GPU count (1..7 for frag, 8/16/32/64/128/256/512 for others)
  nodesRequired: number; // 1 for frag & g8, gpus/8 for multi-node
  arrivalTime: number;
  duration: number;
  startTime: number | null;
  endTime: number | null;
  allocatedNodeIds: number[];
  partition: PartitionId | 'shared';
}

export interface JobLogEntry {
  id: number;
  category: JobCategoryId;
  gpus: number;
  nodesRequired: number;
  partition: PartitionId | 'shared';
  status: 'completed' | 'running' | 'queued';
  arrivalTime: number;
  startTime: number | null;
  endTime: number | null;
  waitTime: number;
  duration: number;
}

export interface GpuSlot {
  jobId: number | null;
  category: JobCategoryId | null;
  jobGpus: number;
  isFractional: boolean;
}

export type NodeStatus = 'free' | 'full_job' | 'frag_partial' | 'frag_full';

export interface ClusterNode {
  id: number;
  partition: PartitionId | 'shared';
  slots: GpuSlot[]; // length 8
  usedGpus: number;
  freeGpus: number;
  status: NodeStatus;
  runningJobIds: number[];
  hasFractional: boolean;
  strandedGpus: number; // free GPUs on a fragmented node (unusable by >=8 GPU jobs)
}

export interface CategoryStats {
  category: JobCategoryId;
  arrived: number;
  started: number;
  completed: number;
  queuedCount: number;
  runningCount: number;
  avgWait: number; // expected wait time (sim minutes)
  p95Wait: number;
  maxQueueWait: number;
  recentWaitSamples: number[];
}

export interface TimeSeriesPoint {
  time: number;
  utilization: number; // 0..100
  fragGpuShare: number; // % of total GPUs occupied by fractional jobs
  strandedRatio: number; // % of total GPUs stranded on fragmented nodes
  fragmentedNodeRatio: number; // % of nodes containing fractional jobs with free slots
  freeWholeNodeRatio: number; // % of nodes completely free
  avgWaitAll: number;
  avgWaitFrag: number;
  avgWaitMedium: number; // 8, 16, 32, 64
  avgWaitLarge: number; // 128, 256, 512
  queueLength: number;
  queuedGpus: number;
  effectiveLoadPct: number; // current offered load % including tide multiplier
}

export interface HeadBlockDiagnosis {
  job: Job;
  waitedMinutes: number;
  freeWholeNodes: number;
  neededNodes: number;
  shortfallNodes: number;
  fragmentedNodesCount: number;
  strandedGpusCount: number;
  blockedByFragmentation: boolean;
  infeasiblePartition: boolean; // neededNodes > partition nodeCount
}

export interface PartitionStats {
  id: PartitionId;
  nodeCount: number;
  totalGpus: number;
  usedGpus: number;
  fragUsedGpus: number;
  freeGpus: number;
  strandedGpus: number;
  utilization: number;
  freeWholeNodes: number;
  fragPartialNodes: number;
  fragFullNodes: number;
  fullJobNodes: number;
  runningJobsCount: number;
  queuedJobsCount: number;
  queuedGpusTotal: number;
  avgWait: number;
  queuePreview: Job[];
  headDiagnosis: HeadBlockDiagnosis | null;
  categories: JobCategoryId[];
  infeasibleCategories: JobCategoryId[];
}

export interface SimSnapshot {
  time: number;
  nodeCount: number;
  totalGpus: number;
  usedGpus: number;
  fragUsedGpus: number;
  fullUsedGpus: number;
  freeGpus: number;
  strandedGpus: number;
  utilization: number; // 0..100
  strandedOfTotalPct: number; // 0..100
  strandedOfFreePct: number; // 0..100
  freeWholeNodes: number;
  fullJobNodes: number;
  fragPartialNodes: number;
  fragFullNodes: number;
  totalFragNodes: number;
  runningJobsCount: number;
  queuedJobsCount: number;
  queuedGpusTotal: number;
  avgWaitAll: number;
  p95WaitAll: number;
  avgWaitFrag: number;
  avgWaitMedium: number;
  avgWaitLarge: number;
  throughputJobsPerHour: number;
  tideMultiplier: number; // 1.0 when tides disabled
  effectiveOfferedLoadPct: number; // targetLoad * tideMultiplier * 100
  categoryStats: Record<JobCategoryId, CategoryStats>;
  nodes: ClusterNode[];
  queuePreview: Job[];
  headDiagnosis: HeadBlockDiagnosis | null;
  partitionEnabled: boolean;
  partitions: { A: PartitionStats; B: PartitionStats } | null;
  history: TimeSeriesPoint[];
}

export interface BaselineSnapshot {
  label: string;
  fragRatio: number;
  placementPolicy: PlacementPolicy;
  queuePolicy: QueuePolicy;
  partitionEnabled: boolean;
  utilization: number;
  strandedOfTotalPct: number;
  fragNodesPct: number;
  avgWaitAll: number;
  avgWaitLarge: number;
  avgWaitByCat: Record<JobCategoryId, number>;
}
