import * as crypto from 'node:crypto';
import type * as http from 'node:http';
import type { SharedStore } from './storage.js';

export interface AuthenticatedPrincipal {
  userId: string;
  tenantId: string;
  role: 'member' | 'admin';
  email?: string;
  exp: number;
}

export interface AuthTokenClaims {
  sub: string;
  tid: string;
  role: 'member' | 'admin';
  email?: string;
  iat: number;
  exp: number;
}

/**
 * Stateless HMAC-SHA256 JWT-compatible token issuer and verifier.
 * Identity (userId, tenantId) is derived strictly from the signed token,
 * never from client-supplied headers or body parameters.
 */
export class AuthService {
  constructor(private readonly signingSecret: string) {
    if (!signingSecret || signingSecret.length < 16) {
      throw new Error('AUTH_SIGNING_SECRET must be at least 16 characters.');
    }
  }

  public issueToken(
    params: {
      userId: string;
      tenantId: string;
      role?: 'member' | 'admin';
      email?: string;
      ttlSeconds?: number;
    },
    nowSec = Math.floor(Date.now() / 1000),
  ): string {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const claims: AuthTokenClaims = {
      sub: params.userId,
      tid: params.tenantId,
      role: params.role ?? 'member',
      email: params.email,
      iat: nowSec,
      exp: nowSec + (params.ttlSeconds ?? 3600),
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    return `${header}.${payload}.${sig}`;
  }

  public verifyToken(token: string, nowSec = Math.floor(Date.now() / 1000)): AuthenticatedPrincipal | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${header}.${payload}`)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    try {
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<AuthTokenClaims>;
      if (!claims.sub || !claims.tid || typeof claims.exp !== 'number') {
        return null;
      }
      if (nowSec >= claims.exp) {
        return null;
      }
      return {
        userId: claims.sub,
        tenantId: claims.tid,
        role: claims.role === 'admin' ? 'admin' : 'member',
        email: claims.email,
        exp: claims.exp,
      };
    } catch {
      return null;
    }
  }

  public authenticateRequest(req: http.IncomingMessage): AuthenticatedPrincipal | null {
    const rawHeader = req.headers.authorization;
    if (!rawHeader || !rawHeader.startsWith('Bearer ')) return null;
    const token = rawHeader.slice('Bearer '.length).trim();
    if (!token) return null;
    return this.verifyToken(token);
  }
}

/**
 * Distributed sliding-window rate limiter backed by SharedStore so limits
 * apply consistently across horizontally scaled API instances.
 */
export class DistributedRateLimiter {
  constructor(
    private readonly store: SharedStore,
    private readonly maxRequests = 120,
    private readonly windowMs = 60_000,
  ) {}

  public async allow(scopeKey: string, nowMs = Date.now()): Promise<boolean> {
    const storageKey = `ratelimit:${scopeKey}`;
    const cutoff = nowMs - this.windowMs;
    const existing = (await this.store.get<number[]>(storageKey)) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      await this.store.set(storageKey, recent, this.windowMs);
      return false;
    }
    recent.push(nowMs);
    await this.store.set(storageKey, recent, this.windowMs);
    return true;
  }
}
