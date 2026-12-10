import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AIConcurrencyManager } from './aiConcurrency.js';
import { TenantApprovalService } from './approvalStore.js';
import { AuthService, DistributedRateLimiter, type AuthenticatedPrincipal } from './auth.js';
import { IsolatedMediaStorage } from './mediaStorage.js';
import { TenantOAuthVault } from './oauthVault.js';
import { MetricsCollector, StructuredLogger } from './observability.js';
import { DistributedJobQueue, type BackgroundJobType } from './queue.js';
import { InProcessSharedStore, TenantProjectRepository, type SharedStore } from './storage.js';

export * from './aiConcurrency.js';
export * from './approvalStore.js';
export * from './auth.js';
export * from './mediaStorage.js';
export * from './oauthVault.js';
export * from './observability.js';
export * from './queue.js';
export * from './storage.js';

export interface BackendEnvConfig {
  port: number;
  linkedinClientId?: string;
  linkedinClientSecret?: string;
  linkedinRedirectUri: string;
  linkedinApiVersion: string;
  encryptionKeyReference?: string;
  authSigningSecret?: string;
  workerConcurrency?: number;
}

export function loadDotEnvIfPresent(envPath = path.resolve(process.cwd(), '.env')): void {
  try {
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore .env read errors
  }
}

export function loadBackendConfig(env: NodeJS.ProcessEnv = process.env): BackendEnvConfig {
  const port = Number(env.PORT ?? 4100);
  return {
    port,
    linkedinClientId: env.LINKEDIN_CLIENT_ID,
    linkedinClientSecret: env.LINKEDIN_CLIENT_SECRET,
    linkedinRedirectUri: env.LINKEDIN_REDIRECT_URI ?? `http://127.0.0.1:${port}/auth/linkedin/callback`,
    linkedinApiVersion: env.LINKEDIN_API_VERSION ?? '202501',
    encryptionKeyReference: env.ENCRYPTION_KEY_REFERENCE,
    authSigningSecret: env.AUTH_SIGNING_SECRET,
    workerConcurrency: env.WORKER_CONCURRENCY ? Number(env.WORKER_CONCURRENCY) : 8,
  };
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests = 60,
    private readonly windowMs = 60_000,
  ) {}

  public allow(key: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(nowMs);
    this.hits.set(key, recent);
    return true;
  }
}

export function getHealthStatus(config: BackendEnvConfig): {
  status: 'ok' | 'degraded';
  oauthConfigured: boolean;
  apiVersion: string;
  timestamp: string;
} {
  const oauthConfigured = Boolean(
    config.linkedinClientId &&
      config.linkedinClientSecret &&
      config.linkedinRedirectUri,
  );
  return {
    status: oauthConfigured ? 'ok' : 'degraded',
    oauthConfigured,
    apiVersion: config.linkedinApiVersion,
    timestamp: new Date().toISOString(),
  };
}

interface PendingAuthTx {
  ideRedirect: string;
  ideState: string;
  expiresAt: number;
}

interface CompletedSession {
  token: {
    accessToken: string;
    expiresAt: number;
    scope: string;
    refreshToken?: string;
  };
  identity: {
    sub: string;
    urn: string;
    name: string | null;
    picture?: string | null;
  };
  expiresAt: number;
}

function isValidLoopbackRedirect(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      u.protocol === 'http:' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost') &&
      u.pathname === '/callback'
    );
  } catch {
    return false;
  }
}

