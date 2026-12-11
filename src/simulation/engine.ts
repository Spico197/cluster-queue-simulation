import {
  CATEGORY_MAP,
  ClusterNode,
  FragSizeProfile,
  GpuSlot,
  HeadBlockDiagnosis,
  JOB_CATEGORIES,
  Job,
  JobCategoryId,
  JobLogEntry,
  PartitionId,
  PartitionStats,
  SimConfig,
  SimSnapshot,
  TideConfig,
  TimeSeriesPoint,
  CategoryStats,
} from './types';
import { getCategoryMeanDuration, sampleTruncatedLogNormal } from './duration';

// Weekday multipliers (Mon..Sun), exact 7-day mean = 7.00 / 7 = 1.00
const WEEKDAY_MULTIPLIERS = [1.1, 1.18, 1.22, 1.18, 1.12, 0.62, 0.58];
const DIURNAL_AMPLITUDE = 0.42; // trough 0.58x around 03:30, peak 1.42x around 15:30; 24h mean = 1.00

export function computeTideMultiplier(timeMinutes: number, tide: TideConfig): number {
  let mult = 1;
  if (tide.diurnalEnabled) {
    const hourOfDay = ((timeMinutes / 60) % 24 + 24) % 24;
    mult *= 1 - DIURNAL_AMPLITUDE * Math.cos((2 * Math.PI * (hourOfDay - 3.5)) / 24);
  }
  if (tide.weekdayEnabled) {
    const dayOfWeek = Math.floor(Math.max(0, timeMinutes) / 1440) % 7;
    mult *= WEEKDAY_MULTIPLIERS[dayOfWeek];
  }
  return mult;
}

export function getMaxTideMultiplier(tide: TideConfig): number {
  let maxM = 1;
  if (tide.diurnalEnabled) maxM *= 1 + DIURNAL_AMPLITUDE;
  if (tide.weekdayEnabled) maxM *= Math.max(...WEEKDAY_MULTIPLIERS);
  return maxM;
}

const GPUS_PER_NODE = 8;
const MAX_HISTORY_POINTS = 240;
const MAX_JOB_LOG_ENTRIES = 20000;
const ROLLING_WAIT_WINDOW = 120;
const MAX_QUEUE_LENGTH = 2000; // cap to avoid runaway memory under extreme overload (up to 200%)

const FRAG_PROFILES: Record<FragSizeProfile, { sizes: number[]; weights: number[]; avg: number }> = {
  micro: {
    sizes: [1, 2, 4],
    weights: [0.65, 0.25, 0.1],
    avg: 1 * 0.65 + 2 * 0.25 + 4 * 0.1, // 1.55
  },
  balanced: {
    sizes: [1, 2, 4],
    weights: [0.45, 0.35, 0.2],
    avg: 1 * 0.45 + 2 * 0.35 + 4 * 0.2, // 1.95
  },
  half: {
    sizes: [1, 2, 4, 6],
    weights: [0.15, 0.25, 0.45, 0.15],
    avg: 1 * 0.15 + 2 * 0.25 + 4 * 0.45 + 6 * 0.15, // 3.35
  },
};

export function getFragAvgGpus(profile: FragSizeProfile): number {
  return FRAG_PROFILES[profile].avg;
}

export function getCategoryMinNodes(catId: JobCategoryId): number {
  const meta = CATEGORY_MAP[catId];
  return meta.isFractional ? 1 : Math.ceil(meta.gpus / GPUS_PER_NODE);
}

/**
 * Computes arrival rates (jobs per simulated minute) and effective GPU share / job share
 * for each category given the current configuration.
 */
export function computeArrivalRates(config: SimConfig): {
  rates: Record<JobCategoryId, number>;
  gpuShares: Record<JobCategoryId, number>;
  jobShares: Record<JobCategoryId, number>;
} {
  const totalGpus = config.nodeCount * GPUS_PER_NODE;
  const offeredGpuLoad = totalGpus * config.targetLoad;
  const fragAvg = getFragAvgGpus(config.fragSizeProfile);

  const rates = {} as Record<JobCategoryId, number>;
  const gpuShares = {} as Record<JobCategoryId, number>;
  const jobShares = {} as Record<JobCategoryId, number>;

  const rawTotal = JOB_CATEGORIES.reduce((acc, c) => acc + Math.max(0, config.ratios[c.id] || 0), 0);
  if (rawTotal <= 0) {
    for (const c of JOB_CATEGORIES) {
      rates[c.id] = 0;
      gpuShares[c.id] = 0;
      jobShares[c.id] = 0;
    }
    return { rates, gpuShares, jobShares };
  }

  if (config.ratioMode === 'gpuShare') {
    let totalRate = 0;
    for (const c of JOB_CATEGORIES) {
      const share = Math.max(0, config.ratios[c.id] || 0) / rawTotal;
      gpuShares[c.id] = share;
      const avgGpus = c.isFractional ? fragAvg : c.gpus;
      const meanDur = getCategoryMeanDuration(c.id, config.duration);
      if (avgGpus > totalGpus) {
        rates[c.id] = 0;
      } else {
        const gpuMinPerJob = avgGpus * meanDur;
        rates[c.id] = (offeredGpuLoad * share) / gpuMinPerJob;
      }
      totalRate += rates[c.id];
    }
    for (const c of JOB_CATEGORIES) {
      jobShares[c.id] = totalRate > 0 ? rates[c.id] / totalRate : 0;
    }
  } else {
    let weightedGpuMin = 0;
    for (const c of JOB_CATEGORIES) {
      const p = Math.max(0, config.ratios[c.id] || 0) / rawTotal;
      const avgGpus = c.isFractional ? fragAvg : c.gpus;
      const meanDur = getCategoryMeanDuration(c.id, config.duration);
      if (avgGpus <= totalGpus) {
        weightedGpuMin += p * avgGpus * meanDur;
      }
    }
    const totalLambda = weightedGpuMin > 0 ? offeredGpuLoad / weightedGpuMin : 0;
    let totalGpuWork = 0;
    for (const c of JOB_CATEGORIES) {
      const p = Math.max(0, config.ratios[c.id] || 0) / rawTotal;
      const avgGpus = c.isFractional ? fragAvg : c.gpus;
      const meanDur = getCategoryMeanDuration(c.id, config.duration);
      jobShares[c.id] = p;
      rates[c.id] = avgGpus <= totalGpus ? totalLambda * p : 0;
      totalGpuWork += rates[c.id] * avgGpus * meanDur;
    }
    for (const c of JOB_CATEGORIES) {
      const avgGpus = c.isFractional ? fragAvg : c.gpus;
      const meanDur = getCategoryMeanDuration(c.id, config.duration);
      gpuShares[c.id] =
        totalGpuWork > 0 ? (rates[c.id] * avgGpus * meanDur) / totalGpuWork : 0;
    }
  }

  return { rates, gpuShares, jobShares };
}

