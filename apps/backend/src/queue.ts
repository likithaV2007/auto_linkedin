import * as crypto from 'node:crypto';
import type { SharedStore } from './storage.js';
import type { MetricsCollector } from './observability.js';

export type BackgroundJobType =
  | 'project-analysis'
  | 'ai-generation'
  | 'website-screenshot'
  | 'backend-screenshot'
  | 'media-processing'
  | 'linkedin-publishing';

export type BackgroundJobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';

export interface BackgroundJobRecord<TPayload = Record<string, unknown>, TResult = unknown> {
  jobId: string;
  userId: string;
  tenantId: string;
  projectId: string;
  jobType: BackgroundJobType;
  status: BackgroundJobStatus;
  progress: number;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  attempts: number;
  maxAttempts: number;
  backoffMs: number;
  timeoutMs: number;
  idempotencyKey?: string;
  payloadRef: TPayload;
  result?: TResult;
  error?: { code: string; message: string };
  workerId?: string;
  heartbeatAt?: number;
}

export type JobHandler = (
  job: BackgroundJobRecord,
  ctx: {
    reportProgress: (percent: number) => Promise<void>;
    isCancelled: () => Promise<boolean>;
  },
) => Promise<unknown>;

export interface WorkerPoolOptions {
  concurrency?: number;
  pollIntervalMs?: number;
  stallTimeoutMs?: number;
  workerId?: string;
}

/**
 * BullMQ-compatible distributed job queue & worker pool backed by SharedStore.
 * Never stores raw workspace source code in payloads—only project/manifest references.
 */
export class DistributedJobQueue {
  private readonly handlers = new Map<BackgroundJobType, JobHandler>();
  private readonly pendingIds: string[] = [];
  private activeCount = 0;
  private running = false;
  private shuttingDown = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly workerId: string;
  private readonly concurrency: number;
  private readonly pollIntervalMs: number;
  private readonly stallTimeoutMs: number;

  constructor(
    private readonly store: SharedStore,
    private readonly metrics?: MetricsCollector,
    options: WorkerPoolOptions = {},
  ) {
    this.workerId = options.workerId ?? `worker-${crypto.randomUUID().slice(0, 8)}`;
    this.concurrency = Math.max(1, options.concurrency ?? 8);
    this.pollIntervalMs = options.pollIntervalMs ?? 20;
    this.stallTimeoutMs = options.stallTimeoutMs ?? 30_000;
  }

  public registerHandler(jobType: BackgroundJobType, handler: JobHandler): void {
    this.handlers.set(jobType, handler);
  }

  private jobKey(jobId: string): string {
    return `job:${jobId}`;
  }

  private idempotencyKey(tenantId: string, userId: string, key: string): string {
    return `job-idem:${tenantId}:${userId}:${key}`;
  }

  public async enqueue(params: {
    userId: string;
    tenantId: string;
    projectId: string;
    jobType: BackgroundJobType;
    payloadRef?: Record<string, unknown>;
    maxAttempts?: number;
    backoffMs?: number;
    timeoutMs?: number;
    idempotencyKey?: string;
  }): Promise<BackgroundJobRecord> {
    if (this.shuttingDown) {
      throw new Error('Queue is shutting down and cannot accept new jobs.');
    }

    if (params.idempotencyKey) {
      const existingId = await this.store.get<string>(
        this.idempotencyKey(params.tenantId, params.userId, params.idempotencyKey),
      );
      if (existingId) {
        const existingJob = await this.store.get<BackgroundJobRecord>(this.jobKey(existingId));
        if (existingJob) return existingJob;
      }
    }

    const job: BackgroundJobRecord = {
      jobId: crypto.randomUUID(),
      userId: params.userId,
      tenantId: params.tenantId,
      projectId: params.projectId,
      jobType: params.jobType,
      status: 'queued',
      progress: 0,
      createdAt: new Date().toISOString(),
      attempts: 0,
      maxAttempts: params.maxAttempts ?? 3,
      backoffMs: params.backoffMs ?? 50,
      timeoutMs: params.timeoutMs ?? 30_000,
      idempotencyKey: params.idempotencyKey,
      payloadRef: params.payloadRef ?? {},
    };

    if (params.idempotencyKey) {
      const won = await this.store.setIfAbsent(
        this.idempotencyKey(params.tenantId, params.userId, params.idempotencyKey),
        job.jobId,
        24 * 60 * 60 * 1000,
      );
      if (!won) {
        const existingId = await this.store.get<string>(
          this.idempotencyKey(params.tenantId, params.userId, params.idempotencyKey),
        );
        if (existingId) {
          const existingJob = await this.store.get<BackgroundJobRecord>(this.jobKey(existingId));
          if (existingJob) return existingJob;
        }
      }
    }

    await this.store.set(this.jobKey(job.jobId), job);
    this.pendingIds.push(job.jobId);
    if (this.metrics) this.metrics.jobsEnqueued += 1;
    this.pump();
    return job;
  }

  public async getOwnedJob(
    tenantId: string,
    userId: string,
    jobId: string,
  ): Promise<BackgroundJobRecord | null> {
    const job = await this.store.get<BackgroundJobRecord>(this.jobKey(jobId));
    if (!job) return null;
    if (job.tenantId !== tenantId || job.userId !== userId) {
      return null;
    }
    return job;
  }

