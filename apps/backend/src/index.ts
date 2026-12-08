export interface BackendEnvConfig {
  port: number;
  linkedinClientId?: string;
  linkedinClientSecret?: string;
  linkedinRedirectUri?: string;
  linkedinApiVersion: string;
  encryptionKeyReference?: string;
}

export function loadBackendConfig(env: NodeJS.ProcessEnv = process.env): BackendEnvConfig {
  return {
    port: Number(env.PORT ?? 4100),
    linkedinClientId: env.LINKEDIN_CLIENT_ID,
    linkedinClientSecret: env.LINKEDIN_CLIENT_SECRET,
    linkedinRedirectUri: env.LINKEDIN_REDIRECT_URI,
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
      config.linkedinRedirectUri &&
      config.encryptionKeyReference,
  );
  return {
    status: oauthConfigured ? 'ok' : 'degraded',
    oauthConfigured,
    apiVersion: config.linkedinApiVersion,
    timestamp: new Date().toISOString(),
  };
}
