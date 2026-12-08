import * as crypto from 'node:crypto';
import * as http from 'node:http';
import type { IntegrationStatus } from '@dev2linkedin/shared-types';

export interface LinkedInOAuthConfig {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  apiVersion: string;
  encryptionKey: string;
}

export interface LinkedInPkceConfig {
  clientId: string;
  apiVersion: string;
}

export class LinkedInAuthError extends Error {
  constructor(
    public readonly code:
      | 'invalid_state'
      | 'invalid_redirect'
      | 'invalid_pkce'
      | 'access_denied'
      | 'exchange_failed'
      | 'token_expired'
      | 'missing_permission'
      | 'identity_unavailable'
      | 'oauth_not_configured'
      | 'timeout',
    message: string,
  ) {
    super(message);
    this.name = 'LinkedInAuthError';
  }
}

export class PkceGenerator {
  public generateCodeVerifier(byteLength = 48): string {
    return crypto.randomBytes(byteLength).toString('base64url');
  }

  public generateCodeChallenge(verifier: string): string {
    if (!verifier || verifier.length < 43) {
      throw new LinkedInAuthError('invalid_pkce', 'PKCE code verifier is missing or too short.');
    }
    return crypto.createHash('sha256').update(verifier).digest('base64url');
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
    const isLoopbackHttp =
      parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
    if (parsed.protocol !== 'https:' && !isLoopbackHttp) {
      throw new LinkedInAuthError('invalid_redirect', 'Redirect URI must use HTTPS or loopback HTTP.');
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
  codeVerifier?: string;
  redirectUri?: string;
}

export class OAuthStateManager {
  private readonly states = new Map<string, OAuthStateEntry>();

  public create(
    userId: string,
    ttlMs = 5 * 60 * 1000,
    nowMs = Date.now(),
    pkce?: { codeVerifier: string; redirectUri: string },
  ): string {
    const state = crypto.randomBytes(24).toString('base64url');
    this.states.set(state, {
      userId,
      expiresAt: nowMs + ttlMs,
      used: false,
      codeVerifier: pkce?.codeVerifier,
      redirectUri: pkce?.redirectUri,
    });
    return state;
  }

  public consume(state: string, expectedUserId: string, nowMs = Date.now()): OAuthStateEntry {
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
    return entry;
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
    config: Pick<LinkedInOAuthConfig, 'clientId' | 'clientSecret'>,
    code: string,
    redirectUri: string,
    codeVerifier?: string,
  ): Promise<StoredTokenPayload> {
    const params: Record<string, string> = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: config.clientId,
    };

    if (codeVerifier) {
      params.code_verifier = codeVerifier;
    } else if (config.clientSecret) {
      params.client_secret = config.clientSecret;
    }

    const body = new URLSearchParams(params);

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
      scope: data.scope ?? '',
      refreshToken: data.refresh_token,
    };
  }
}

export interface LinkedInMemberIdentity {
  sub: string;
  urn: string;
  name: string | null;
  picture?: string | null;
}

export class MemberIdentityService {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  public async fetchIdentity(accessToken: string): Promise<LinkedInMemberIdentity> {
    const res = await this.fetcher('https://api.linkedin.com/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 401 || res.status === 403) {
      throw new LinkedInAuthError('missing_permission', 'LinkedIn access token is invalid, expired, or lacks OpenID identity permission.');
    }
    if (!res.ok) {
      throw new LinkedInAuthError('identity_unavailable', `Identity lookup failed (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as {
      sub?: string;
      name?: string;
      given_name?: string;
      family_name?: string;
      picture?: string;
    };
    if (!data.sub || data.sub.trim().length === 0) {
      throw new LinkedInAuthError('identity_unavailable', 'LinkedIn identity response missing member sub.');
    }
    const resolvedName =
      data.name?.trim() ||
      [data.given_name, data.family_name].filter(Boolean).join(' ').trim() ||
      null;
    return {
      sub: data.sub,
      urn: data.sub.startsWith('urn:li:person:') ? data.sub : `urn:li:person:${data.sub}`,
      name: resolvedName,
      picture: data.picture ?? null,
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
  private readonly pkce = new PkceGenerator();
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

  public createAuthorizationUrl(
    userId: string,
    scope = 'openid profile w_member_social',
    redirectUriOverride?: string,
  ): { url: string; state: string; codeVerifier: string } {
    const targetRedirect = redirectUriOverride ?? this.config.redirectUri;
    this.redirectValidator.validateExact(targetRedirect, targetRedirect);
    const codeVerifier = this.pkce.generateCodeVerifier();
    const codeChallenge = this.pkce.generateCodeChallenge(codeVerifier);
    const state = this.stateManager.create(userId, 5 * 60 * 1000, Date.now(), {
      codeVerifier,
      redirectUri: targetRedirect,
    });
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: targetRedirect,
      state,
      scope,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    return {
      url: `https://www.linkedin.com/oauth/native-pkce/authorization?${params.toString()}`,
      state,
      codeVerifier,
    };
  }