async function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage): Promise<T | null> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk));
  }
  if (chunks.length === 0) return {} as T;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
  } catch {
    return null;
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export interface MultiTenantBackendDeps {
  config: BackendEnvConfig;
  fetcher?: typeof fetch;
  store?: SharedStore;
  authService?: AuthService;
  queue?: DistributedJobQueue;
  aiConcurrency?: AIConcurrencyManager;
  mediaStorage?: IsolatedMediaStorage;
  oauthVault?: TenantOAuthVault;
  approvalService?: TenantApprovalService;
  metrics?: MetricsCollector;
  logger?: StructuredLogger;
  rateLimitMax?: number;
}

export interface MultiTenantBackendInstance {
  server: http.Server;
  store: SharedStore;
  authService: AuthService;
  queue: DistributedJobQueue;
  aiConcurrency: AIConcurrencyManager;
  mediaStorage: IsolatedMediaStorage;
  oauthVault: TenantOAuthVault;
  approvalService: TenantApprovalService;
  projectRepo: TenantProjectRepository;
  metrics: MetricsCollector;
  logger: StructuredLogger;
  shutdown: () => Promise<void>;
}

export function createMultiTenantBackendServer(
  deps: MultiTenantBackendDeps,
): MultiTenantBackendInstance {
  const config = deps.config;
  const fetcher = deps.fetcher ?? fetch;
  const store = deps.store ?? new InProcessSharedStore();
  const metrics = deps.metrics ?? new MetricsCollector();
  const logger = deps.logger ?? new StructuredLogger();
  const signingSecret =
    config.authSigningSecret ??
    crypto.createHash('sha256').update(config.encryptionKeyReference ?? 'dev2share-ephemeral-secret').digest('hex');
  const authService = deps.authService ?? new AuthService(signingSecret);
  const rateLimiter = new DistributedRateLimiter(store, deps.rateLimitMax ?? 5000, 60_000);
  const aiConcurrency = deps.aiConcurrency ?? new AIConcurrencyManager(store);
  const mediaStorage = deps.mediaStorage ?? new IsolatedMediaStorage(store, signingSecret);
  const oauthVault =
    deps.oauthVault ?? new TenantOAuthVault(store, config.encryptionKeyReference ?? signingSecret);
  const approvalService = deps.approvalService ?? new TenantApprovalService(store);
  const projectRepo = new TenantProjectRepository(store);
  const queue =
    deps.queue ??
    new DistributedJobQueue(store, metrics, {
      concurrency: config.workerConcurrency ?? 8,
    });

  // Register default multi-tenant job handlers (workers verify ownership via job metadata)
  const registerDefaultHandlers = () => {
    const types: BackgroundJobType[] = [
      'project-analysis',
      'ai-generation',
      'website-screenshot',
      'backend-screenshot',
      'media-processing',
      'linkedin-publishing',
    ];
    for (const jobType of types) {
      queue.registerHandler(jobType, async (job, ctx) => {
        const owned = await projectRepo.getOwned(job.tenantId, job.userId, job.projectId);
        if (!owned) {
          throw new Error('Forbidden: project ownership verification failed in worker.');
        }
        if (await ctx.isCancelled()) return { cancelled: true };
        await ctx.reportProgress(50);

        if (jobType === 'ai-generation' || jobType === 'project-analysis') {
          return aiConcurrency.runWithConcurrency(
            {
              tenantId: job.tenantId,
              userId: job.userId,
              provider: String(job.payloadRef.provider ?? 'gemini'),
              model: String(job.payloadRef.model ?? 'gemini-2.5-flash'),
              isLocalOllama: Boolean(job.payloadRef.isLocalOllama),
            },
            async () => ({
              result: {
                jobType,
                projectId: job.projectId,
                tenantId: job.tenantId,
                userId: job.userId,
                processedAt: new Date().toISOString(),
              },
              promptTokens: 120,
              completionTokens: 80,
            }),
          );
        }

        await ctx.reportProgress(100);
        return {
          jobType,
          projectId: job.projectId,
          tenantId: job.tenantId,
          userId: job.userId,
          processedAt: new Date().toISOString(),
        };
      });
    }
  };
  registerDefaultHandlers();
  queue.start();

  const server = http.createServer(async (req, res) => {
    const reqStartMs = Date.now();
    const finish = (status: number) => {
      metrics.recordApiLatency(Date.now() - reqStartMs);
      if (status >= 500) metrics.httpErrorsTotal += 1;
    };

    const baseUrl = `http://127.0.0.1:${config.port}`;
    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url ?? '/', baseUrl);
    } catch {
      finish(400);
      res.writeHead(400);
      res.end('Invalid URL');
      return;
    }

    let principal: AuthenticatedPrincipal | null = null;
    if (
      reqUrl.pathname.startsWith('/api/') &&
      reqUrl.pathname !== '/api/auth/token' &&
      reqUrl.pathname !== '/api/support/complaint'
    ) {
      principal = authService.authenticateRequest(req);
      if (!principal) {
        finish(401);
        sendJson(res, 401, { error: 'unauthorized', message: 'Valid Bearer token required.' });
        return;
      }
    }

    const rateScope = principal ? `${principal.tenantId}:${principal.userId}` : (req.socket.remoteAddress ?? 'local');
    try {
      const allowed = await rateLimiter.allow(rateScope);
      if (!allowed) {
        finish(429);
        sendJson(res, 429, { error: 'rate_limit_exceeded' });
        return;
      }
    } catch {
      finish(503);
      sendJson(res, 503, { error: 'shared_store_unavailable' });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      finish(200);
      sendJson(res, 200, getHealthStatus(config));
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/readyz') {
      const storeOk = await store.ping().catch(() => false);
      const status = storeOk ? 200 : 503;
      finish(status);
      sendJson(res, status, { ready: storeOk, timestamp: new Date().toISOString() });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/metrics') {
      finish(200);
      sendJson(res, 200, metrics.snapshot());
      return;
    }

    // --- Stateless SharedStore-backed LinkedIn OAuth Endpoints ---
    if (req.method === 'GET' && reqUrl.pathname === '/auth/linkedin/start') {
      if (!config.linkedinClientId || !config.linkedinClientSecret) {
        finish(503);
        sendJson(res, 503, { error: 'LinkedIn OAuth credentials not configured on backend.' });
        return;
      }

      const ideRedirect = reqUrl.searchParams.get('ideRedirect') ?? '';
      const ideState = reqUrl.searchParams.get('ideState') ?? '';
      if (!isValidLoopbackRedirect(ideRedirect) || !ideState) {
        finish(400);
        sendJson(res, 400, { error: 'Invalid ideRedirect or ideState.' });
        return;
      }

      const serverState = crypto.randomBytes(24).toString('base64url');
      await store.set<PendingAuthTx>(
        `oauth:tx:${serverState}`,
        { ideRedirect, ideState, expiresAt: Date.now() + 5 * 60 * 1000 },
        5 * 60 * 1000,
      );

      const authUrl = new URL('https://www.linkedin.com/oauth/v2/authorization');
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('client_id', config.linkedinClientId);
      authUrl.searchParams.set('redirect_uri', config.linkedinRedirectUri);
      authUrl.searchParams.set('state', serverState);
      authUrl.searchParams.set('scope', 'openid profile w_member_social');

      finish(302);
      res.writeHead(302, { Location: authUrl.toString() });
      res.end();
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/auth/linkedin/callback') {
      const serverState = reqUrl.searchParams.get('state') ?? '';
      const tx = await store.get<PendingAuthTx>(`oauth:tx:${serverState}`);
      await store.delete(`oauth:tx:${serverState}`);
      if (!tx || Date.now() > tx.expiresAt) {
        finish(400);
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end('<h2>Invalid or expired LinkedIn OAuth session. You can close this tab.</h2>');
        return;
      }

      const error = reqUrl.searchParams.get('error');
      const code = reqUrl.searchParams.get('code');

      if (error || !code) {
        const back = new URL(tx.ideRedirect);
        back.searchParams.set('error', error ?? 'access_denied');
        back.searchParams.set('state', tx.ideState);
        finish(302);
        res.writeHead(302, { Location: back.toString() });
        res.end();
        return;
      }

      try {
        const tokenBody = new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: config.linkedinRedirectUri,
          client_id: config.linkedinClientId ?? '',
          client_secret: config.linkedinClientSecret ?? '',
        });

        const tokenRes = await fetcher('https://www.linkedin.com/oauth/v2/accessToken', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: tokenBody.toString(),
        });

        if (!tokenRes.ok) {
          const back = new URL(tx.ideRedirect);
          back.searchParams.set('error', `token_exchange_failed_${tokenRes.status}`);
          back.searchParams.set('state', tx.ideState);
          finish(302);
          res.writeHead(302, { Location: back.toString() });
          res.end();
          return;
        }

        const tokenData = (await tokenRes.json()) as {
          access_token?: string;
          expires_in?: number;
          scope?: string;
          refresh_token?: string;
        };

        if (!tokenData.access_token) {
          const back = new URL(tx.ideRedirect);
          back.searchParams.set('error', 'missing_access_token');
          back.searchParams.set('state', tx.ideState);
          finish(302);
          res.writeHead(302, { Location: back.toString() });
          res.end();
          return;
        }

        const userRes = await fetcher('https://api.linkedin.com/v2/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (!userRes.ok) {
          const back = new URL(tx.ideRedirect);
          back.searchParams.set('error', `identity_failed_${userRes.status}`);
          back.searchParams.set('state', tx.ideState);
          finish(302);
          res.writeHead(302, { Location: back.toString() });
          res.end();
          return;
        }

        const profile = (await userRes.json()) as {
          sub?: string;
          name?: string;
          given_name?: string;
          family_name?: string;
          picture?: string;
        };

        if (!profile.sub) {
          const back = new URL(tx.ideRedirect);
          back.searchParams.set('error', 'missing_member_sub');
          back.searchParams.set('state', tx.ideState);
          finish(302);
          res.writeHead(302, { Location: back.toString() });
          res.end();
          return;
        }

        const sessionCode = crypto.randomBytes(24).toString('base64url');
        const resolvedName =
          profile.name?.trim() ||
          [profile.given_name, profile.family_name].filter(Boolean).join(' ').trim() ||
          null;

        await store.set<CompletedSession>(
          `oauth:session:${sessionCode}`,
          {
            token: {
              accessToken: tokenData.access_token,
              expiresAt: Date.now() + (tokenData.expires_in ?? 3600) * 1000,
              scope: tokenData.scope ?? 'openid profile w_member_social',
              refreshToken: tokenData.refresh_token,
            },
            identity: {
              sub: profile.sub,
              urn: profile.sub.startsWith('urn:li:person:') ? profile.sub : `urn:li:person:${profile.sub}`,
              name: resolvedName,
              picture: profile.picture ?? null,
            },
            expiresAt: Date.now() + 60_000,
          },
          60_000,
        );

        const back = new URL(tx.ideRedirect);
        back.searchParams.set('sessionCode', sessionCode);
        back.searchParams.set('state', tx.ideState);
        finish(302);
        res.writeHead(302, { Location: back.toString() });
        res.end();
      } catch {
        const back = new URL(tx.ideRedirect);
        back.searchParams.set('error', 'server_error');
        back.searchParams.set('state', tx.ideState);
        finish(302);
        res.writeHead(302, { Location: back.toString() });
        res.end();
      }
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/auth/linkedin/exchange') {
      const parsed = await readJsonBody<{ sessionCode?: string }>(req);
      if (!parsed) {
        finish(400);
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }
      const sessionCode = parsed.sessionCode ?? '';
      const entry = await store.get<CompletedSession>(`oauth:session:${sessionCode}`);
      await store.delete(`oauth:session:${sessionCode}`);
      if (!entry || Date.now() > entry.expiresAt) {
        finish(400);
        sendJson(res, 400, { error: 'Invalid or expired sessionCode' });
        return;
      }

      finish(200);
      sendJson(res, 200, { token: entry.token, identity: entry.identity });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/support/complaint') {
      const body = await readJsonBody<{
        category?: string;
        subject?: string;
        message?: string;
        userEmail?: string;
        projectName?: string;
        projectType?: string;
        extensionVersion?: string;
        platform?: string;
      }>(req);
      if (!body?.category || !body?.subject || !body?.message) {
        finish(400);
        sendJson(res, 400, { error: 'category, subject, and message are required.' });
        return;
      }

      const complaintId = crypto.randomUUID();
      const supportEmail = process.env.SUPPORT_EMAIL_TO ?? 'likitha.arjava@gmail.com';
      const record = {
        complaintId,
        category: body.category.slice(0, 80),
        subject: body.subject.slice(0, 200),
        message: body.message.slice(0, 4000),
        userEmail: body.userEmail?.slice(0, 160),
        projectName: body.projectName?.slice(0, 120),
        projectType: body.projectType?.slice(0, 60),
        extensionVersion: body.extensionVersion?.slice(0, 40),
        platform: body.platform?.slice(0, 40),
        createdAt: new Date().toISOString(),
      };
      await store.set(`support:complaint:${complaintId}`, record, 30 * 24 * 60 * 60 * 1000);

      let emailSent = false;
      const resendKey = process.env.RESEND_API_KEY?.trim();
      const webhookUrl = process.env.SUPPORT_WEBHOOK_URL?.trim();
      if (resendKey) {
        try {
          const emailRes = await fetcher('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resendKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: process.env.SUPPORT_EMAIL_FROM ?? 'Dev2Share Support <onboarding@resend.dev>',
              to: [supportEmail],
              reply_to: record.userEmail,
              subject: `[Dev2Share ${record.category}] ${record.subject}`,
              text: [
                `Complaint ID: ${complaintId}`,
                `Category: ${record.category}`,
                `From: ${record.userEmail ?? 'Anonymous'}`,
                `Project: ${record.projectName ?? 'N/A'} (${record.projectType ?? 'N/A'})`,
                `Environment: Dev2Share ${record.extensionVersion ?? ''} on ${record.platform ?? ''}`,
                '',
                record.message,
              ].join('\n'),
            }),
          });
          emailSent = emailRes.ok;
        } catch {
          emailSent = false;
        }
      } else if (webhookUrl) {
        try {
          const hookRes = await fetcher(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: supportEmail, ...record }),
          });
          emailSent = hookRes.ok;
        } catch {
          emailSent = false;
        }
      }

      logger.log({
        level: 'info',
        event: 'support_complaint_received',
        detail: { complaintId, category: record.category, emailSent },
      });
      finish(201);
      sendJson(res, 201, { ok: true, complaintId, emailSent, supportEmail });
      return;
    }

    // --- Multi-Tenant Authenticated API Routes ---
    if (req.method === 'POST' && reqUrl.pathname === '/api/auth/token') {
      const body = await readJsonBody<{ userId?: string; tenantId?: string; email?: string }>(req);
      if (!body?.userId || !body?.tenantId) {
        finish(400);
        sendJson(res, 400, { error: 'userId and tenantId are required.' });
        return;
      }
      const token = authService.issueToken({
        userId: body.userId,
        tenantId: body.tenantId,
        email: body.email,
      });
      finish(200);
      sendJson(res, 200, { token });
      return;
    }

    if (principal && req.method === 'POST' && reqUrl.pathname === '/api/projects') {
      const body = await readJsonBody<{ projectId?: string; name?: string; projectType?: string }>(req);
      if (!body?.name) {
        finish(400);
        sendJson(res, 400, { error: 'Project name is required.' });
        return;
      }
      const project = await projectRepo.save({
        projectId: body.projectId ?? crypto.randomUUID(),
        tenantId: principal.tenantId,
        userId: principal.userId,
        name: body.name,
        projectType: body.projectType ?? 'nodejs',
        createdAt: new Date().toISOString(),
      });
      finish(201);
      sendJson(res, 201, { project });
      return;
    }

    if (principal && req.method === 'GET' && reqUrl.pathname === '/api/projects') {
      const projects = await projectRepo.listOwned(principal.tenantId, principal.userId);
      finish(200);
      sendJson(res, 200, { projects });
      return;
    }

    if (principal && req.method === 'POST' && reqUrl.pathname === '/api/jobs') {
      const body = await readJsonBody<{
        projectId?: string;
        jobType?: BackgroundJobType;
        idempotencyKey?: string;
        payloadRef?: Record<string, unknown>;
      }>(req);
      if (!body?.projectId || !body?.jobType) {
        finish(400);
        sendJson(res, 400, { error: 'projectId and jobType are required.' });
        return;
      }
      const owned = await projectRepo.getOwned(principal.tenantId, principal.userId, body.projectId);
      if (!owned) {
        finish(403);
        sendJson(res, 403, { error: 'forbidden', message: 'Project does not belong to authenticated user/tenant.' });
        return;
      }
      const job = await queue.enqueue({
        userId: principal.userId,
        tenantId: principal.tenantId,
        projectId: body.projectId,
        jobType: body.jobType,
        idempotencyKey: body.idempotencyKey,
        payloadRef: body.payloadRef,
      });
      logger.log({
        level: 'info',
        event: 'job_enqueued',
        tenantId: principal.tenantId,
        userId: principal.userId,
        jobId: job.jobId,
      });
      finish(202);
      sendJson(res, 202, { job });
      return;
    }

    if (principal && req.method === 'GET' && reqUrl.pathname.startsWith('/api/jobs/')) {
      const jobId = reqUrl.pathname.slice('/api/jobs/'.length);
      const job = await queue.getOwnedJob(principal.tenantId, principal.userId, jobId);
      if (!job) {
        finish(404);
        sendJson(res, 404, { error: 'not_found', message: 'Job not found for authenticated user.' });
        return;
      }
      finish(200);
      sendJson(res, 200, { job });
      return;
    }

    if (
      principal &&
      req.method === 'POST' &&
      reqUrl.pathname.startsWith('/api/jobs/') &&
      reqUrl.pathname.endsWith('/cancel')
    ) {
      const jobId = reqUrl.pathname.slice('/api/jobs/'.length, -'/cancel'.length);
      const job = await queue.cancelOwnedJob(principal.tenantId, principal.userId, jobId);
      if (!job) {
        finish(404);
        sendJson(res, 404, { error: 'not_found' });
        return;
      }
      finish(200);
      sendJson(res, 200, { job });
      return;
    }

    if (principal && req.method === 'POST' && reqUrl.pathname === '/api/oauth/linkedin/store') {
      const body = await readJsonBody<{
        memberUrn?: string;
        memberName?: string | null;
        accessToken?: string;
        scope?: string;
        expiresInSec?: number;
      }>(req);
      if (!body?.memberUrn || !body?.accessToken) {
        finish(400);
        sendJson(res, 400, { error: 'memberUrn and accessToken are required.' });
        return;
      }
      const saved = await oauthVault.saveAccount({
        tenantId: principal.tenantId,
        userId: principal.userId,
        memberUrn: body.memberUrn,
        memberName: body.memberName ?? null,
        accessToken: body.accessToken,
        scope: body.scope ?? 'openid profile w_member_social',
        expiresAt: Date.now() + (body.expiresInSec ?? 3600) * 1000,
      });
      finish(200);
      sendJson(res, 200, { account: saved });
      return;
    }

    if (principal && req.method === 'POST' && reqUrl.pathname === '/api/approvals') {
      const body = await readJsonBody<{
        projectId?: string;
        jobId?: string;
        actionType?: string;
        destination?: string;
        payload?: unknown;
      }>(req);
      if (!body?.projectId || !body?.actionType || !body?.destination) {
        finish(400);
        sendJson(res, 400, { error: 'projectId, actionType, and destination are required.' });
        return;
      }
      const owned = await projectRepo.getOwned(principal.tenantId, principal.userId, body.projectId);
      if (!owned) {
        finish(403);
        sendJson(res, 403, { error: 'forbidden' });
        return;
      }
      const approval = await approvalService.createApproval({
        tenantId: principal.tenantId,
        userId: principal.userId,
        projectId: body.projectId,
        jobId: body.jobId,
        actionType: body.actionType,
        destination: body.destination,
        payload: body.payload ?? {},
      });
      finish(201);
      sendJson(res, 201, { approval });
      return;
    }

    if (
      principal &&
      req.method === 'POST' &&
      reqUrl.pathname.startsWith('/api/approvals/') &&
      reqUrl.pathname.endsWith('/approve')
    ) {
      const approvalId = reqUrl.pathname.slice('/api/approvals/'.length, -'/approve'.length);
      try {
        const approval = await approvalService.approve(principal.tenantId, principal.userId, approvalId);
        finish(200);
        sendJson(res, 200, { approval });
      } catch (err) {
        finish(403);
        sendJson(res, 403, { error: err instanceof Error ? err.message : 'Forbidden' });
      }
      return;
    }

    if (principal && req.method === 'POST' && reqUrl.pathname === '/api/publish') {
      const body = await readJsonBody<{
        projectId?: string;
        approvalId?: string;
        idempotencyKey?: string;
        caption?: string;
        mediaHashes?: string[];
      }>(req);
      if (!body?.projectId || !body?.approvalId || !body?.idempotencyKey || !body?.caption) {
        finish(400);
        sendJson(res, 400, { error: 'projectId, approvalId, idempotencyKey, and caption are required.' });
        return;
      }

      const existing = await approvalService.getExistingPublish(
        principal.tenantId,
        principal.userId,
        body.idempotencyKey,
      );
      if (existing) {
        finish(200);
        sendJson(res, 200, { publicationId: existing.publicationId, deduplicated: true });
        return;
      }

      const oauth = await oauthVault.resolveAccessToken(principal.tenantId, principal.userId);
      if (!oauth) {
        finish(401);
        sendJson(res, 401, { error: 'linkedin_not_connected' });
        return;
      }

      try {
        await approvalService.authorizeAndConsume({
          tenantId: principal.tenantId,
          userId: principal.userId,
          approvalId: body.approvalId,
          actionType: 'linkedin-text-publish',
          destination: 'linkedin:main-feed',
          payload: { caption: body.caption, mediaHashes: body.mediaHashes ?? [] },
        });
      } catch (err) {
        finish(403);
        sendJson(res, 403, { error: err instanceof Error ? err.message : 'Approval rejected' });
        return;
      }

      const postRes = await fetcher('https://api.linkedin.com/rest/posts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${oauth.accessToken}`,
          'Content-Type': 'application/json',
          'LinkedIn-Version': config.linkedinApiVersion,
          'X-Restli-Protocol-Version': '2.0.0',
        },
        body: JSON.stringify({
          author: oauth.memberUrn,
          commentary: body.caption,
          visibility: 'PUBLIC',
          distribution: { feedDistribution: 'MAIN_FEED' },
          lifecycleState: 'PUBLISHED',
        }),
      });
      if (!postRes.ok) {
        finish(502);
        sendJson(res, 502, { error: `LinkedIn API error HTTP ${postRes.status}` });
        return;
      }

      const publicationId =
        postRes.headers.get('x-restli-id') ?? `urn:li:share:${crypto.randomUUID().slice(0, 8)}`;
      await approvalService.recordPublishIdempotency(
        principal.tenantId,
        principal.userId,
        body.idempotencyKey,
        publicationId,
      );
      await approvalService.appendHistory({
        id: crypto.randomUUID(),
        tenantId: principal.tenantId,
        userId: principal.userId,
        projectId: body.projectId,
        publicationId,
        destination: 'linkedin',
        status: 'success',
        captionPreview: body.caption.slice(0, 120),
        timestamp: new Date().toISOString(),
      });
      finish(201);
      sendJson(res, 201, { publicationId, memberUrn: oauth.memberUrn });
      return;
    }

    if (principal && req.method === 'GET' && reqUrl.pathname === '/api/history') {
      const history = await approvalService.listHistory(principal.tenantId, principal.userId);
      finish(200);
      sendJson(res, 200, { history });
      return;
    }

    if (principal && req.method === 'GET' && reqUrl.pathname === '/api/usage') {
      const usage = await aiConcurrency.getUserDailyUsage(principal.tenantId, principal.userId);
      finish(200);
      sendJson(res, 200, usage);
      return;
    }

    finish(404);
    sendJson(res, 404, { error: 'Not found' });
  });

  const shutdown = async () => {
    await queue.drain(5000);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  };

  return {
    server,
    store,
    authService,
    queue,
    aiConcurrency,
    mediaStorage,
    oauthVault,
    approvalService,
    projectRepo,
    metrics,
    logger,
    shutdown,
  };
}

/**
 * Backward-compatible factory preserving the exact signature used by existing tests and startup.
 */
export function createOAuthBackendServer(
  config: BackendEnvConfig,
  fetcher: typeof fetch = fetch,
): http.Server {
  return createMultiTenantBackendServer({ config, fetcher }).server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadDotEnvIfPresent();
  const cfg = loadBackendConfig();
  const instance = createMultiTenantBackendServer({ config: cfg });
  const host = process.env.HOST ?? '0.0.0.0';
  instance.server.listen(cfg.port, host, () => {
    console.log(`Dev2Share multi-tenant backend listening on http://${host}:${cfg.port}`);
  });
  const handleSignal = () => {
    void instance.shutdown().finally(() => process.exit(0));
  };
  process.on('SIGTERM', handleSignal);
  process.on('SIGINT', handleSignal);
}
