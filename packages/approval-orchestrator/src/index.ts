import * as crypto from 'node:crypto';
import type {
  ApprovalActionType,
  ApprovalRecord,
  PublishingHistoryRecord,
} from '@dev2linkedin/shared-types';

export class ApprovalError extends Error {
  constructor(
    public readonly code:
      | 'not_found'
      | 'not_approved'
      | 'expired'
      | 'already_used'
      | 'user_mismatch'
      | 'payload_tampered'
      | 'destination_mismatch'
      | 'duplicate_request',
    message: string,
  ) {
    super(message);
    this.name = 'ApprovalError';
  }
}

export class PayloadHashService {
  public compute(payload: unknown): string {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }
}

export class ApprovalRepository {
  private readonly records = new Map<string, ApprovalRecord>();

  public save(record: ApprovalRecord): void {
    this.records.set(record.approvalId, record);
  }

  public get(approvalId: string): ApprovalRecord | undefined {
    return this.records.get(approvalId);
  }

  public list(): ApprovalRecord[] {
    return Array.from(this.records.values());
  }
}

export class ApprovalExpiryService {
  public isExpired(record: ApprovalRecord, nowMs = Date.now()): boolean {
    return nowMs > Date.parse(record.expiresAt);
  }
}

export class ApprovalService {
  private readonly hasher = new PayloadHashService();

  constructor(private readonly repo = new ApprovalRepository()) {}

  public createRequest(params: {
    userId: string;
    projectId: string;
    actionType: ApprovalActionType;
    destination: string;
    payload: unknown;
    ttlMs?: number;
    nowMs?: number;
  }): ApprovalRecord {
    const now = params.nowMs ?? Date.now();
    const record: ApprovalRecord = {
      approvalId: crypto.randomUUID(),
      userId: params.userId,
      projectId: params.projectId,
      actionType: params.actionType,
      destination: params.destination,
      payloadHash: this.hasher.compute(params.payload),
      expiresAt: new Date(now + (params.ttlMs ?? 15 * 60 * 1000)).toISOString(),
      used: false,
      status: 'pending',
      createdAt: new Date(now).toISOString(),
    };
    this.repo.save(record);
    return record;
  }

  public decide(approvalId: string, userId: string, decision: 'approved' | 'rejected'): ApprovalRecord {
    const rec = this.repo.get(approvalId);
    if (!rec) throw new ApprovalError('not_found', 'Approval record not found.');
    if (rec.userId !== userId) throw new ApprovalError('user_mismatch', 'Cannot decide approval for another user.');
    rec.status = decision;
    this.repo.save(rec);
    return rec;
  }

  public invalidateForModifiedPayload(projectId: string, actionType: ApprovalActionType): void {
    for (const rec of this.repo.list()) {
      if (rec.projectId === projectId && rec.actionType === actionType && !rec.used) {
        rec.status = 'rejected';
        this.repo.save(rec);
      }
    }
  }

  public list(): ApprovalRecord[] {
    return this.repo.list();
  }
}

export class ActionAuthorizationService {
  private readonly hasher = new PayloadHashService();
  private readonly expiry = new ApprovalExpiryService();

  constructor(private readonly repo: ApprovalRepository) {}

  public authorizeAndConsume(params: {
    approvalId: string;
    userId: string;
    actionType: ApprovalActionType;
    destination: string;
    payload: unknown;
    nowMs?: number;
  }): ApprovalRecord {
    const rec = this.repo.get(params.approvalId);
    if (!rec) throw new ApprovalError('not_found', 'Approval does not exist.');
    if (rec.used || rec.status === 'used') throw new ApprovalError('already_used', 'Approval has already been used.');
    if (rec.userId !== params.userId) throw new ApprovalError('user_mismatch', 'Approval belongs to a different user.');
    if (rec.actionType !== params.actionType || rec.destination !== params.destination) {
      throw new ApprovalError('destination_mismatch', 'Approval action or destination does not match.');
    }
    if (this.expiry.isExpired(rec, params.nowMs)) {
      rec.status = 'expired';
      this.repo.save(rec);
      throw new ApprovalError('expired', 'Approval has expired.');
    }
    if (rec.status !== 'approved') {
      throw new ApprovalError('not_approved', `Approval status is "${rec.status}", not "approved".`);
    }

    const actualHash = this.hasher.compute(params.payload);
    if (actualHash !== rec.payloadHash) {
      throw new ApprovalError('payload_tampered', 'Payload was modified after approval.');
    }

    rec.used = true;
    rec.status = 'used';
    this.repo.save(rec);
    return rec;
  }
}