/**
 * Recommends a balanced node split (queueANodes) proportional to the offered GPU demand of Queue A's categories,
 * while trying to respect the minimum nodes needed by the largest active job in each queue.
 */
export function computeAutoFitQueueANodes(config: SimConfig): number {
  const { gpuShares } = computeArrivalRates(config);
  const aSet = new Set(config.partition.queueACategories);

  let aDemand = 0;
  let bDemand = 0;
  let aMinNodes = 0;
  let bMinNodes = 0;

  for (const c of JOB_CATEGORIES) {
    const share = gpuShares[c.id];
    const req = share > 0 ? getCategoryMinNodes(c.id) : 0;
    if (aSet.has(c.id)) {
      aDemand += share;
      if (req > aMinNodes) aMinNodes = req;
    } else {
      bDemand += share;
      if (req > bMinNodes) bMinNodes = req;
    }
  }

  const totalDemand = aDemand + bDemand;
  let idealA =
    totalDemand > 0
      ? Math.round((aDemand / totalDemand) * config.nodeCount)
      : Math.round(config.nodeCount * 0.25);

  const minAllowedA = Math.max(1, aMinNodes);
  const maxAllowedA = Math.max(minAllowedA, config.nodeCount - Math.max(1, bMinNodes));

  if (minAllowedA <= maxAllowedA) {
    idealA = Math.max(minAllowedA, Math.min(maxAllowedA, idealA));
  } else {
    idealA = Math.max(1, Math.min(config.nodeCount - 1, idealA));
  }
  return idealA;
}

function sampleExp(rate: number): number {
  if (rate <= 0) return Infinity;
  const u = Math.max(1e-12, Math.random());
  return -Math.log(u) / rate;
}

function sampleDuration(mean: number): number {
  const sigma = 0.42;
  const mu = Math.log(mean) - 0.5 * sigma * sigma;
  const u1 = Math.max(1e-12, Math.random());
  const u2 = Math.random();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const val = Math.exp(mu + sigma * z);
  return Math.max(mean * 0.25, Math.min(mean * 3.5, val));
}

function sampleFragGpus(profile: FragSizeProfile): number {
  const { sizes, weights } = FRAG_PROFILES[profile];
  const r = Math.random();
  let cum = 0;
  for (let i = 0; i < sizes.length; i++) {
    cum += weights[i];
    if (r <= cum) return sizes[i];
  }
  return sizes[sizes.length - 1];
}

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

function cloneConfig(cfg: SimConfig): SimConfig {
  return {
    ...cfg,
    ratios: { ...cfg.ratios },
    partition: {
      enabled: cfg.partition.enabled,
      queueACategories: [...cfg.partition.queueACategories],
      queueANodes: cfg.partition.queueANodes,
    },
    duration: {
      maxDurationDays: cfg.duration.maxDurationDays,
      sigma: cfg.duration.sigma,
      mediansMinutes: { ...cfg.duration.mediansMinutes },
    },
    tide: {
      diurnalEnabled: cfg.tide.diurnalEnabled,
      weekdayEnabled: cfg.tide.weekdayEnabled,
    },
  };
}

export class ClusterSimulator {
  private config: SimConfig;
  private time = 0;
  private nextJobId = 1;
  private nodes: ClusterNode[] = [];
  private runningJobs: Map<number, Job> = new Map();
  private sharedQueue: Job[] = [];
  private queueA: Job[] = [];
  private queueB: Job[] = [];
  private nextArrivalTimes: Record<JobCategoryId, number> = {} as Record<JobCategoryId, number>;
  private history: TimeSeriesPoint[] = [];
  private lastSampleTime = 0;
  private sampleInterval = 20; // record a chart point every 20 sim-minutes (~80h window across 240 pts)
  private recentAllWaits: number[] = [];
  private categoryStats: Record<JobCategoryId, CategoryStats> = {} as Record<
    JobCategoryId,
    CategoryStats
  >;
  private completedTimestamps: number[] = [];
  private completedJobLogs: JobLogEntry[] = [];

