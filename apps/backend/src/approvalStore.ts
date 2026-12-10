import * as crypto from 'node:crypto';
import type { SharedStore } from './storage.js';

export interface TenantApprovalRecord {
  approvalId: string;
  tenantId: string;
  userId: string;
  projectId: string;
  jobId?: string;
  actionType: string;
  destination: string;
  payloadHash: string;
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired';
  expiresAt: number;
  consumedAt?: string;
  createdAt: string;
}

export interface TenantPublishingHistoryItem {
  id: string;
  tenantId: string;
  userId: string;
  projectId: string;
  publicationId?: string;
  destination: string;
  status: 'success' | 'failed';
  captionPreview: string;
  timestamp: string;
}

/**
 * User-scoped and job-scoped SHA-256 approval & publishing idempotency store.
 */
export class TenantApprovalService {
  constructor(private readonly store: SharedStore) {}

  public computePayloadHash(payload: unknown): string {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  private approvalKey(approvalId: string): string {
    return `approval:${approvalId}`;
  }

  public async createApproval(params: {
    tenantId: string;
    userId: string;
    projectId: string;
    jobId?: string;
    actionType: string;
    destination: string;
    payload: unknown;
    ttlMs?: number;
  }): Promise<TenantApprovalRecord> {
    const rec: TenantApprovalRecord = {
      approvalId: crypto.randomUUID(),
      tenantId: params.tenantId,
      userId: params.userId,
      projectId: params.projectId,
      jobId: params.jobId,
      actionType: params.actionType,
      destination: params.destination,
      payloadHash: this.computePayloadHash(params.payload),
      status: 'pending',
      expiresAt: Date.now() + (params.ttlMs ?? 15 * 60 * 1000),
      createdAt: new Date().toISOString(),
    };
    await this.store.set(this.approvalKey(rec.approvalId), rec);
    return rec;
  }

  public async approve(
    tenantId: string,
    userId: string,
    approvalId: string,
    nowMs = Date.now(),
  ): Promise<TenantApprovalRecord> {
    const rec = await this.store.get<TenantApprovalRecord>(this.approvalKey(approvalId));
    if (!rec || rec.tenantId !== tenantId || rec.userId !== userId) {
      throw new Error('Approval record not found for user.');
    }
    if (nowMs > rec.expiresAt) {
      rec.status = 'expired';
      await this.store.set(this.approvalKey(approvalId), rec);
      throw new Error('Approval has expired.');
    }
    if (rec.status !== 'pending') {
      throw new Error(`Approval cannot be approved in state: ${rec.status}`);
    }
    rec.status = 'approved';
    await this.store.set(this.approvalKey(approvalId), rec);
    return rec;
  }

  public async authorizeAndConsume(params: {
    tenantId: string;
    userId: string;
    approvalId: string;
    actionType: string;
    destination: string;
    payload: unknown;
    nowMs?: number;
  }): Promise<TenantApprovalRecord> {
    const nowMs = params.nowMs ?? Date.now();
    const rec = await this.store.get<TenantApprovalRecord>(this.approvalKey(params.approvalId));
    if (!rec || rec.tenantId !== params.tenantId || rec.userId !== params.userId) {
      throw new Error('Cross-tenant or unauthorized approval access denied.');
    }
    if (nowMs > rec.expiresAt) {
      rec.status = 'expired';
      await this.store.set(this.approvalKey(params.approvalId), rec);
      throw new Error('Approval expired before execution.');
    }
    if (rec.status !== 'approved') {
      throw new Error(`Approval is not valid for single-use execution (status: ${rec.status}).`);
    }
    if (rec.actionType !== params.actionType || rec.destination !== params.destination) {
      throw new Error('Approval actionType or destination mismatch.');
    }
    const currentHash = this.computePayloadHash(params.payload);
    if (currentHash !== rec.payloadHash) {
      throw new Error('Payload hash mismatch — content or media was modified after approval.');
    }

    const consumeLock = await this.store.setIfAbsent(
      `approval-consumed:${params.approvalId}`,
      true,
      24 * 60 * 60 * 1000,
    );
    if (!consumeLock) {
      throw new Error('Approval already consumed.');
    }

    rec.status = 'consumed';
    rec.consumedAt = new Date(nowMs).toISOString();
    await this.store.set(this.approvalKey(params.approvalId), rec);
    return rec;
  }

  public async recordPublishIdempotency(
    tenantId: string,
    userId: string,
    idempotencyKey: string,
    publicationId: string,
  ): Promise<void> {
    await this.store.set(
      `pub-idem:${tenantId}:${userId}:${idempotencyKey}`,
      { publicationId },
      24 * 60 * 60 * 1000,
    );
  }

  public async getExistingPublish(
    tenantId: string,
    userId: string,
    idempotencyKey: string,
  ): Promise<{ publicationId: string } | null> {
    return this.store.get<{ publicationId: string }>(
      `pub-idem:${tenantId}:${userId}:${idempotencyKey}`,
    );
  }

  public async appendHistory(item: TenantPublishingHistoryItem): Promise<void> {
    const key = `pub-history:${item.tenantId}:${item.userId}`;
    const list = (await this.store.get<TenantPublishingHistoryItem[]>(key)) ?? [];
    list.unshift(item);
    await this.store.set(key, list.slice(0, 200));
  }

  public async listHistory(tenantId: string, userId: string): Promise<TenantPublishingHistoryItem[]> {
    return (await this.store.get<TenantPublishingHistoryItem[]>(`pub-history:${tenantId}:${userId}`)) ?? [];
  }
}