export type WorkflowStep =
  | 'detected'
  | 'analysed'
  | 'security-passed'
  | 'prepared'
  | 'awaiting-approval'
  | 'completed'
  | 'partial-success'
  | 'failed';

export class WorkflowStateMachine {
  private state: WorkflowStep = 'detected';

  public transition(next: WorkflowStep): void {
    this.state = next;
  }

  public getState(): WorkflowStep {
    return this.state;
  }
}

export class DuplicateDetectionService {
  private readonly seen = new Set<string>();

  public checkAndMark(key: string): void {
    if (this.seen.has(key)) {
      throw new ApprovalError('duplicate_request', `Duplicate workflow request: ${key}`);
    }
    this.seen.add(key);
  }
}

export class AuditLogService {
  private readonly logs: Array<{ timestamp: string; event: string; detail: string }> = [];

  public record(event: string, detail: string): void {
    this.logs.unshift({ timestamp: new Date().toISOString(), event, detail });
  }

  public list() {
    return [...this.logs];
  }
}

export class HistoryManager {
  private readonly items: PublishingHistoryRecord[] = [];

  constructor(private readonly maxRetention = 100) {}

  public add(item: PublishingHistoryRecord): void {
    const isDuplicate = this.items.some(
      (existing) =>
        existing.id === item.id ||
        (item.publicationId &&
          existing.publicationId === item.publicationId &&
          existing.status === 'success' &&
          item.status === 'success'),
    );
    if (isDuplicate) return;

    this.items.unshift(item);
    if (this.items.length > this.maxRetention) {
      this.items.length = this.maxRetention;
    }
  }

  public list(): PublishingHistoryRecord[] {
    return [...this.items];
  }

  public get(id: string): PublishingHistoryRecord | undefined {
    return this.items.find((item) => item.id === id);
  }

  public markRevoked(id: string): PublishingHistoryRecord | null {
    const target = this.items.find((item) => item.id === id);
    if (!target) return null;
    target.lifecycleStatus = 'Revoked';
    return target;
  }

  public remove(id: string): boolean {
    const idx = this.items.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    this.items.splice(idx, 1);
    return true;
  }

  public clear(): void {
    this.items.length = 0;
  }

  public exportSnapshot(): { schemaVersion: number; items: PublishingHistoryRecord[] } {
    return {
      schemaVersion: 1,
      items: this.list(),
    };
  }

  public restoreSnapshot(raw: unknown): number {
    this.items.length = 0;
    if (!raw || typeof raw !== 'object') return 0;

    const candidateList = Array.isArray(raw)
      ? raw
      : Array.isArray((raw as { items?: unknown }).items)
        ? (raw as { items: unknown[] }).items
        : [];

    for (const entry of candidateList) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Partial<PublishingHistoryRecord>;
      if (
        typeof rec.id !== 'string' ||
        typeof rec.projectId !== 'string' ||
        (rec.destination !== 'linkedin' && rec.destination !== 'github') ||
        (rec.status !== 'success' && rec.status !== 'failed') ||
        typeof rec.timestamp !== 'string'
      ) {
        continue;
      }
      this.items.push(rec as PublishingHistoryRecord);
      if (this.items.length >= this.maxRetention) break;
    }
    return this.items.length;
  }
}

export class NotificationService {
  private readonly messages: string[] = [];

  public notify(message: string): void {
    this.messages.push(message);
  }