  constructor(config: SimConfig) {
    this.config = cloneConfig(config);
    this.reset(this.config);
  }

  public reset(newConfig?: SimConfig): void {
    if (newConfig) {
      this.config = cloneConfig(newConfig);
    }
    this.time = 0;
    this.nextJobId = 1;
    this.runningJobs.clear();
    this.sharedQueue = [];
    this.queueA = [];
    this.queueB = [];
    this.history = [];
    this.lastSampleTime = 0;
    this.recentAllWaits = [];
    this.completedTimestamps = [];
    this.completedJobLogs = [];

    this.nodes = Array.from({ length: this.config.nodeCount }, (_, id) =>
      this.createEmptyNode(id, this.getNodePartition(id))
    );

    for (const c of JOB_CATEGORIES) {
      this.categoryStats[c.id] = {
        category: c.id,
        arrived: 0,
        started: 0,
        completed: 0,
        queuedCount: 0,
        runningCount: 0,
        avgWait: 0,
        p95Wait: 0,
        maxQueueWait: 0,
        recentWaitSamples: [],
      };
    }

    this.rescheduleAllArrivals();
    this.recordHistoryPoint();
  }

  private getNodePartition(nodeId: number): PartitionId | 'shared' {
    if (!this.config.partition.enabled) return 'shared';
    const clampedA = Math.max(0, Math.min(this.config.nodeCount, this.config.partition.queueANodes));
    return nodeId < clampedA ? 'A' : 'B';
  }

  private getCategoryPartition(catId: JobCategoryId): PartitionId | 'shared' {
    if (!this.config.partition.enabled) return 'shared';
    return this.config.partition.queueACategories.includes(catId) ? 'A' : 'B';
  }

  private getAllQueuedJobs(): Job[] {
    if (!this.config.partition.enabled) return this.sharedQueue;
    return [...this.queueA, ...this.queueB];
  }

  private getTotalQueuedLength(): number {
    if (!this.config.partition.enabled) return this.sharedQueue.length;
    return this.queueA.length + this.queueB.length;
  }

  public updateConfig(nextConfig: SimConfig): void {
    const nodeCountChanged = nextConfig.nodeCount !== this.config.nodeCount;
    this.config = cloneConfig(nextConfig);
    if (nodeCountChanged) {
      this.reset(this.config);
      return;
    }

    // Reassign node partition labels seamlessly
    for (const node of this.nodes) {
      node.partition = this.getNodePartition(node.id);
    }

    // Re-route queued jobs cleanly across shared / A / B preserving FIFO arrival order
    const allQueued = [...this.sharedQueue, ...this.queueA, ...this.queueB].sort(
      (a, b) => a.arrivalTime - b.arrivalTime || a.id - b.id
    );
    this.sharedQueue = [];
    this.queueA = [];
    this.queueB = [];

    if (!this.config.partition.enabled) {
      for (const job of allQueued) {
        job.partition = 'shared';
        this.sharedQueue.push(job);
      }
    } else {
      for (const job of allQueued) {
        const p = this.getCategoryPartition(job.category);
        job.partition = p;
        if (p === 'A') this.queueA.push(job);
        else this.queueB.push(job);
      }
    }

    this.rescheduleAllArrivals();
    this.scheduleAllQueues();
  }

  private createEmptyNode(id: number, partition: PartitionId | 'shared'): ClusterNode {
    const slots: GpuSlot[] = Array.from({ length: GPUS_PER_NODE }, () => ({
      jobId: null,
      category: null,
      jobGpus: 0,
      isFractional: false,
    }));
    return {
      id,
      partition,
      slots,
      usedGpus: 0,
      freeGpus: GPUS_PER_NODE,
      status: 'free',
      runningJobIds: [],
      hasFractional: false,
      strandedGpus: 0,
    };
  }

  private rescheduleAllArrivals(): void {
    const { rates } = computeArrivalRates(this.config);
    const maxMult = getMaxTideMultiplier(this.config.tide);
    for (const c of JOB_CATEGORIES) {
      const rate = rates[c.id] * maxMult;
      this.nextArrivalTimes[c.id] = rate > 0 ? this.time + sampleExp(rate) : Infinity;
    }
  }

  public step(deltaMinutes: number): void {
    const targetTime = this.time + deltaMinutes;
    const { rates } = computeArrivalRates(this.config);

    let safetyCounter = 0;
    const maxEvents = 50000;

    while (this.time < targetTime && safetyCounter < maxEvents) {
      safetyCounter++;

      let earliestCompletionTime = Infinity;
      let completingJobId: number | null = null;
      for (const job of this.runningJobs.values()) {
        if (job.endTime !== null && job.endTime < earliestCompletionTime) {
          earliestCompletionTime = job.endTime;
          completingJobId = job.id;
        }
      }

      let earliestArrivalTime = Infinity;
      let arrivingCategory: JobCategoryId | null = null;
      for (const c of JOB_CATEGORIES) {
        const t = this.nextArrivalTimes[c.id];
        if (t < earliestArrivalTime) {
          earliestArrivalTime = t;
          arrivingCategory = c.id;
        }
      }

      const nextSample = this.lastSampleTime + this.sampleInterval;
      const nextEventTime = Math.min(earliestCompletionTime, earliestArrivalTime, nextSample, targetTime);
      this.time = nextEventTime;

      if (nextEventTime === earliestCompletionTime && completingJobId !== null) {
        this.completeJob(completingJobId);
        this.scheduleAllQueues();
      } else if (nextEventTime === earliestArrivalTime && arrivingCategory !== null) {
        this.handleArrival(arrivingCategory, rates[arrivingCategory]);
        this.scheduleAllQueues();
      } else if (nextEventTime === nextSample) {
        this.lastSampleTime = this.time;
        this.recordHistoryPoint();
      } else {
        break;
      }
    }
  }

