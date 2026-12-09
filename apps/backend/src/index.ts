import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface BackendEnvConfig {
  port: number;
  linkedinClientId?: string;
  linkedinClientSecret?: string;
  linkedinRedirectUri: string;
  linkedinApiVersion: string;
  encryptionKeyReference?: string;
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

export function createOAuthBackendServer(
  config: BackendEnvConfig,
  fetcher: typeof fetch = fetch,
): http.Server {
  const rateLimiter = new SlidingWindowRateLimiter(120, 60_000);
  const pendingTx = new Map<string, PendingAuthTx>();
  const completedSessions = new Map<string, CompletedSession>();

  return http.createServer(async (req, res) => {
    const remoteKey = req.socket.remoteAddress ?? 'local';
    if (!rateLimiter.allow(remoteKey)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'rate_limit_exceeded' }));
      return;
    }

    const baseUrl = `http://127.0.0.1:${config.port}`;
    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url ?? '/', baseUrl);
    } catch {
      res.writeHead(400);
      res.end('Invalid URL');
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(getHealthStatus(config)));
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/auth/linkedin/start') {
      if (!config.linkedinClientId || !config.linkedinClientSecret) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'LinkedIn OAuth credentials not configured on backend.' }));
        return;
      }

      const ideRedirect = reqUrl.searchParams.get('ideRedirect') ?? '';
      const ideState = reqUrl.searchParams.get('ideState') ?? '';
      if (!isValidLoopbackRedirect(ideRedirect) || !ideState) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid ideRedirect or ideState.' }));
        return;
      }

      const serverState = crypto.randomBytes(24).toString('base64url');
      pendingTx.set(serverState, {
        ideRedirect,
        ideState,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });

      const authUrl = new URL('https://www.linkedin.com/oauth/v2/authorization');
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('client_id', config.linkedinClientId);
      authUrl.searchParams.set('redirect_uri', config.linkedinRedirectUri);
      authUrl.searchParams.set('state', serverState);
      authUrl.searchParams.set('scope', 'openid profile w_member_social');

      res.writeHead(302, { Location: authUrl.toString() });
      res.end();
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/auth/linkedin/callback') {
      const serverState = reqUrl.searchParams.get('state') ?? '';
      const tx = pendingTx.get(serverState);
      if (!tx || Date.now() > tx.expiresAt) {
        pendingTx.delete(serverState);
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end('<h2>Invalid or expired LinkedIn OAuth session. You can close this tab.</h2>');
        return;
      }
      pendingTx.delete(serverState);

      const error = reqUrl.searchParams.get('error');
      const code = reqUrl.searchParams.get('code');

      if (error || !code) {
        const back = new URL(tx.ideRedirect);
        back.searchParams.set('error', error ?? 'access_denied');
        back.searchParams.set('state', tx.ideState);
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
          res.writeHead(302, { Location: back.toString() });
          res.end();
          return;
        }

        const sessionCode = crypto.randomBytes(24).toString('base64url');
        const resolvedName =
          profile.name?.trim() ||
          [profile.given_name, profile.family_name].filter(Boolean).join(' ').trim() ||
          null;

        completedSessions.set(sessionCode, {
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
        });

        const back = new URL(tx.ideRedirect);
        back.searchParams.set('sessionCode', sessionCode);
        back.searchParams.set('state', tx.ideState);
        res.writeHead(302, { Location: back.toString() });
        res.end();
      } catch {
        const back = new URL(tx.ideRedirect);
        back.searchParams.set('error', 'server_error');
        back.searchParams.set('state', tx.ideState);
        res.writeHead(302, { Location: back.toString() });
        res.end();
      }
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/auth/linkedin/exchange') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk));
      }
      let sessionCode = '';
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { sessionCode?: string };
        sessionCode = parsed.sessionCode ?? '';
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON body' }));
        return;
      }

      const entry = completedSessions.get(sessionCode);
      completedSessions.delete(sessionCode);
      if (!entry || Date.now() > entry.expiresAt) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid or expired sessionCode' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: entry.token, identity: entry.identity }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadDotEnvIfPresent();
  const cfg = loadBackendConfig();
  const server = createOAuthBackendServer(cfg);
  const host = process.env.HOST ?? '0.0.0.0';
  server.listen(cfg.port, host, () => {
    console.log(`Dev2Share OAuth backend listening on http://${host}:${cfg.port}`);
  });
}
