export interface StructuredLogEntry {
  level: 'info' | 'warn' | 'error';
  event: string;
  requestId?: string;
  tenantId?: string;
  userId?: string;
  jobId?: string;
  durationMs?: number;
  detail?: Record<string, unknown>;
  timestamp: string;
}

export class StructuredLogger {
  private readonly entries: StructuredLogEntry[] = [];

  public log(entry: Omit<StructuredLogEntry, 'timestamp'>): void {
    const full: StructuredLogEntry = {
      ...entry,
      timestamp: new Date().toISOString(),
    };
    this.entries.push(full);
    if (this.entries.length > 500) {
      this.entries.shift();
    }
  }

  public getRecent(limit = 50): StructuredLogEntry[] {
    return this.entries.slice(-limit);
  }
}

export class MetricsCollector {
  public httpRequestsTotal = 0;
  public httpErrorsTotal = 0;
  public jobsEnqueued = 0;
  public jobsCompleted = 0;
  public jobsFailed = 0;
  public jobsCancelled = 0;
  public activeWorkers = 0;
  private readonly apiLatenciesMs: number[] = [];
  private readonly queueWaitTimesMs: number[] = [];
  private readonly jobCompletionTimesMs: number[] = [];

  private pushSample(arr: number[], value: number): void {
    arr.push(value);
    if (arr.length > 5000) arr.shift();
  }

  public recordApiLatency(ms: number): void {
    this.httpRequestsTotal += 1;
    this.pushSample(this.apiLatenciesMs, ms);
  }

  public recordQueueWait(ms: number): void {
    this.pushSample(this.queueWaitTimesMs, ms);
  }

  public recordJobCompletion(ms: number): void {
    this.jobsCompleted += 1;
    this.pushSample(this.jobCompletionTimesMs, ms);
  }

  private percentile(arr: number[], p: number): number {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(2));
  }

  public snapshot(): {
    httpRequestsTotal: number;
    httpErrorsTotal: number;
    errorRate: number;
    apiLatencyMs: { p50: number; p95: number; p99: number };
    queueWaitMs: { p50: number; p95: number; p99: number };
    jobCompletionMs: { p50: number; p95: number; p99: number };
    jobs: { enqueued: number; completed: number; failed: number; cancelled: number };
    activeWorkers: number;
    memoryMb: number;
  } {
    const errorRate =
      this.httpRequestsTotal > 0 ? Number((this.httpErrorsTotal / this.httpRequestsTotal).toFixed(4)) : 0;
    return {
      httpRequestsTotal: this.httpRequestsTotal,
      httpErrorsTotal: this.httpErrorsTotal,
      errorRate,
      apiLatencyMs: {
        p50: this.percentile(this.apiLatenciesMs, 50),
        p95: this.percentile(this.apiLatenciesMs, 95),
        p99: this.percentile(this.apiLatenciesMs, 99),
      },
      queueWaitMs: {
        p50: this.percentile(this.queueWaitTimesMs, 50),
        p95: this.percentile(this.queueWaitTimesMs, 95),
        p99: this.percentile(this.queueWaitTimesMs, 99),
      },
      jobCompletionMs: {
        p50: this.percentile(this.jobCompletionTimesMs, 50),
        p95: this.percentile(this.jobCompletionTimesMs, 95),
        p99: this.percentile(this.jobCompletionTimesMs, 99),
      },
      jobs: {
        enqueued: this.jobsEnqueued,
        completed: this.jobsCompleted,
        failed: this.jobsFailed,
        cancelled: this.jobsCancelled,
      },
      activeWorkers: this.activeWorkers,
      memoryMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2)),
    };
  }
}
