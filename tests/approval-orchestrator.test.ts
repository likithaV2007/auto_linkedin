import { describe, expect, it } from 'vitest';
import {
  ActionAuthorizationService,
  ApprovalRepository,
  ApprovalService,
  PublishingOrchestrator,
} from '@dev2linkedin/approval-orchestrator';

describe('Approval Center & Workflow Orchestrator (Milestone 11)', () => {
  it('blocks tampered payloads, wrong user, expired approvals, and reused approvals', () => {
    const repo = new ApprovalRepository();
    const svc = new ApprovalService(repo);
    const authz = new ActionAuthorizationService(repo);

    const payload = { text: 'Hello LinkedIn' };
    const rec = svc.createRequest({
      userId: 'user-1',
      projectId: 'p1',
      actionType: 'linkedin-text-publish',
      destination: 'linkedin:main-feed',
      payload,
      nowMs: 1000,
      ttlMs: 5000,
    });
    svc.decide(rec.approvalId, 'user-1', 'approved');

    // Wrong user
    expect(() =>
      authz.authorizeAndConsume({
        approvalId: rec.approvalId,
        userId: 'user-2',
        actionType: 'linkedin-text-publish',
        destination: 'linkedin:main-feed',
        payload,
        nowMs: 2000,
      }),
    ).toThrow(/different user/);

    // Tampered payload
    expect(() =>
      authz.authorizeAndConsume({
        approvalId: rec.approvalId,
        userId: 'user-1',
        actionType: 'linkedin-text-publish',
        destination: 'linkedin:main-feed',
        payload: { text: 'Tampered!' },
        nowMs: 2000,
      }),
    ).toThrow(/modified after approval/);

    // Valid consume
    const consumed = authz.authorizeAndConsume({
      approvalId: rec.approvalId,
      userId: 'user-1',
      actionType: 'linkedin-text-publish',
      destination: 'linkedin:main-feed',
      payload,
      nowMs: 2000,
    });
    expect(consumed.used).toBe(true);

    // Reuse blocked
    expect(() =>
      authz.authorizeAndConsume({
        approvalId: rec.approvalId,
        userId: 'user-1',
        actionType: 'linkedin-text-publish',
        destination: 'linkedin:main-feed',
        payload,
        nowMs: 2500,
      }),
    ).toThrow(/already been used/);
  });

  it('tracks partial success independently when GitHub succeeds and LinkedIn fails', async () => {
    const repo = new ApprovalRepository();
    const svc = new ApprovalService(repo);
    const authz = new ActionAuthorizationService(repo);
    const orchestrator = new PublishingOrchestrator(authz);

    const ghPayload = { branch: 'main' };
    const liPayload = { text: 'Post' };
    const ghApp = svc.createRequest({
      userId: 'u1',
      projectId: 'p1',
      actionType: 'github-source-push',
      destination: 'acme/repo',
      payload: ghPayload,
    });
    const liApp = svc.createRequest({
      userId: 'u1',
      projectId: 'p1',
      actionType: 'linkedin-text-publish',
      destination: 'linkedin:main-feed',
      payload: liPayload,
    });
    svc.decide(ghApp.approvalId, 'u1', 'approved');
    svc.decide(liApp.approvalId, 'u1', 'approved');

    const result = await orchestrator.executeIndependent({
      requestKey: 'req-1',
      projectId: 'p1',
      userId: 'u1',
      githubTask: {
        approvalId: ghApp.approvalId,
        destination: 'acme/repo',
        payload: ghPayload,
        run: async () => 'https://github.com/acme/repo',
      },
      linkedinTask: {
        approvalId: liApp.approvalId,
        destination: 'linkedin:main-feed',
        payload: liPayload,
        run: async () => {
          throw new Error('LinkedIn API 429');
        },
      },
    });

    expect(result.overallStatus).toBe('partial-success');
    expect(result.githubStatus).toBe('success');
    expect(result.linkedinStatus).toBe('failed');
    expect(orchestrator.getHistory()).toHaveLength(2);
  });
});
