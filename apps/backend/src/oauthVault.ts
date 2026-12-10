import * as crypto from 'node:crypto';
import type { SharedStore } from './storage.js';

export interface StoredOAuthAccount {
  accountId: string;
  tenantId: string;
  userId: string;
  provider: 'linkedin';
  memberUrn: string;
  memberName: string | null;
  encryptedAccessToken: string;
  encryptedRefreshToken?: string;
  scope: string;
  expiresAt: number;
  updatedAt: string;
}

export interface OAuthAuditEntry {
  event: 'connected' | 'disconnected' | 'token_accessed' | 'token_expired';
  tenantId: string;
  userId: string;
  memberUrn?: string;
  timestamp: string;
}

/**
 * Per-user, per-tenant encrypted LinkedIn OAuth vault backed by SharedStore.
 * Uses AES-256-GCM so tokens are never persisted in plaintext and never shared globally.
 */
export class TenantOAuthVault {
  private readonly keyBytes: Buffer;

  constructor(
    private readonly store: SharedStore,
    encryptionKeyReference: string,
  ) {
    this.keyBytes = crypto.createHash('sha256').update(encryptionKeyReference).digest();
  }

  private encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.keyBytes, iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
  }

  private decrypt(ciphertext: string): string {
    const [ivB64, tagB64, dataB64] = ciphertext.split('.');
    if (!ivB64 || !tagB64 || !dataB64) {
      throw new Error('Malformed encrypted OAuth token.');
    }
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      this.keyBytes,
      Buffer.from(ivB64, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  }

  private accountKey(tenantId: string, userId: string): string {
    return `oauth:linkedin:${tenantId}:${userId}`;
  }

  private async appendAudit(entry: OAuthAuditEntry): Promise<void> {
    const key = `oauth-audit:${entry.tenantId}:${entry.userId}`;
    const list = (await this.store.get<OAuthAuditEntry[]>(key)) ?? [];
    list.push(entry);
    await this.store.set(key, list.slice(-100));
  }

  public async saveAccount(params: {
    tenantId: string;
    userId: string;
    memberUrn: string;
    memberName: string | null;
    accessToken: string;
    refreshToken?: string;
    scope: string;
    expiresAt: number;
  }): Promise<Omit<StoredOAuthAccount, 'encryptedAccessToken' | 'encryptedRefreshToken'>> {
    const record: StoredOAuthAccount = {
      accountId: crypto.randomUUID(),
      tenantId: params.tenantId,
      userId: params.userId,
      provider: 'linkedin',
      memberUrn: params.memberUrn,
      memberName: params.memberName,
      encryptedAccessToken: this.encrypt(params.accessToken),
      encryptedRefreshToken: params.refreshToken ? this.encrypt(params.refreshToken) : undefined,
      scope: params.scope,
      expiresAt: params.expiresAt,
      updatedAt: new Date().toISOString(),
    };
    await this.store.set(this.accountKey(params.tenantId, params.userId), record);
    await this.appendAudit({
      event: 'connected',
      tenantId: params.tenantId,
      userId: params.userId,
      memberUrn: params.memberUrn,
      timestamp: new Date().toISOString(),
    });
    return {
      accountId: record.accountId,
      tenantId: record.tenantId,
      userId: record.userId,
      provider: record.provider,
      memberUrn: record.memberUrn,
      memberName: record.memberName,
      scope: record.scope,
      expiresAt: record.expiresAt,
      updatedAt: record.updatedAt,
    };
  }

  public async resolveAccessToken(
    tenantId: string,
    userId: string,
    nowMs = Date.now(),
  ): Promise<{ memberUrn: string; memberName: string | null; accessToken: string } | null> {
    const record = await this.store.get<StoredOAuthAccount>(this.accountKey(tenantId, userId));
    if (!record || record.tenantId !== tenantId || record.userId !== userId) {
      return null;
    }
    if (nowMs >= record.expiresAt) {
      await this.appendAudit({
        event: 'token_expired',
        tenantId,
        userId,
        memberUrn: record.memberUrn,
        timestamp: new Date().toISOString(),
      });
      return null;
    }
    await this.appendAudit({
      event: 'token_accessed',
      tenantId,
      userId,
      memberUrn: record.memberUrn,
      timestamp: new Date().toISOString(),
    });
    return {
      memberUrn: record.memberUrn,
      memberName: record.memberName,
      accessToken: this.decrypt(record.encryptedAccessToken),
    };
  }

  public async disconnect(tenantId: string, userId: string): Promise<boolean> {
    const deleted = await this.store.delete(this.accountKey(tenantId, userId));
    if (deleted) {
      await this.appendAudit({
        event: 'disconnected',
        tenantId,
        userId,
        timestamp: new Date().toISOString(),
      });
    }
    return deleted;
  }
}
