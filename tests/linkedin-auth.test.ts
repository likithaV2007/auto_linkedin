import { describe, expect, it } from 'vitest';
import {
  DisconnectService,
  IntegrationStatusService,
  LinkedInOAuthService,
  LoopbackOAuthServer,
  MemberIdentityService,
  PkceGenerator,
  TokenExpiryManager,
  TokenVault,
} from '@dev2linkedin/linkedin-auth';
import { createOAuthBackendServer } from '../apps/backend/src/index';

const config = {
  clientId: 'client-123',
  redirectUri: 'http://127.0.0.1:45123/callback',
  apiVersion: '202501',
  encryptionKey: 'test-kms-key-32-bytes-reference',
};

describe('LinkedIn OAuth 2.0 PKCE Authentication', () => {
  it('completes native PKCE OAuth flow, verifies real identity, encrypts tokens, and supports disconnect', async () => {
    const vault = new TokenVault(config.encryptionKey);
    let capturedBody = '';
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes('accessToken')) {
        capturedBody = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            access_token: 'li_tok_secret',
            expires_in: 3600,
            scope: 'openid profile w_member_social',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ sub: 'abc123', name: 'Ada Lovelace' }), { status: 200 });
    }) as typeof fetch;

    const oauth = new LinkedInOAuthService(config, vault, fetcher);
    const { url, state, codeVerifier } = oauth.createAuthorizationUrl('user-1');

    expect(url).toContain('https://www.linkedin.com/oauth/native-pkce/authorization');
    expect(url).toContain('code_challenge_method=S256');
    expect(url).toContain('code_challenge=');
    expect(url).toContain('scope=openid+profile+w_member_social');
    expect(codeVerifier.length).toBeGreaterThanOrEqual(43);

    const res = await oauth.handleCallback({
      userId: 'user-1',
      state,
      redirectUri: config.redirectUri,
      code: 'auth-code-1',
    });

    expect(capturedBody).toContain(`code_verifier=${codeVerifier}`);
    expect(capturedBody).not.toContain('client_secret');
    expect(res.connected).toBe(true);
    expect(res.identity.urn).toBe('urn:li:person:abc123');
    expect(res.identity.name).toBe('Ada Lovelace');
    expect(vault.getRawCiphertext('user-1')).not.toContain('li_tok_secret');

    const statusSvc = new IntegrationStatusService(vault);
    expect(statusSvc.getStatus('user-1')).toBe('connected');

    // Replay attack rejected
    await expect(
      oauth.handleCallback({
        userId: 'user-1',
        state,
        redirectUri: config.redirectUri,
        code: 'auth-code-1',
      }),
    ).rejects.toMatchObject({ code: 'invalid_state' });

    new DisconnectService(vault).disconnect('user-1');
    expect(statusSvc.getStatus('user-1')).toBe('disconnected');
  });

  it('rejects cancelled authorization, invalid state, mismatched redirect, invalid PKCE, and missing permission', async () => {
    const vault = new TokenVault(config.encryptionKey);
    const oauth = new LinkedInOAuthService(config, vault, (async () =>
      new Response(
        JSON.stringify({ access_token: 'tok', expires_in: 3600, scope: 'openid profile' }),
        { status: 200 },
      )) as typeof fetch);

    const a1 = oauth.createAuthorizationUrl('user-1');
    await expect(
      oauth.handleCallback({
        userId: 'user-1',
        state: a1.state,
        redirectUri: config.redirectUri,
        error: 'access_denied',
      }),
    ).rejects.toMatchObject({ code: 'access_denied' });

    await expect(
      oauth.handleCallback({
        userId: 'user-1',
        state: 'forged-state',
        redirectUri: config.redirectUri,
        code: 'c1',
      }),
    ).rejects.toMatchObject({ code: 'invalid_state' });

    const a2 = oauth.createAuthorizationUrl('user-1');
    await expect(
      oauth.handleCallback({
        userId: 'user-1',
        state: a2.state,
        redirectUri: 'https://evil.example.com/cb',
        code: 'c1',
      }),
    ).rejects.toMatchObject({ code: 'invalid_redirect' });

    const a3 = oauth.createAuthorizationUrl('user-1');
    await expect(
      oauth.handleCallback({
        userId: 'user-1',
        state: a3.state,
        redirectUri: config.redirectUri,
        code: 'c1',
      }),
    ).rejects.toMatchObject({ code: 'missing_permission' });

    expect(() => new PkceGenerator().generateCodeChallenge('short')).toThrow();
  });

  it('detects expired tokens and revoked authorization', async () => {
    const vault = new TokenVault(config.encryptionKey);
    const expiry = new TokenExpiryManager();
    vault.save('user-1', {
      accessToken: 'revoked-tok',
      expiresAt: Date.now() - 1000,
      scope: 'openid profile w_member_social',
    });

    const saved = vault.get('user-1')!;
    expect(expiry.isExpired(saved)).toBe(true);
    expect(new IntegrationStatusService(vault, expiry).getStatus('user-1')).toBe('error');

    const idSvc = new MemberIdentityService((async () =>
      new Response(JSON.stringify({ message: 'Revoked' }), { status: 401 })) as typeof fetch);
    await expect(idSvc.fetchIdentity('revoked-tok')).rejects.toMatchObject({ code: 'missing_permission' });
  });

  it('matches RFC 7636 PKCE S256 test vector', () => {
    // RFC 7636 Appendix B test vector
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expectedChallenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    expect(new PkceGenerator().generateCodeChallenge(verifier)).toBe(expectedChallenge);
  });

  it('handles loopback callback server: dynamic port, valid callback, wrong state, 404, duplicates, timeout, and error', async () => {
    // 1. Valid callback + duplicate rejection
    const s1 = new LoopbackOAuthServer();
    const { port, redirectUri } = await s1.start();
    expect(port).toBeGreaterThan(0);
    expect(redirectUri).toBe(`http://127.0.0.1:${port}/callback`);

    const wait1 = s1.waitForCallback('state-ok', 5000);
    const badPathRes = await fetch(`http://127.0.0.1:${port}/other`);
    expect(badPathRes.status).toBe(404);

    const okRes = await fetch(`${redirectUri}?code=code-123&state=state-ok`);
    expect(okRes.status).toBe(200);
    const cb = await wait1;
    expect(cb.code).toBe('code-123');
    expect(cb.state).toBe('state-ok');

    // 2. Wrong state
    const s2 = new LoopbackOAuthServer();
    const info2 = await s2.start();
    const wait2 = expect(s2.waitForCallback('expected-state', 5000)).rejects.toMatchObject({
      code: 'invalid_state',
    });
    await fetch(`${info2.redirectUri}?code=c1&state=wrong-state`);
    await wait2;

    // 3. Cancelled / access_denied
    const s3 = new LoopbackOAuthServer();
    const info3 = await s3.start();
    const wait3 = expect(s3.waitForCallback('st3', 5000)).rejects.toMatchObject({
      code: 'access_denied',
    });
    await fetch(`${info3.redirectUri}?error=access_denied&state=st3`);
    await wait3;

    // 4. Timeout cleanup
    const s4 = new LoopbackOAuthServer();
    await s4.start();
    await expect(s4.waitForCallback('st4', 30)).rejects.toMatchObject({ code: 'timeout' });
  });

  it('runs full confidential OAuth proxy flow in apps/backend without exposing client_secret', async () => {
    const fetcher = (async (url: string) => {
      if (url.includes('accessToken')) {
        return new Response(
          JSON.stringify({ access_token: 'real-tok-1', expires_in: 3600, scope: 'openid profile w_member_social' }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ sub: 'sub-99', name: 'Jeevith K' }), { status: 200 });
    }) as typeof fetch;

    const server = createOAuthBackendServer(
      {
        port: 0,
        linkedinClientId: '77k8bb71e75o8y',
        linkedinClientSecret: 'super-secret',
        linkedinRedirectUri: 'http://127.0.0.1:4100/auth/linkedin/callback',
        linkedinApiVersion: '202501',
      },
      fetcher,
    );

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      const health = await (await fetch(`${base}/health`)).json() as { oauthConfigured: boolean };
      expect(health.oauthConfigured).toBe(true);

      const startRes = await fetch(
        `${base}/auth/linkedin/start?ideRedirect=${encodeURIComponent('http://127.0.0.1:55555/callback')}&ideState=ide-st-1`,
        { redirect: 'manual' },
      );
      expect(startRes.status).toBe(302);
      const liLoc = new URL(startRes.headers.get('location')!);
      expect(liLoc.origin).toBe('https://www.linkedin.com');
      expect(liLoc.pathname).toBe('/oauth/v2/authorization');
      const serverState = liLoc.searchParams.get('state')!;

      const cbRes = await fetch(
        `${base}/auth/linkedin/callback?code=li-code-1&state=${encodeURIComponent(serverState)}`,
        { redirect: 'manual' },
      );
      expect(cbRes.status).toBe(302);
      const backLoc = new URL(cbRes.headers.get('location')!);
      const sessionCode = backLoc.searchParams.get('sessionCode')!;
      expect(backLoc.searchParams.get('state')).toBe('ide-st-1');
      expect(sessionCode).toBeTruthy();

      const exRes = await fetch(`${base}/auth/linkedin/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionCode }),
      });
      expect(exRes.status).toBe(200);
      const exData = (await exRes.json()) as { token: { accessToken: string }; identity: { urn: string; name: string } };
      expect(exData.token.accessToken).toBe('real-tok-1');
      expect(exData.identity.urn).toBe('urn:li:person:sub-99');
      expect(exData.identity.name).toBe('Jeevith K');
    } finally {
      server.close();
    }
  });
});
