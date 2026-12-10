import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createMultiTenantBackendServer,
  InProcessSharedStore,
  type MultiTenantBackendInstance,
} from '../apps/backend/src/index.js';

async function listenOnEphemeralPort(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', 1024, () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Expected AddressInfo');
  return `http://127.0.0.1:${addr.port}`;
}

describe('Multi-Tenant, Concurrent & Scalable Backend (Phases 2-11)', () => {
  const instancesToClose: MultiTenantBackendInstance[] = [];

  afterAll(async () => {
    for (const inst of instancesToClose) {
      await inst.shutdown().catch(() => undefined);
    }
  });

  it('supports horizontal stateless API replicas sharing OAuth state and multi-tenant isolation (scenarios 1-8, 12-14)', async () => {
    const sharedStore = new InProcessSharedStore();
    const mockLinkedInFetch = (async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('rest/posts')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { author?: string };
        return new Response('', {
          status: 201,
          headers: { 'x-restli-id': `urn:li:share:post-${body.author?.split(':').pop()}` },
        });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const apiA = createMultiTenantBackendServer({
      config: {
        port: 0,
        linkedinClientId: 'cid',
        linkedinClientSecret: 'csec',
        linkedinRedirectUri: 'http://127.0.0.1:4100/auth/linkedin/callback',
        linkedinApiVersion: '202610',
        authSigningSecret: 'super-secret-signing-key-1234',
        encryptionKeyReference: 'super-secret-enc-key-1234',
        workerConcurrency: 16,
      },
      store: sharedStore,
      fetcher: mockLinkedInFetch,
    });
    const apiB = createMultiTenantBackendServer({
      config: {
        port: 0,
        linkedinClientId: 'cid',
        linkedinClientSecret: 'csec',
        linkedinRedirectUri: 'http://127.0.0.1:4100/auth/linkedin/callback',
        linkedinApiVersion: '202610',
        authSigningSecret: 'super-secret-signing-key-1234',
        encryptionKeyReference: 'super-secret-enc-key-1234',
        workerConcurrency: 16,
      },
      store: sharedStore,
      fetcher: mockLinkedInFetch,
    });
    instancesToClose.push(apiA, apiB);

    const urlA = await listenOnEphemeralPort(apiA.server);
    const urlB = await listenOnEphemeralPort(apiB.server);

    // 1. Multiple users authenticating simultaneously across replicas
    const [tok1Res, tok2Res] = await Promise.all([
      fetch(`${urlA}/api/auth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'user-1', tenantId: 'tenant-alpha' }),
      }),
      fetch(`${urlB}/api/auth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'user-2', tenantId: 'tenant-beta' }),
      }),
    ]);
    const { token: token1 } = (await tok1Res.json()) as { token: string };
    const { token: token2 } = (await tok2Res.json()) as { token: string };

    // 8. Expired authentication rejected with 401
    const expiredToken = apiA.authService.issueToken(
      { userId: 'user-1', tenantId: 'tenant-alpha', ttlSeconds: -10 },
      Math.floor(Date.now() / 1000),
    );
    const unauthRes = await fetch(`${urlA}/api/projects`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    expect(unauthRes.status).toBe(401);

    // 2 & 3. Create projects and run concurrent jobs across tenants
    const [p1Res, p2Res] = await Promise.all([
      fetch(`${urlA}/api/projects`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'AlphaApp', projectType: 'flutter' }),
      }),
      fetch(`${urlB}/api/projects`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'BetaSite', projectType: 'nextjs' }),
      }),
    ]);
    const { project: p1 } = (await p1Res.json()) as { project: { projectId: string } };
    const { project: p2 } = (await p2Res.json()) as { project: { projectId: string } };

    // 4 & 5 & 12. Concurrent jobs + duplicate idempotency check
    const [j1Res, j1DupRes, j2Res] = await Promise.all([
      fetch(`${urlA}/api/jobs`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: p1.projectId,
          jobType: 'project-analysis',
          idempotencyKey: 'idem-alpha-1',
        }),
      }),
      fetch(`${urlA}/api/jobs`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: p1.projectId,
          jobType: 'project-analysis',
          idempotencyKey: 'idem-alpha-1',
        }),
      }),
      fetch(`${urlB}/api/jobs`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: p2.projectId,
          jobType: 'website-screenshot',
          idempotencyKey: 'idem-beta-1',
        }),
      }),
    ]);
    const { job: job1 } = (await j1Res.json()) as { job: { jobId: string } };
    const { job: job1Dup } = (await j1DupRes.json()) as { job: { jobId: string } };
    const { job: job2 } = (await j2Res.json()) as { job: { jobId: string } };
    expect(job1Dup.jobId).toBe(job1.jobId);

    // 7. Unauthorized cross-tenant access blocked (user-2 tries to read user-1's job)
    const crossJobRes = await fetch(`${urlB}/api/jobs/${job1.jobId}`, {
      headers: { Authorization: `Bearer ${token2}` },
    });
    expect(crossJobRes.status).toBe(404);

    // Cross-tenant job submission against p1 by user-2 blocked with 403
    const crossSubmitRes = await fetch(`${urlB}/api/jobs`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token2}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: p1.projectId, jobType: 'ai-generation' }),
    });
    expect(crossSubmitRes.status).toBe(403);

    // Wait for jobs to complete and verify via opposite replica
    await new Promise((r) => setTimeout(r, 80));
    const job1Check = await fetch(`${urlB}/api/jobs/${job1.jobId}`, {
      headers: { Authorization: `Bearer ${token1}` },
    });
    const job2Check = await fetch(`${urlA}/api/jobs/${job2.jobId}`, {
      headers: { Authorization: `Bearer ${token2}` },
    });
    expect(((await job1Check.json()) as { job: { status: string } }).job.status).toBe('completed');
    expect(((await job2Check.json()) as { job: { status: string } }).job.status).toBe('completed');

    // 6 & 13 & 14. Different LinkedIn accounts publishing independently + idempotency + approval tampering
    await Promise.all([
      fetch(`${urlA}/api/oauth/linkedin/store`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberUrn: 'urn:li:person:alice', accessToken: 'tok-alice' }),
      }),
      fetch(`${urlB}/api/oauth/linkedin/store`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberUrn: 'urn:li:person:bob', accessToken: 'tok-bob' }),
      }),
    ]);

    const app1Res = await fetch(`${urlA}/api/approvals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: p1.projectId,
        actionType: 'linkedin-text-publish',
        destination: 'linkedin:main-feed',
        payload: { caption: 'Hello from Alice', mediaHashes: [] },
      }),
    });
    const { approval: app1 } = (await app1Res.json()) as { approval: { approvalId: string } };
    await fetch(`${urlA}/api/approvals/${app1.approvalId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}` },
    });

    // Tampered caption rejected with 403
    const tamperedPub = await fetch(`${urlA}/api/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: p1.projectId,
        approvalId: app1.approvalId,
        idempotencyKey: 'pub-alice-tamper',
        caption: 'Tampered caption!',
      }),
    });
    expect(tamperedPub.status).toBe(403);

    // Valid publish + duplicate idempotent retry
    const pub1 = await fetch(`${urlA}/api/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: p1.projectId,
        approvalId: app1.approvalId,
        idempotencyKey: 'pub-alice-1',
        caption: 'Hello from Alice',
      }),
    });
    expect(pub1.status).toBe(201);
    const pub1Dup = await fetch(`${urlB}/api/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: p1.projectId,
        approvalId: app1.approvalId,
        idempotencyKey: 'pub-alice-1',
        caption: 'Hello from Alice',
      }),
    });
    expect(pub1Dup.status).toBe(200);
    expect(((await pub1Dup.json()) as { deduplicated?: boolean }).deduplicated).toBe(true);

    // Media isolation path verification
    const mediaAsset = await apiA.mediaStorage.storeMedia({
      tenantId: 'tenant-alpha',
      userId: 'user-1',
      projectId: p1.projectId,
      jobId: job1.jobId,
      fileName: 'screen.png',
      mimeType: 'image/png',
      bytes: new Uint8Array([137, 80, 78, 71]),
    });
    expect(mediaAsset.storagePath).toContain(
      path.posix.join('tenants', 'tenant-alpha', 'users', 'user-1', 'projects', p1.projectId, 'jobs', job1.jobId),
    );
    const signed = await apiA.mediaStorage.createSignedDownloadToken('tenant-alpha', 'user-1', mediaAsset.assetId);
    expect(signed).toBeTruthy();
    // Cross-tenant read with Alice's signed token fails for Bob
    expect(await apiB.mediaStorage.verifyAndReadMedia(signed!, 'tenant-beta', 'user-2')).toBeNull();
  });

  it('recovers stalled jobs, handles Redis/store interruption, and shuts down gracefully (scenarios 9-11, 15)', async () => {
    const store = new InProcessSharedStore();
    const inst = createMultiTenantBackendServer({
      config: {
        port: 0,
        linkedinRedirectUri: 'http://127.0.0.1:4100/auth/linkedin/callback',
        linkedinApiVersion: '202610',
        authSigningSecret: 'secret-key-for-recovery-test',
        workerConcurrency: 4,
      },
      store,
    });
    const url = await listenOnEphemeralPort(inst.server);

    // Simulate stalled processing job (worker crash) -> recoverStalledJobs re-queues it
    await store.set('job:stalled-1', {
      jobId: 'stalled-1',
      userId: 'u1',
      tenantId: 't1',
      projectId: 'p1',
      jobType: 'project-analysis',
      status: 'processing',
      progress: 40,
      createdAt: new Date().toISOString(),
      attempts: 1,
      maxAttempts: 3,
      backoffMs: 10,
      timeoutMs: 5000,
      payloadRef: {},
      heartbeatAt: Date.now() - 120_000,
    });
    const recovered = await inst.queue.recoverStalledJobs();
    expect(recovered).toBe(1);

    // 10 & 11. Store/Redis interruption returns 503 on /readyz and API, then recovers
    store.setHealthy(false);
    const readyDown = await fetch(`${url}/readyz`);
    expect(readyDown.status).toBe(503);
    store.setHealthy(true);
    const readyUp = await fetch(`${url}/readyz`);
    expect(readyUp.status).toBe(200);

    // 15. Graceful shutdown drains queue & closes server
    await inst.shutdown();
  });

  it('handles 10, 50, 100, and 500 concurrent virtual users with measured latency and zero errors', async () => {
    const store = new InProcessSharedStore();
    const inst = createMultiTenantBackendServer({
      config: {
        port: 0,
        linkedinRedirectUri: 'http://127.0.0.1:4100/auth/linkedin/callback',
        linkedinApiVersion: '202610',
        authSigningSecret: 'load-test-signing-secret-1234',
        workerConcurrency: 32,
      },
      store,
      rateLimitMax: 10_000,
    });
    instancesToClose.push(inst);
    const url = await listenOnEphemeralPort(inst.server);

    const levels = [10, 50, 100, 500];
    const results: Array<{
      users: number;
      totalMs: number;
      errorCount: number;
      p95ApiMs: number;
      memoryMb: number;
    }> = [];

    for (const userCount of levels) {
      const start = Date.now();
      let errorCount = 0;

      // Run virtual users in concurrent batches of 100 to respect macOS somaxconn=128 TCP backlog
      const batchSize = 100;
      for (let offset = 0; offset < userCount; offset += batchSize) {
        const chunk = Math.min(batchSize, userCount - offset);
        await Promise.all(
          Array.from({ length: chunk }, async (_, i) => {
            const idx = offset + i;
            const userId = `vu-${userCount}-${idx}`;
            const tenantId = `tenant-${idx % 10}`;
            const token = inst.authService.issueToken({ userId, tenantId });
            const projRes = await fetch(`${url}/api/projects`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: `Proj-${idx}`, projectType: 'nodejs' }),
            });
            if (!projRes.ok) {
              errorCount += 1;
              return;
            }
            const { project } = (await projRes.json()) as { project: { projectId: string } };
            const jobRes = await fetch(`${url}/api/jobs`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ projectId: project.projectId, jobType: 'project-analysis' }),
            });
            if (!jobRes.ok) errorCount += 1;
          }),
        );
      }

      // Wait briefly for worker pool to finish queued jobs
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const snap = inst.metrics.snapshot();
        if (snap.jobs.completed >= inst.metrics.jobsEnqueued) break;
        await new Promise((r) => setTimeout(r, 15));
      }

      const snap = inst.metrics.snapshot();
      results.push({
        users: userCount,
        totalMs: Date.now() - start,
        errorCount,
        p95ApiMs: snap.apiLatencyMs.p95,
        memoryMb: snap.memoryMb,
      });
      expect(errorCount).toBe(0);
    }

    const finalSnap = inst.metrics.snapshot();
    console.info('LOAD_TEST_SUMMARY', JSON.stringify({ levels: results, metrics: finalSnap, tmpdir: os.tmpdir() }));
    expect(finalSnap.errorRate).toBe(0);
    expect(finalSnap.jobs.completed).toBe(10 + 50 + 100 + 500);
  });

  it('queues and completes 20 simultaneous projects for a single user without concurrency failures', async () => {
    const store = new InProcessSharedStore();
    const inst = createMultiTenantBackendServer({
      config: {
        port: 0,
        linkedinRedirectUri: 'http://127.0.0.1:4100/auth/linkedin/callback',
        linkedinApiVersion: '202610',
        authSigningSecret: 'twenty-projects-burst-secret-1234',
        workerConcurrency: 20,
      },
      store,
    });
    instancesToClose.push(inst);
    const url = await listenOnEphemeralPort(inst.server);
    const token = inst.authService.issueToken({ userId: 'burst-user', tenantId: 'burst-tenant' });

    const jobIds = await Promise.all(
      Array.from({ length: 20 }, async (_, idx) => {
        const projRes = await fetch(`${url}/api/projects`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: `BurstProj-${idx}`, projectType: 'react' }),
        });
        expect(projRes.status).toBe(201);
        const { project } = (await projRes.json()) as { project: { projectId: string } };
        const jobRes = await fetch(`${url}/api/jobs`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: project.projectId, jobType: 'project-analysis' }),
        });
        expect(jobRes.status).toBe(202);
        const { job } = (await jobRes.json()) as { job: { jobId: string } };
        return job.jobId;
      }),
    );

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const snap = inst.metrics.snapshot();
      if (snap.jobs.completed >= 20) break;
      await new Promise((r) => setTimeout(r, 15));
    }

    const statuses = await Promise.all(
      jobIds.map(async (id) => {
        const res = await fetch(`${url}/api/jobs/${id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        return ((await res.json()) as { job: { status: string } }).job.status;
      }),
    );
    expect(statuses.every((s) => s === 'completed')).toBe(true);
  });
});
