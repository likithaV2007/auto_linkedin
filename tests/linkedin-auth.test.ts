import { describe, expect, it } from 'vitest';
import {
  DisconnectService,
  IntegrationStatusService,
  LinkedInOAuthService,
  TokenVault,
} from '@dev2linkedin/linkedin-auth';

const config = {
  clientId: 'client-123',
  clientSecret: 'secret-xyz',
  redirectUri: 'https://api.dev2linkedin.local/auth/linkedin/callback',
  apiVersion: '202501',
  encryptionKey: 'test-kms-key-32-bytes-reference',
};

describe('LinkedIn OAuth Authentication (Milestone 09)', () => {
  it('completes OAuth flow, encrypts tokens at rest, verifies identity, and supports disconnect', async () => {
    const vault = new TokenVault(config.encryptionKey);
    const fetcher = (async (url: string) => {
      if (url.includes('accessToken')) {
        return new Response(
          JSON.stringify({ access_token: 'li_tok_secret', expires_in: 3600, scope: 'w_member_social' }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ sub: 'abc123', name: 'Ada Lovelace' }), { status: 200 });
    }) as typeof fetch;

    const oauth = new LinkedInOAuthService(config, vault, fetcher);
    const { url, state } = oauth.createAuthorizationUrl('user-1');
    expect(url).toContain('scope=w_member_social');

    const res = await oauth.handleCallback({
      userId: 'user-1',
      state,
      redirectUri: config.redirectUri,
      code: 'auth-code-1',
    });

    expect(res.connected).toBe(true);
    expect(res.identity?.urn).toBe('urn:li:person:abc123');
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

  it('rejects denied consent, mismatched redirect URI, and missing permission', async () => {
    const vault = new TokenVault(config.encryptionKey);
    const oauth = new LinkedInOAuthService(config, vault, (async () =>
      new Response(
        JSON.stringify({ access_token: 'tok', expires_in: 3600, scope: 'openid' }),
        { status: 200 },
      )) as typeof fetch);

    const { state } = oauth.createAuthorizationUrl('user-1');

    await expect(
      oauth.handleCallback({
        userId: 'user-1',
        state,
        redirectUri: config.redirectUri,
        error: 'access_denied',
      }),
    ).rejects.toMatchObject({ code: 'access_denied' });

    await expect(
      oauth.handleCallback({
        userId: 'user-1',
        state,
        redirectUri: 'https://evil.example.com/cb',
        code: 'c1',
      }),
    ).rejects.toMatchObject({ code: 'invalid_redirect' });

    await expect(
      oauth.handleCallback({
        userId: 'user-1',
        state,
        redirectUri: config.redirectUri,
        code: 'c1',
      }),
    ).rejects.toMatchObject({ code: 'missing_permission' });
  });
});
