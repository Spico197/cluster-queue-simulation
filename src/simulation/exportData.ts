import { BaselineSnapshot, JOB_CATEGORIES, JobLogEntry, SimConfig, SimSnapshot } from './types';

function makeTimestampTag(): string {
  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Exports full experiment configuration, summary KPIs, per-category stats,
 * optional baseline comparison, and full time-series history as JSON.
 */
export function exportReportJson(
  config: SimConfig,
  snapshot: SimSnapshot,
  baseline: BaselineSnapshot | null
): void {
  const categorySummary = JOB_CATEGORIES.map((c) => {
    const st = snapshot.categoryStats[c.id];
    return {
      category: c.id,
      label: c.label,
      configured_ratio_pct: config.ratios[c.id],
      arrived: st.arrived,
      started: st.started,
      completed: st.completed,
      running_now: st.runningCount,
      queued_now: st.queuedCount,
      avg_wait_min: Number(st.avgWait.toFixed(3)),
      p95_wait_min: Number(st.p95Wait.toFixed(3)),
      max_queue_wait_min: Number(st.maxQueueWait.toFixed(3)),
    };
  });

  const payload = {
    exported_at: new Date().toISOString(),
    simulated_time_min: Number(snapshot.time.toFixed(2)),
    simulated_time_hours: Number((snapshot.time / 60).toFixed(3)),
    config,
    summary: {
      node_count: snapshot.nodeCount,
      total_gpus: snapshot.totalGpus,
      used_gpus: snapshot.usedGpus,
      frag_used_gpus: snapshot.fragUsedGpus,
      full_used_gpus: snapshot.fullUsedGpus,
      free_gpus: snapshot.freeGpus,
      stranded_gpus: snapshot.strandedGpus,
      utilization_pct: Number(snapshot.utilization.toFixed(2)),
      stranded_of_total_pct: Number(snapshot.strandedOfTotalPct.toFixed(2)),
      stranded_of_free_pct: Number(snapshot.strandedOfFreePct.toFixed(2)),
      free_whole_nodes: snapshot.freeWholeNodes,
      full_job_nodes: snapshot.fullJobNodes,
      frag_partial_nodes: snapshot.fragPartialNodes,
      frag_full_nodes: snapshot.fragFullNodes,
      running_jobs: snapshot.runningJobsCount,
      queued_jobs: snapshot.queuedJobsCount,
      queued_gpus_total: snapshot.queuedGpusTotal,
      avg_wait_all_min: Number(snapshot.avgWaitAll.toFixed(3)),
      p95_wait_all_min: Number(snapshot.p95WaitAll.toFixed(3)),
      avg_wait_frag_min: Number(snapshot.avgWaitFrag.toFixed(3)),
      avg_wait_medium_min: Number(snapshot.avgWaitMedium.toFixed(3)),
      avg_wait_large_min: Number(snapshot.avgWaitLarge.toFixed(3)),
      throughput_jobs_per_hour: Number(snapshot.throughputJobsPerHour.toFixed(2)),
      tide_multiplier: Number(snapshot.tideMultiplier.toFixed(3)),
      effective_offered_load_pct: Number(snapshot.effectiveOfferedLoadPct.toFixed(2)),
    },
    partitions: snapshot.partitions
      ? {
          A: {
            node_count: snapshot.partitions.A.nodeCount,
            categories: snapshot.partitions.A.categories,
            utilization_pct: Number(snapshot.partitions.A.utilization.toFixed(2)),
            stranded_gpus: snapshot.partitions.A.strandedGpus,
            free_whole_nodes: snapshot.partitions.A.freeWholeNodes,
            queued_jobs: snapshot.partitions.A.queuedJobsCount,
            avg_wait_min: Number(snapshot.partitions.A.avgWait.toFixed(3)),
          },
          B: {
            node_count: snapshot.partitions.B.nodeCount,
            categories: snapshot.partitions.B.categories,
            utilization_pct: Number(snapshot.partitions.B.utilization.toFixed(2)),
            stranded_gpus: snapshot.partitions.B.strandedGpus,
            free_whole_nodes: snapshot.partitions.B.freeWholeNodes,
            queued_jobs: snapshot.partitions.B.queuedJobsCount,
            avg_wait_min: Number(snapshot.partitions.B.avgWait.toFixed(3)),
          },
        }
      : null,
    baseline_comparison: baseline,
    categories: categorySummary,
    time_series: snapshot.history,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(blob, `gpu-sim-report-${makeTimestampTag()}.json`);
}

/**
 * Exports time-series telemetry history as UTF-8 BOM CSV (Excel/Pandas ready).
 */
export function exportTimeSeriesCsv(snapshot: SimSnapshot): void {
  const headers = [
    'time_min',
    'time_hours',
    'utilization_pct',
    'frag_gpu_share_pct',
    'stranded_gpu_pct',
    'fragmented_node_pct',
    'free_whole_node_pct',
    'avg_wait_all_min',
    'avg_wait_frag_min',
    'avg_wait_medium_min',
    'avg_wait_large_min',
    'queue_length',
    'queued_gpus',
    'effective_load_pct',
  ];

  const rows = snapshot.history.map((p) =>
    [
      p.time.toFixed(2),
      (p.time / 60).toFixed(3),
      p.utilization.toFixed(2),
      p.fragGpuShare.toFixed(2),
      p.strandedRatio.toFixed(2),
      p.fragmentedNodeRatio.toFixed(2),
      p.freeWholeNodeRatio.toFixed(2),
      p.avgWaitAll.toFixed(3),
      p.avgWaitFrag.toFixed(3),
      p.avgWaitMedium.toFixed(3),
      p.avgWaitLarge.toFixed(3),
      p.queueLength,
      p.queuedGpus,
      p.effectiveLoadPct.toFixed(2),
    ]
      .map(csvCell)
      .join(',')
  );

  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, `gpu-sim-timeseries-${makeTimestampTag()}.csv`);
}

/**
 * Exports per-job execution & queuing trace logs as UTF-8 BOM CSV for CDF/quantile analysis.
 */
export function exportJobLogsCsv(logs: JobLogEntry[]): void {
  const headers = [
    'job_id',
    'category',
    'gpus',
    'nodes_required',
    'partition',
    'status',
    'arrival_time_min',
    'start_time_min',
    'end_time_min',
    'wait_time_min',
    'duration_min',
  ];

  const rows = logs.map((j) =>
    [
      j.id,
      j.category,
      j.gpus,
      j.nodesRequired,
      j.partition,
      j.status,
      j.arrivalTime.toFixed(2),
      j.startTime !== null ? j.startTime.toFixed(2) : '',
      j.endTime !== null ? j.endTime.toFixed(2) : '',
      j.waitTime.toFixed(3),
      j.duration.toFixed(2),
    ]
      .map(csvCell)
      .join(',')
  );

  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, `gpu-sim-jobs-${makeTimestampTag()}.csv`);
}