  private handleArrival(category: JobCategoryId, baseRate: number): void {
    // Exact Lewis-Shedler NHPP thinning for diurnal & weekday tides
    const maxMult = getMaxTideMultiplier(this.config.tide);
    const maxRate = baseRate * maxMult;
    this.nextArrivalTimes[category] = maxRate > 0 ? this.time + sampleExp(maxRate) : Infinity;

    if (maxMult > 1) {
      const currMult = computeTideMultiplier(this.time, this.config.tide);
      if (Math.random() > currMult / maxMult) {
        return; // thinned out candidate event
      }
    }

    if (this.getTotalQueuedLength() >= MAX_QUEUE_LENGTH) {
      return;
    }

    const meta = CATEGORY_MAP[category];
    const gpus = meta.isFractional ? sampleFragGpus(this.config.fragSizeProfile) : meta.gpus;
    const nodesRequired = meta.isFractional ? 1 : Math.ceil(gpus / GPUS_PER_NODE);
    const maxMin = this.config.duration.maxDurationDays * 1440;
    const duration = sampleTruncatedLogNormal(
      this.config.duration.mediansMinutes[category],
      this.config.duration.sigma,
      maxMin
    );
    const partition = this.getCategoryPartition(category);

    const job: Job = {
      id: this.nextJobId++,
      category,
      gpus,
      nodesRequired,
      arrivalTime: this.time,
      duration,
      startTime: null,
      endTime: null,
      allocatedNodeIds: [],
      partition,
    };

    this.categoryStats[category].arrived++;
    if (partition === 'shared') {
      this.sharedQueue.push(job);
    } else if (partition === 'A') {
      this.queueA.push(job);
    } else {
      this.queueB.push(job);
    }
  }

  private completeJob(jobId: number): void {
    const job = this.runningJobs.get(jobId);
    if (!job) return;
    this.runningJobs.delete(jobId);
    this.categoryStats[job.category].completed++;
    this.completedJobLogs.push({
      id: job.id,
      category: job.category,
      gpus: job.gpus,
      nodesRequired: job.nodesRequired,
      partition: job.partition,
      status: 'completed',
      arrivalTime: job.arrivalTime,
      startTime: job.startTime,
      endTime: this.time,
      waitTime: job.startTime !== null ? Math.max(0, job.startTime - job.arrivalTime) : 0,
      duration: job.duration,
    });
    if (this.completedJobLogs.length > MAX_JOB_LOG_ENTRIES) {
      this.completedJobLogs.shift();
    }
    this.completedTimestamps.push(this.time);
    const cutoff = this.time - 60;
    while (this.completedTimestamps.length > 0 && this.completedTimestamps[0] < cutoff) {
      this.completedTimestamps.shift();
    }

    for (const nodeId of job.allocatedNodeIds) {
      const node = this.nodes[nodeId];
      if (!node) continue;
      for (let s = 0; s < GPUS_PER_NODE; s++) {
        if (node.slots[s].jobId === jobId) {
          node.slots[s] = {
            jobId: null,
            category: null,
            jobGpus: 0,
            isFractional: false,
          };
        }
      }
      this.recomputeNodeState(node);
    }
  }

  private recomputeNodeState(node: ClusterNode): void {
    let used = 0;
    let hasFrac = false;
    const jobIdSet = new Set<number>();

    for (let s = 0; s < GPUS_PER_NODE; s++) {
      const slot = node.slots[s];
      if (slot.jobId !== null) {
        used++;
        jobIdSet.add(slot.jobId);
        if (slot.isFractional) {
          hasFrac = true;
        }
      }
    }

    node.usedGpus = used;
    node.freeGpus = GPUS_PER_NODE - used;
    node.runningJobIds = Array.from(jobIdSet);
    node.hasFractional = hasFrac;

    if (used === 0) {
      node.status = 'free';
      node.strandedGpus = 0;
    } else if (!hasFrac) {
      node.status = 'full_job';
      node.strandedGpus = 0;
    } else if (used < GPUS_PER_NODE) {
      node.status = 'frag_partial';
      node.strandedGpus = node.freeGpus;
    } else {
      node.status = 'frag_full';
      node.strandedGpus = 0;
    }
  }

  private scheduleAllQueues(): void {
    if (!this.config.partition.enabled) {
      this.scheduleSingleQueue(this.sharedQueue, this.nodes);
    } else {
      const splitIdx = Math.max(0, Math.min(this.config.nodeCount, this.config.partition.queueANodes));
      const nodesA = this.nodes.slice(0, splitIdx);
      const nodesB = this.nodes.slice(splitIdx);
      this.scheduleSingleQueue(this.queueA, nodesA);
      this.scheduleSingleQueue(this.queueB, nodesB);
    }
  }