  public async cancelOwnedJob(
    tenantId: string,
    userId: string,
    jobId: string,
  ): Promise<BackgroundJobRecord | null> {
    const job = await this.getOwnedJob(tenantId, userId, jobId);
    if (!job) return null;
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return job;
    }
    job.status = 'cancelled';
    job.completedAt = new Date().toISOString();
    await this.store.set(this.jobKey(jobId), job);
    if (this.metrics) this.metrics.jobsCancelled += 1;
    return job;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.shuttingDown = false;
    this.pollTimer = setInterval(() => {
      void this.recoverStalledJobs();
      this.pump();
    }, this.pollIntervalMs);
    this.pump();
  }

  public async recoverStalledJobs(nowMs = Date.now()): Promise<number> {
    let recovered = 0;
    try {
      const keys = await this.store.keys('job:');
      for (const k of keys) {
        const job = await this.store.get<BackgroundJobRecord>(k);
        if (
          job &&
          job.status === 'processing' &&
          job.heartbeatAt !== undefined &&
          nowMs - job.heartbeatAt > this.stallTimeoutMs
        ) {
          if (job.attempts < job.maxAttempts) {
            job.status = 'queued';
            job.workerId = undefined;
            job.heartbeatAt = undefined;
            await this.store.set(k, job);
            this.pendingIds.push(job.jobId);
            recovered += 1;
          } else {
            job.status = 'failed';
            job.error = { code: 'stalled_job', message: 'Worker stalled and max attempts exhausted.' };
            job.completedAt = new Date().toISOString();
            await this.store.set(k, job);
            if (this.metrics) this.metrics.jobsFailed += 1;
          }
        }
      }
    } catch {
      // store may be temporarily unavailable
    }
    return recovered;
  }

  private pump(): void {
    if (!this.running || this.shuttingDown) return;
    while (this.activeCount < this.concurrency && this.pendingIds.length > 0) {
      const nextId = this.pendingIds.shift();
      if (!nextId) break;
      this.activeCount += 1;
      if (this.metrics) this.metrics.activeWorkers = this.activeCount;
      void this.executeJob(nextId).finally(() => {
        this.activeCount -= 1;
        if (this.metrics) this.metrics.activeWorkers = this.activeCount;
        this.pump();
      });
    }
  }

  private async executeJob(jobId: string): Promise<void> {
    const job = await this.store.get<BackgroundJobRecord>(this.jobKey(jobId));
    if (!job || job.status === 'cancelled' || job.status === 'completed') return;

    const handler = this.handlers.get(job.jobType);
    if (!handler) {
      job.status = 'failed';
      job.error = { code: 'unsupported_job_type', message: `No worker handler for ${job.jobType}` };
      job.completedAt = new Date().toISOString();
      await this.store.set(this.jobKey(jobId), job);
      if (this.metrics) this.metrics.jobsFailed += 1;
      return;
    }

    const enqueuedMs = Date.parse(job.createdAt);
    const startMs = Date.now();
    if (this.metrics && !Number.isNaN(enqueuedMs)) {
      this.metrics.recordQueueWait(Math.max(0, startMs - enqueuedMs));
    }

    job.status = 'processing';
    job.attempts += 1;
    job.startedAt = new Date(startMs).toISOString();
    job.workerId = this.workerId;
    job.heartbeatAt = startMs;
    await this.store.set(this.jobKey(jobId), job);

    try {
      const result = await Promise.race([
        handler(job, {
          reportProgress: async (percent: number) => {
            const latest = await this.store.get<BackgroundJobRecord>(this.jobKey(jobId));
            if (!latest || latest.status === 'cancelled') return;
            latest.progress = Math.max(0, Math.min(100, percent));
            latest.heartbeatAt = Date.now();
            await this.store.set(this.jobKey(jobId), latest);
          },
          isCancelled: async () => {
            const latest = await this.store.get<BackgroundJobRecord>(this.jobKey(jobId));
            return latest?.status === 'cancelled';
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Job timed out after ${job.timeoutMs}ms`)), job.timeoutMs),
        ),
      ]);

      const latest = await this.store.get<BackgroundJobRecord>(this.jobKey(jobId));
      if (latest?.status === 'cancelled') return;

      const completedMs = Date.now();
      job.status = 'completed';
      job.progress = 100;
      job.result = result;
      job.completedAt = new Date(completedMs).toISOString();
      await this.store.set(this.jobKey(jobId), job);
      if (this.metrics) {
        this.metrics.recordJobCompletion(Math.max(0, completedMs - startMs));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (job.attempts < job.maxAttempts) {
        job.status = 'queued';
        job.error = { code: 'retry_scheduled', message: msg };
        await this.store.set(this.jobKey(jobId), job);
        const delay = job.backoffMs * Math.pow(2, job.attempts - 1);
        setTimeout(() => {
          if (!this.shuttingDown) {
            this.pendingIds.push(jobId);
            this.pump();
          }
        }, delay);
      } else {
        job.status = 'failed';
        job.error = { code: 'job_failed', message: msg };
        job.completedAt = new Date().toISOString();
        await this.store.set(this.jobKey(jobId), job);
        if (this.metrics) this.metrics.jobsFailed += 1;
      }
    }
  }

  public async drain(timeoutMs = 5000): Promise<void> {
    this.shuttingDown = true;
    this.running = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    const deadline = Date.now() + timeoutMs;
    while (this.activeCount > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  }
}
