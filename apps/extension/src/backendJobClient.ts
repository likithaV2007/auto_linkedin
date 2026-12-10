export type RemoteJobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';

export interface RemoteJobState {
  jobId: string;
  userId: string;
  tenantId: string;
  projectId: string;
  jobType: string;
  status: RemoteJobStatus;
  progress: number;
  result?: unknown;
  error?: { code: string; message: string };
}

/**
 * Extension-side client for tracking user-owned background jobs on the
 * horizontally scalable Dev2Share backend with reconnection and cancellation.
 */
export class BackendJobClient {
  constructor(
    private readonly baseUrl: string,
    private readonly bearerToken: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.bearerToken}`,
      'Content-Type': 'application/json',
    };
  }

  public async submitJob(params: {
    projectId: string;
    jobType: string;
    idempotencyKey?: string;
    payloadRef?: Record<string, unknown>;
  }): Promise<RemoteJobState> {
    const res = await this.fetcher(`${this.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      throw new Error(`Failed to submit background job (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as { job: RemoteJobState };
    return data.job;
  }

  public async getJobStatus(jobId: string): Promise<RemoteJobState> {
    const res = await this.fetcher(`${this.baseUrl}/api/jobs/${encodeURIComponent(jobId)}`, {
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`Job status unavailable (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as { job: RemoteJobState };
    return data.job;
  }

  public async cancelJob(jobId: string): Promise<RemoteJobState> {
    const res = await this.fetcher(`${this.baseUrl}/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`Failed to cancel job (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as { job: RemoteJobState };
    return data.job;
  }

  public async pollUntilSettled(
    jobId: string,
    onProgress?: (job: RemoteJobState) => void,
    options: { intervalMs?: number; maxAttempts?: number; signal?: AbortSignal } = {},
  ): Promise<RemoteJobState> {
    const intervalMs = options.intervalMs ?? 500;
    const maxAttempts = options.maxAttempts ?? 120;
    let consecutiveErrors = 0;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (options.signal?.aborted) {
        return this.cancelJob(jobId);
      }
      try {
        const job = await this.getJobStatus(jobId);
        consecutiveErrors = 0;
        onProgress?.(job);
        if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
          return job;
        }
      } catch (err) {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 5) throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs * Math.min(4, consecutiveErrors + 1)));
    }
    throw new Error(`Timed out waiting for job ${jobId}.`);
  }
}