  private scheduleSingleQueue(queue: Job[], nodePool: ClusterNode[]): void {
    if (queue.length === 0 || nodePool.length === 0) return;

    const policy = this.config.queuePolicy;

    if (policy === 'fifo') {
      while (queue.length > 0) {
        const head = queue[0];
        const allocated = this.tryAllocate(head, nodePool);
        if (allocated) {
          queue.shift();
          this.startJob(head, allocated);
        } else {
          break;
        }
      }
      return;
    }

    if (policy === 'backfill') {
      let i = 0;
      while (i < queue.length) {
        const job = queue[i];
        const allocated = this.tryAllocate(job, nodePool);
        if (allocated) {
          queue.splice(i, 1);
          this.startJob(job, allocated);
        } else {
          i++;
        }
      }
      return;
    }

    // policy === 'reservation' (EASY Backfilling within this partition's nodePool)
    while (queue.length > 0) {
      const head = queue[0];
      const allocated = this.tryAllocate(head, nodePool);
      if (allocated) {
        queue.shift();
        this.startJob(head, allocated);
      } else {
        break;
      }
    }

    if (queue.length <= 1) return;

    const head = queue[0];
    // If head is physically infeasible for this partition, do not freeze all other jobs forever; fall back to backfill
    if (head.nodesRequired > nodePool.length) {
      let i = 1;
      while (i < queue.length) {
        const job = queue[i];
        const allocated = this.tryAllocate(job, nodePool);
        if (allocated) {
          queue.splice(i, 1);
          this.startJob(job, allocated);
        } else {
          i++;
        }
      }
      return;
    }

    const reservation = this.computeReservation(head, nodePool);

    let i = 1;
    while (i < queue.length) {
      const job = queue[i];
      const finishesBeforeShadow = this.time + job.duration <= reservation.shadowTime;
      const excludedNodes = finishesBeforeShadow ? undefined : reservation.reservedNodeIds;
      const allocated = this.tryAllocate(job, nodePool, excludedNodes);
      if (allocated) {
        queue.splice(i, 1);
        this.startJob(job, allocated);
      } else {
        i++;
      }
    }
  }

  private computeReservation(
    head: Job,
    nodePool: ClusterNode[]
  ): { shadowTime: number; reservedNodeIds: Set<number> } {
    const reservedNodeIds = new Set<number>();

    if (head.category !== 'frag') {
      const freeNodes = nodePool.filter((n) => n.status === 'free');
      for (const n of freeNodes) {
        reservedNodeIds.add(n.id);
      }
      const stillNeeded = head.nodesRequired - freeNodes.length;
      if (stillNeeded <= 0) {
        return { shadowTime: this.time, reservedNodeIds };
      }

      const nodeFreeTimes: { id: number; freeAt: number }[] = [];
      for (const n of nodePool) {
        if (n.status === 'free') continue;
        let maxEnd = this.time;
        for (const jid of n.runningJobIds) {
          const j = this.runningJobs.get(jid);
          if (j && j.endTime !== null && j.endTime > maxEnd) {
            maxEnd = j.endTime;
          }
        }
        nodeFreeTimes.push({ id: n.id, freeAt: maxEnd });
      }
      nodeFreeTimes.sort((a, b) => a.freeAt - b.freeAt);
      const idx = Math.min(nodeFreeTimes.length - 1, stillNeeded - 1);
      const shadowTime = idx >= 0 ? nodeFreeTimes[idx].freeAt : Infinity;
      for (let k = 0; k <= idx; k++) {
        reservedNodeIds.add(nodeFreeTimes[k].id);
      }
      return { shadowTime, reservedNodeIds };
    } else {
      let earliest = Infinity;
      let targetNodeId = -1;
      for (const n of nodePool) {
        const jobsOnNode = n.runningJobIds
          .map((jid) => this.runningJobs.get(jid))
          .filter((j): j is Job => Boolean(j && j.endTime !== null))
          .sort((a, b) => (a.endTime ?? 0) - (b.endTime ?? 0));
        let freeGpus = n.freeGpus;
        for (const j of jobsOnNode) {
          freeGpus += j.gpus;
          if (freeGpus >= head.gpus) {
            if ((j.endTime ?? Infinity) < earliest) {
              earliest = j.endTime ?? Infinity;
              targetNodeId = n.id;
            }
            break;
          }
        }
      }
      if (targetNodeId >= 0) reservedNodeIds.add(targetNodeId);
      return { shadowTime: earliest, reservedNodeIds };
    }
  }

  private tryAllocate(
    job: Job,
    nodePool: ClusterNode[],
    excludedNodeIds?: Set<number>
  ): number[] | null {
    if (job.category !== 'frag') {
      const candidates: number[] = [];
      for (const node of nodePool) {
        if (node.status === 'free' && (!excludedNodeIds || !excludedNodeIds.has(node.id))) {
          candidates.push(node.id);
          if (candidates.length === job.nodesRequired) {
            return candidates;
          }
        }
      }
      return null;
    }

    const eligible: ClusterNode[] = [];
    for (const node of nodePool) {
      if (node.freeGpus >= job.gpus && (!excludedNodeIds || !excludedNodeIds.has(node.id))) {
        eligible.push(node);
      }
    }
    if (eligible.length === 0) return null;

    const placement = this.config.placementPolicy;
    if (placement === 'random') {
      const pick = eligible[Math.floor(Math.random() * eligible.length)];
      return [pick.id];
    }

    if (placement === 'spread') {
      let maxFree = -1;
      let best: ClusterNode[] = [];
      for (const n of eligible) {
        if (n.freeGpus > maxFree) {
          maxFree = n.freeGpus;
          best = [n];
        } else if (n.freeGpus === maxFree) {
          best.push(n);
        }
      }
      const pick = best[Math.floor(Math.random() * best.length)];
      return [pick.id];
    }

    // binpack
    let minFree = GPUS_PER_NODE + 1;
    let best: ClusterNode[] = [];
    for (const n of eligible) {
      if (n.freeGpus < minFree) {
        minFree = n.freeGpus;
        best = [n];
      } else if (n.freeGpus === minFree) {
        best.push(n);
      }
    }
    const pick = best[Math.floor(Math.random() * best.length)];
    return [pick.id];
  }