  public async handleCallback(params: {
    userId: string;
    state: string;
    redirectUri: string;
    code?: string;
    error?: string;
    codeVerifier?: string;
  }): Promise<{ connected: boolean; token: StoredTokenPayload; identity: LinkedInMemberIdentity }> {
    if (params.error) {
      if (params.error === 'access_denied' || params.error === 'user_cancelled_login' || params.error === 'user_cancelled_authorize') {
        throw new LinkedInAuthError('access_denied', 'User cancelled or denied LinkedIn authorization.');
      }
      throw new LinkedInAuthError('exchange_failed', `LinkedIn authorization error: ${params.error}`);
    }

    const entry = this.stateManager.consume(params.state, params.userId);
    const expectedRedirect = entry.redirectUri ?? this.config.redirectUri;
    this.redirectValidator.validateExact(expectedRedirect, params.redirectUri);

    if (!params.code) {
      throw new LinkedInAuthError('exchange_failed', 'Authorization code is missing.');
    }

    const verifier = params.codeVerifier ?? entry.codeVerifier;
    if (!verifier) {
      throw new LinkedInAuthError('invalid_pkce', 'PKCE code verifier is missing for this authorization transaction.');
    }

    const token = await this.exchangeService.exchange(this.config, params.code, params.redirectUri, verifier);
    if (!token.scope.includes('w_member_social')) {
      throw new LinkedInAuthError('missing_permission', 'Required publishing permission (w_member_social) was not granted.');
    }

    const identity = await this.identityService.fetchIdentity(token.accessToken);
    this.vault.save(params.userId, token);

    return { connected: true, token, identity };
  }
}

export interface LoopbackCallbackResult {
  code: string;
  sessionCode?: string;
  state: string;
  redirectUri: string;
}

/**
 * Ephemeral HTTP callback server bound exclusively to 127.0.0.1 for native OAuth 2.0 PKCE.
 */
export class LoopbackOAuthServer {
  private server: http.Server | null = null;
  private settled = false;
  private timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  public port = 0;
  public redirectUri = '';

  public async start(): Promise<{ port: number; redirectUri: string }> {
    if (this.server) {
      throw new LinkedInAuthError('invalid_redirect', 'Loopback OAuth server is already running.');
    }

    const server = http.createServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new LinkedInAuthError('invalid_redirect', 'Failed to allocate loopback port.');
    }

    this.server = server;
    this.port = address.port;
    this.redirectUri = `http://127.0.0.1:${address.port}/callback`;
    return { port: this.port, redirectUri: this.redirectUri };
  }

  public waitForCallback(expectedState: string, timeoutMs = 120_000): Promise<LoopbackCallbackResult> {
    if (!this.server) {
      return Promise.reject(new LinkedInAuthError('invalid_redirect', 'Loopback OAuth server has not been started.'));
    }

    const server = this.server;
    const redirectUri = this.redirectUri;

    return new Promise<LoopbackCallbackResult>((resolve, reject) => {
      const finish = (err?: LinkedInAuthError, result?: LoopbackCallbackResult) => {
        if (this.settled) return;
        this.settled = true;
        if (this.timeoutHandle) {
          clearTimeout(this.timeoutHandle);
          this.timeoutHandle = null;
        }
        this.close();
        if (err) {
          reject(err);
        } else if (result) {
          resolve(result);
        }
      };

      this.timeoutHandle = setTimeout(() => {
        finish(new LinkedInAuthError('timeout', 'LinkedIn authorization timed out. Please try again.'));
      }, timeoutMs);

      server.on('request', (req, res) => {
        if (this.settled) {
          res.writeHead(409, { 'Content-Type': 'text/html' });
          res.end('<h2>Authorization transaction already completed. You can close this tab.</h2>');
          return;
        }

        let reqUrl: URL;
        try {
          reqUrl = new URL(req.url ?? '/', redirectUri);
        } catch {
          res.writeHead(400);
          res.end('Invalid request');
          return;
        }

        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404);
          res.end('Not found');
          return;
        }

        const error = reqUrl.searchParams.get('error');
        const returnedState = reqUrl.searchParams.get('state') ?? '';
        const code = reqUrl.searchParams.get('code') ?? '';
        const sessionCode = reqUrl.searchParams.get('sessionCode') ?? '';

        if (error) {
          const isCancelled =
            error === 'access_denied' || error === 'user_cancelled_login' || error === 'user_cancelled_authorize';
          res.writeHead(400, { 'Content-Type': 'text/html' });
          res.end('<h2>LinkedIn sign-in was cancelled or denied. You can close this tab.</h2>');
          finish(
            new LinkedInAuthError(
              isCancelled ? 'access_denied' : 'exchange_failed',
              isCancelled ? 'User cancelled or denied LinkedIn authorization.' : `LinkedIn authorization error: ${error}`,
            ),
          );
          return;
        }

        if (!returnedState || returnedState !== expectedState) {
          res.writeHead(400, { 'Content-Type': 'text/html' });
          res.end('<h2>Invalid authorization state. You can close this tab.</h2>');
          finish(new LinkedInAuthError('invalid_state', 'OAuth state mismatch in loopback callback.'));
          return;
        }

        if (!code && !sessionCode) {
          res.writeHead(400, { 'Content-Type': 'text/html' });
          res.end('<h2>Authorization code missing. You can close this tab.</h2>');
          finish(new LinkedInAuthError('exchange_failed', 'Authorization code is missing in callback.'));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<h2>Connected to LinkedIn! You can close this tab and return to Dev2Share.</h2>');
        finish(undefined, { code, sessionCode: sessionCode || undefined, state: returnedState, redirectUri });
      });
    });
  }

  public close(): void {
    if (this.timeoutHandle) {
      clearTimeout(this.timeoutHandle);
      this.timeoutHandle = null;
    }
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // ignore close errors
      }
      this.server = null;
    }
  }
}