  public list(): string[] {
    return [...this.messages];
  }
}

export class RecoveryManager {
  public describeRecovery(err: unknown): string {
    if (err instanceof ApprovalError) {
      switch (err.code) {
        case 'expired':
          return 'Approval expired. Request a fresh approval in Approval Center.';
        case 'payload_tampered':
          return 'Content changed after approval. Re-review and approve the updated payload.';
        case 'already_used':
          return 'Approval was already consumed. Create a new approval if re-running.';
        default:
          return err.message;
      }
    }
    return err instanceof Error ? err.message : String(err);
  }
}

export class PublishingOrchestrator {
  private readonly stateMachine = new WorkflowStateMachine();
  private readonly dedup = new DuplicateDetectionService();
  private readonly audit = new AuditLogService();
  private readonly history = new HistoryManager();

  constructor(private readonly authz: ActionAuthorizationService) {}

  public async executeIndependent(params: {
    requestKey: string;
    projectId: string;
    userId: string;
    githubTask?: {
      approvalId: string;
      destination: string;
      payload: unknown;
      run: () => Promise<string>;
    };
    linkedinTask?: {
      approvalId: string;
      destination: string;
      payload: unknown;
      run: () => Promise<string>;
    };
  }): Promise<{
    overallStatus: 'completed' | 'partial-success' | 'failed';
    githubStatus: 'skipped' | 'success' | 'failed';
    linkedinStatus: 'skipped' | 'success' | 'failed';
  }> {
    this.dedup.checkAndMark(params.requestKey);

    let githubStatus: 'skipped' | 'success' | 'failed' = 'skipped';
    let linkedinStatus: 'skipped' | 'success' | 'failed' = 'skipped';

    if (params.githubTask) {
      try {
        this.authz.authorizeAndConsume({
          approvalId: params.githubTask.approvalId,
          userId: params.userId,
          actionType: 'github-source-push',
          destination: params.githubTask.destination,
          payload: params.githubTask.payload,
        });
        const url = await params.githubTask.run();
        githubStatus = 'success';
        this.history.add({
          id: crypto.randomUUID(),
          projectId: params.projectId,
          destination: 'github',
          status: 'success',
          publicationId: url,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        githubStatus = 'failed';
        this.history.add({
          id: crypto.randomUUID(),
          projectId: params.projectId,
          destination: 'github',
          status: 'failed',
          errorMessage: err instanceof Error ? err.message : String(err),
          timestamp: new Date().toISOString(),
        });
      }
    }

    if (params.linkedinTask) {
      try {
        this.authz.authorizeAndConsume({
          approvalId: params.linkedinTask.approvalId,
          userId: params.userId,
          actionType: 'linkedin-text-publish',
          destination: params.linkedinTask.destination,
          payload: params.linkedinTask.payload,
        });
        const postId = await params.linkedinTask.run();
        linkedinStatus = 'success';
        this.history.add({
          id: crypto.randomUUID(),
          projectId: params.projectId,
          destination: 'linkedin',
          status: 'success',
          publicationId: postId,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        linkedinStatus = 'failed';
        this.history.add({
          id: crypto.randomUUID(),
          projectId: params.projectId,
          destination: 'linkedin',
          status: 'failed',
          errorMessage: err instanceof Error ? err.message : String(err),
          timestamp: new Date().toISOString(),
        });
      }
    }

    const attempted = [githubStatus, linkedinStatus].filter((s) => s !== 'skipped');
    const successes = attempted.filter((s) => s === 'success').length;
    const overallStatus =
      successes === attempted.length && attempted.length > 0
        ? 'completed'
        : successes > 0
          ? 'partial-success'
          : 'failed';

    this.stateMachine.transition(overallStatus);
    this.audit.record('workflow.finished', `${params.projectId}: ${overallStatus}`);
    return { overallStatus, githubStatus, linkedinStatus };
  }

  public getHistory(): PublishingHistoryRecord[] {
    return this.history.list();
  }
}