  private startJob(job: Job, nodeIds: number[]): void {
    job.startTime = this.time;
    job.endTime = this.time + job.duration;
    job.allocatedNodeIds = nodeIds;
    this.runningJobs.set(job.id, job);

    const waitTime = Math.max(0, this.time - job.arrivalTime);
    const stats = this.categoryStats[job.category];
    stats.started++;
    stats.recentWaitSamples.push(waitTime);
    if (stats.recentWaitSamples.length > ROLLING_WAIT_WINDOW) {
      stats.recentWaitSamples.shift();
    }
    this.recentAllWaits.push(waitTime);
    if (this.recentAllWaits.length > ROLLING_WAIT_WINDOW * 4) {
      this.recentAllWaits.shift();
    }

    const isFractional = job.category === 'frag';
    if (isFractional) {
      const node = this.nodes[nodeIds[0]];
      let remaining = job.gpus;
      for (let s = 0; s < GPUS_PER_NODE && remaining > 0; s++) {
        if (node.slots[s].jobId === null) {
          node.slots[s] = {
            jobId: job.id,
            category: job.category,
            jobGpus: job.gpus,
            isFractional: true,
          };
          remaining--;
        }
      }
      this.recomputeNodeState(node);
    } else {
      for (const nid of nodeIds) {
        const node = this.nodes[nid];
        for (let s = 0; s < GPUS_PER_NODE; s++) {
          node.slots[s] = {
            jobId: job.id,
            category: job.category,
            jobGpus: job.gpus,
            isFractional: false,
          };
        }
        this.recomputeNodeState(node);
      }
    }
  }

  private computeExpectedWaitForCategories(cats: JobCategoryId[]): { avg: number; p95: number } {
    const combined: number[] = [];
    for (const c of cats) {
      const samples = this.categoryStats[c].recentWaitSamples;
      for (let i = 0; i < samples.length; i++) {
        combined.push(samples[i]);
      }
    }
    const allQueued = this.getAllQueuedJobs();
    for (const qJob of allQueued) {
      if (cats.includes(qJob.category)) {
        const elapsed = Math.max(0, this.time - qJob.arrivalTime);
        combined.push(elapsed);
      }
    }
    if (combined.length === 0) return { avg: 0, p95: 0 };
    const sum = combined.reduce((a, b) => a + b, 0);
    return {
      avg: sum / combined.length,
      p95: percentile(combined, 0.95),
    };
  }

  private buildHeadDiagnosis(queue: Job[], nodePool: ClusterNode[]): HeadBlockDiagnosis | null {
    if (queue.length === 0) return null;
    const head = queue[0];
    let freeWholeNodes = 0;
    let fragPartialNodes = 0;
    let strandedGpus = 0;
    let freeGpus = 0;
    for (const n of nodePool) {
      freeGpus += n.freeGpus;
      strandedGpus += n.strandedGpus;
      if (n.status === 'free') freeWholeNodes++;
      if (n.status === 'frag_partial') fragPartialNodes++;
    }
    const shortfallNodes = Math.max(0, head.nodesRequired - freeWholeNodes);
    const infeasiblePartition = head.nodesRequired > nodePool.length;
    const blockedByFragmentation =
      !infeasiblePartition &&
      head.category !== 'frag' &&
      freeGpus >= head.gpus &&
      freeWholeNodes < head.nodesRequired;

    return {
      job: { ...head },
      waitedMinutes: Math.max(0, this.time - head.arrivalTime),
      freeWholeNodes,
      neededNodes: head.nodesRequired,
      shortfallNodes,
      fragmentedNodesCount: fragPartialNodes,
      strandedGpusCount: strandedGpus,
      blockedByFragmentation,
      infeasiblePartition,
    };
  }

