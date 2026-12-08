import * as crypto from 'node:crypto';
import type { IntegrationStatus } from '@dev2linkedin/shared-types';

export interface LinkedInOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  apiVersion: string;
  encryptionKey: string;
}

export class LinkedInAuthError extends Error {
  constructor(
    public readonly code:
      | 'invalid_state'
      | 'invalid_redirect'
      | 'access_denied'
      | 'exchange_failed'
      | 'token_expired'
      | 'missing_permission'
      | 'identity_unavailable',
    message: string,
  ) {
    super(message);
    this.name = 'LinkedInAuthError';
  }
}

export class RedirectURIValidator {
  public validateExact(expected: string, actual: string): void {
    let parsed: URL;
    try {
      parsed = new URL(actual);
    } catch {
      throw new LinkedInAuthError('invalid_redirect', 'Redirect URI is not a valid URL.');
    }
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
      throw new LinkedInAuthError('invalid_redirect', 'Redirect URI must use HTTPS.');
    }
    if (expected !== actual) {
      throw new LinkedInAuthError('invalid_redirect', 'Redirect URI does not match configured callback.');
    }
  }
}

interface OAuthStateEntry {
  userId: string;
  expiresAt: number;
  used: boolean;
}

export class OAuthStateManager {
  private readonly states = new Map<string, OAuthStateEntry>();

  public create(userId: string, ttlMs = 5 * 60 * 1000, nowMs = Date.now()): string {
    const state = crypto.randomBytes(24).toString('base64url');
    this.states.set(state, { userId, expiresAt: nowMs + ttlMs, used: false });
    return state;
  }

  public consume(state: string, expectedUserId: string, nowMs = Date.now()): void {
    const entry = this.states.get(state);
    if (!entry) {
      throw new LinkedInAuthError('invalid_state', 'Unknown OAuth state parameter.');
    }
    if (entry.used) {
      throw new LinkedInAuthError('invalid_state', 'OAuth state has already been used (replay rejected).');
    }
    if (nowMs > entry.expiresAt) {
      this.states.delete(state);
      throw new LinkedInAuthError('invalid_state', 'OAuth state has expired.');
    }
    if (entry.userId !== expectedUserId) {
      throw new LinkedInAuthError('invalid_state', 'OAuth state does not belong to the active user.');
    }
    entry.used = true;
  }
}

export interface StoredTokenPayload {
  accessToken: string;
  expiresAt: number;
  scope: string;
  refreshToken?: string;
}

export class TokenVault {
  private readonly store = new Map<string, string>();
  private readonly key: Buffer;

  constructor(encryptionKey: string) {
    this.key = crypto.createHash('sha256').update(encryptionKey).digest();
  }

  public save(userId: string, payload: StoredTokenPayload): void {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const plaintext = JSON.stringify(payload);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    this.store.set(userId, Buffer.concat([iv, tag, encrypted]).toString('base64'));
  }

  public get(userId: string): StoredTokenPayload | null {
    const raw = this.store.get(userId);
    if (!raw) return null;
    const buf = Buffer.from(raw, 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ciphertext = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted) as StoredTokenPayload;
  }

  public getRawCiphertext(userId: string): string | undefined {
    return this.store.get(userId);
  }

  public delete(userId: string): void {
    this.store.delete(userId);
  }
}

export class TokenExpiryManager {
  public isExpired(payload: StoredTokenPayload, nowMs = Date.now()): boolean {
    return nowMs >= payload.expiresAt;
  }
}

export class AuthorizationCodeExchange {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  public async exchange(
    config: LinkedInOAuthConfig,
    code: string,
    redirectUri: string,
  ): Promise<StoredTokenPayload> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    });

    const res = await this.fetcher('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!res.ok) {
      throw new LinkedInAuthError('exchange_failed', `Token exchange failed with HTTP ${res.status}.`);
    }

    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      scope?: string;
      refresh_token?: string;
    };

    if (!data.access_token) {
      throw new LinkedInAuthError('exchange_failed', 'LinkedIn response did not include an access_token.');
    }

    return {
      accessToken: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      scope: data.scope ?? 'w_member_social',
      refreshToken: data.refresh_token,
    };
  }
}

export interface LinkedInMemberIdentity {
  sub: string;
  urn: string;
  name: string | null;
}

export class MemberIdentityService {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  public async fetchIdentity(accessToken: string): Promise<LinkedInMemberIdentity> {
    const res = await this.fetcher('https://api.linkedin.com/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 401 || res.status === 403) {
      throw new LinkedInAuthError('missing_permission', 'Member identity permission not granted.');
    }
    if (!res.ok) {
      throw new LinkedInAuthError('identity_unavailable', `Identity lookup failed (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as { sub?: string; name?: string };
    if (!data.sub) {
      throw new LinkedInAuthError('identity_unavailable', 'LinkedIn identity response missing member sub.');
    }
    return {
      sub: data.sub,
      urn: `urn:li:person:${data.sub}`,
      name: data.name ?? null,
    };
  }
}

export class IntegrationStatusService {
  constructor(
    private readonly vault: TokenVault,
    private readonly expiry = new TokenExpiryManager(),
  ) {}

  public getStatus(userId: string): IntegrationStatus {
    const token = this.vault.get(userId);
    if (!token) return 'disconnected';
    if (this.expiry.isExpired(token)) return 'error';
    return 'connected';
  }
}

export class DisconnectService {
  constructor(private readonly vault: TokenVault) {}

  public disconnect(userId: string): void {
    this.vault.delete(userId);
  }
}

export class LinkedInOAuthService {
  private readonly redirectValidator = new RedirectURIValidator();
  private readonly stateManager = new OAuthStateManager();
  private readonly exchangeService: AuthorizationCodeExchange;
  private readonly identityService: MemberIdentityService;

  constructor(
    private readonly config: LinkedInOAuthConfig,
    private readonly vault: TokenVault,
    fetcher: typeof fetch = fetch,
  ) {
    this.exchangeService = new AuthorizationCodeExchange(fetcher);
    this.identityService = new MemberIdentityService(fetcher);
  }

  public createAuthorizationUrl(userId: string, scope = 'w_member_social'): { url: string; state: string } {
    this.redirectValidator.validateExact(this.config.redirectUri, this.config.redirectUri);
    const state = this.stateManager.create(userId);
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      state,
      scope,
    });
    return {
      url: `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`,
      state,
    };
  }

  public async handleCallback(params: {
    userId: string;
    state: string;
    redirectUri: string;
    code?: string;
    error?: string;
  }): Promise<{ connected: boolean; identity: LinkedInMemberIdentity | null }> {
    if (params.error === 'access_denied') {
      throw new LinkedInAuthError('access_denied', 'User denied LinkedIn authorization.');
    }
    this.redirectValidator.validateExact(this.config.redirectUri, params.redirectUri);
    this.stateManager.consume(params.state, params.userId);

    if (!params.code) {
      throw new LinkedInAuthError('exchange_failed', 'Authorization code is missing.');
    }

    const token = await this.exchangeService.exchange(this.config, params.code, params.redirectUri);
    if (!token.scope.includes('w_member_social')) {
      throw new LinkedInAuthError('missing_permission', 'Required scope w_member_social was not granted.');
    }

    this.vault.save(params.userId, token);

    let identity: LinkedInMemberIdentity | null = null;
    try {
      identity = await this.identityService.fetchIdentity(token.accessToken);
    } catch {
      identity = null;
    }

    return { connected: true, identity };
  }
}