  private buildPartitionStats(
    id: PartitionId,
    nodePool: ClusterNode[],
    queue: Job[],
    categories: JobCategoryId[]
  ): PartitionStats {
    const nodeCount = nodePool.length;
    const totalGpus = nodeCount * GPUS_PER_NODE;
    let usedGpus = 0;
    let fragUsedGpus = 0;
    let strandedGpus = 0;
    let freeWholeNodes = 0;
    let fragPartialNodes = 0;
    let fragFullNodes = 0;
    let fullJobNodes = 0;

    for (const n of nodePool) {
      usedGpus += n.usedGpus;
      strandedGpus += n.strandedGpus;
      if (n.status === 'free') freeWholeNodes++;
      else if (n.status === 'full_job') fullJobNodes++;
      else if (n.status === 'frag_partial') {
        fragPartialNodes++;
        fragUsedGpus += n.usedGpus;
      } else if (n.status === 'frag_full') {
        fragFullNodes++;
        fragUsedGpus += n.usedGpus;
      }
    }

    const catSet = new Set(categories);
    let runningJobsCount = 0;
    for (const j of this.runningJobs.values()) {
      if (catSet.has(j.category)) runningJobsCount++;
    }

    let queuedGpusTotal = 0;
    for (const q of queue) queuedGpusTotal += q.gpus;

    const w = this.computeExpectedWaitForCategories(categories);
    const infeasibleCategories = categories.filter(
      (cid) => (this.config.ratios[cid] || 0) > 0 && getCategoryMinNodes(cid) > nodeCount
    );

    return {
      id,
      nodeCount,
      totalGpus,
      usedGpus,
      fragUsedGpus,
      freeGpus: totalGpus - usedGpus,
      strandedGpus,
      utilization: totalGpus > 0 ? (usedGpus / totalGpus) * 100 : 0,
      freeWholeNodes,
      fragPartialNodes,
      fragFullNodes,
      fullJobNodes,
      runningJobsCount,
      queuedJobsCount: queue.length,
      queuedGpusTotal,
      avgWait: w.avg,
      queuePreview: queue.slice(0, 10).map((j) => ({ ...j })),
      headDiagnosis: this.buildHeadDiagnosis(queue, nodePool),
      categories,
      infeasibleCategories,
    };
  }

  private recordHistoryPoint(): void {
    const totalGpus = this.config.nodeCount * GPUS_PER_NODE;
    let usedGpus = 0;
    let fragUsedGpus = 0;
    let strandedGpus = 0;
    let fragPartialNodes = 0;
    let freeWholeNodes = 0;

    for (const n of this.nodes) {
      usedGpus += n.usedGpus;
      strandedGpus += n.strandedGpus;
      if (n.status === 'free') freeWholeNodes++;
      if (n.status === 'frag_partial') fragPartialNodes++;
      if (n.hasFractional) fragUsedGpus += n.usedGpus;
    }

    const allW = this.computeExpectedWaitForCategories([
      'frag',
      'g8',
      'g16',
      'g32',
      'g64',
      'g128',
      'g256',
      'g512',
    ]);
    const fragW = this.computeExpectedWaitForCategories(['frag']);
    const medW = this.computeExpectedWaitForCategories(['g8', 'g16', 'g32', 'g64']);
    const largeW = this.computeExpectedWaitForCategories(['g128', 'g256', 'g512']);

    const allQueued = this.getAllQueuedJobs();
    let queuedGpus = 0;
    for (const q of allQueued) queuedGpus += q.gpus;

    const tideMult = computeTideMultiplier(this.time, this.config.tide);

    this.history.push({
      time: this.time,
      utilization: (usedGpus / totalGpus) * 100,
      fragGpuShare: (fragUsedGpus / totalGpus) * 100,
      strandedRatio: (strandedGpus / totalGpus) * 100,
      fragmentedNodeRatio: (fragPartialNodes / this.config.nodeCount) * 100,
      freeWholeNodeRatio: (freeWholeNodes / this.config.nodeCount) * 100,
      avgWaitAll: allW.avg,
      avgWaitFrag: fragW.avg,
      avgWaitMedium: medW.avg,
      avgWaitLarge: largeW.avg,
      queueLength: allQueued.length,
      queuedGpus,
      effectiveLoadPct: this.config.targetLoad * tideMult * 100,
    });

    if (this.history.length > MAX_HISTORY_POINTS) {
      this.history.shift();
    }
  }

  public getSnapshot(): SimSnapshot {
    const totalGpus = this.config.nodeCount * GPUS_PER_NODE;
    let usedGpus = 0;
    let fragUsedGpus = 0;
    let fullUsedGpus = 0;
    let strandedGpus = 0;
    let freeWholeNodes = 0;
    let fullJobNodes = 0;
    let fragPartialNodes = 0;
    let fragFullNodes = 0;

    for (const n of this.nodes) {
      usedGpus += n.usedGpus;
      strandedGpus += n.strandedGpus;
      if (n.status === 'free') {
        freeWholeNodes++;
      } else if (n.status === 'full_job') {
        fullJobNodes++;
        fullUsedGpus += n.usedGpus;
      } else if (n.status === 'frag_partial') {
        fragPartialNodes++;
        fragUsedGpus += n.usedGpus;
      } else if (n.status === 'frag_full') {
        fragFullNodes++;
        fragUsedGpus += n.usedGpus;
      }
    }

    const freeGpus = totalGpus - usedGpus;

    const catStatsOut = {} as Record<JobCategoryId, CategoryStats>;
    for (const c of JOB_CATEGORIES) {
      const base = this.categoryStats[c.id];
      catStatsOut[c.id] = {
        ...base,
        queuedCount: 0,
        runningCount: 0,
        maxQueueWait: 0,
        avgWait: 0,
        p95Wait: 0,
        recentWaitSamples: [...base.recentWaitSamples],
      };
    }

    for (const j of this.runningJobs.values()) {
      catStatsOut[j.category].runningCount++;
    }

    const allQueued = this.getAllQueuedJobs();
    let queuedGpusTotal = 0;
    for (const j of allQueued) {
      queuedGpusTotal += j.gpus;
      const st = catStatsOut[j.category];
      st.queuedCount++;
      const waited = Math.max(0, this.time - j.arrivalTime);
      if (waited > st.maxQueueWait) st.maxQueueWait = waited;
    }

    for (const c of JOB_CATEGORIES) {
      const w = this.computeExpectedWaitForCategories([c.id]);
      catStatsOut[c.id].avgWait = w.avg;
      catStatsOut[c.id].p95Wait = w.p95;
    }

    const allW = this.computeExpectedWaitForCategories([
      'frag',
      'g8',
      'g16',
      'g32',
      'g64',
      'g128',
      'g256',
      'g512',
    ]);
    const fragW = this.computeExpectedWaitForCategories(['frag']);
    const medW = this.computeExpectedWaitForCategories(['g8', 'g16', 'g32', 'g64']);
    const largeW = this.computeExpectedWaitForCategories(['g128', 'g256', 'g512']);

    let partitions: { A: PartitionStats; B: PartitionStats } | null = null;
    let headDiagnosis: HeadBlockDiagnosis | null = null;
    let queuePreview: Job[] = [];

    if (!this.config.partition.enabled) {
      headDiagnosis = this.buildHeadDiagnosis(this.sharedQueue, this.nodes);
      queuePreview = this.sharedQueue.slice(0, 14).map((j) => ({ ...j }));
    } else {
      const splitIdx = Math.max(0, Math.min(this.config.nodeCount, this.config.partition.queueANodes));
      const nodesA = this.nodes.slice(0, splitIdx);
      const nodesB = this.nodes.slice(splitIdx);
      const aCats = JOB_CATEGORIES.map((c) => c.id).filter((id) =>
        this.config.partition.queueACategories.includes(id)
      );
      const bCats = JOB_CATEGORIES.map((c) => c.id).filter(
        (id) => !this.config.partition.queueACategories.includes(id)
      );
      const statsA = this.buildPartitionStats('A', nodesA, this.queueA, aCats);
      const statsB = this.buildPartitionStats('B', nodesB, this.queueB, bCats);
      partitions = { A: statsA, B: statsB };
      // Pick whichever queue has a blocked head (prioritize B / fragmentation block)
      headDiagnosis = statsB.headDiagnosis ?? statsA.headDiagnosis;
      queuePreview = [...allQueued]
        .sort((a, b) => a.arrivalTime - b.arrivalTime)
        .slice(0, 14)
        .map((j) => ({ ...j }));
    }

    const windowSpan = Math.min(60, Math.max(1, this.time));
    const throughputJobsPerHour = (this.completedTimestamps.length / windowSpan) * 60;
    const tideMultiplier = computeTideMultiplier(this.time, this.config.tide);
    const effectiveOfferedLoadPct = this.config.targetLoad * tideMultiplier * 100;

    const nodesCopy: ClusterNode[] = this.nodes.map((n) => ({
      ...n,
      runningJobIds: [...n.runningJobIds],
      slots: n.slots.map((s) => ({ ...s })),
    }));

    return {
      time: this.time,
      nodeCount: this.config.nodeCount,
      totalGpus,
      usedGpus,
      fragUsedGpus,
      fullUsedGpus,
      freeGpus,
      strandedGpus,
      utilization: (usedGpus / totalGpus) * 100,
      strandedOfTotalPct: (strandedGpus / totalGpus) * 100,
      strandedOfFreePct: freeGpus > 0 ? (strandedGpus / freeGpus) * 100 : 0,
      freeWholeNodes,
      fullJobNodes,
      fragPartialNodes,
      fragFullNodes,
      totalFragNodes: fragPartialNodes + fragFullNodes,
      runningJobsCount: this.runningJobs.size,
      queuedJobsCount: allQueued.length,
      queuedGpusTotal,
      avgWaitAll: allW.avg,
      p95WaitAll: allW.p95,
      avgWaitFrag: fragW.avg,
      avgWaitMedium: medW.avg,
      avgWaitLarge: largeW.avg,
      throughputJobsPerHour,
      tideMultiplier,
      effectiveOfferedLoadPct,
      categoryStats: catStatsOut,
      nodes: nodesCopy,
      queuePreview,
      headDiagnosis,
      partitionEnabled: this.config.partition.enabled,
      partitions,
      history: [...this.history],
    };
  }

  public getRunningJob(jobId: number): Job | undefined {
    return this.runningJobs.get(jobId);
  }

  public getExportJobLogs(): JobLogEntry[] {
    const out: JobLogEntry[] = [...this.completedJobLogs];
    for (const job of this.runningJobs.values()) {
      out.push({
        id: job.id,
        category: job.category,
        gpus: job.gpus,
        nodesRequired: job.nodesRequired,
        partition: job.partition,
        status: 'running',
        arrivalTime: job.arrivalTime,
        startTime: job.startTime,
        endTime: job.endTime,
        waitTime: job.startTime !== null ? Math.max(0, job.startTime - job.arrivalTime) : 0,
        duration: job.duration,
      });
    }
    for (const job of this.getAllQueuedJobs()) {
      out.push({
        id: job.id,
        category: job.category,
        gpus: job.gpus,
        nodesRequired: job.nodesRequired,
        partition: job.partition,
        status: 'queued',
        arrivalTime: job.arrivalTime,
        startTime: null,
        endTime: null,
        waitTime: Math.max(0, this.time - job.arrivalTime),
        duration: job.duration,
      });
    }
    out.sort((a, b) => a.id - b.id);
    return out;
  }
}
