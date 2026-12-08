import { describe, expect, it } from 'vitest';
import { DraftManager } from '@dev2linkedin/content-generator';
import { HistoryManager } from '@dev2linkedin/approval-orchestrator';
import type { LinkedInPostDraft, PublishingHistoryRecord } from '@dev2linkedin/shared-types';

describe('Persistent DraftManager & HistoryManager', () => {
  it('exports and restores drafts, supports update/delete, and recovers from corrupted snapshots', () => {
    const mgr = new DraftManager();
    const draft: LinkedInPostDraft = {
      draftId: 'd-1',
      projectId: 'p-1',
      style: 'professional-announcement',
      hook: 'Shipped Dev2Share',
      body: 'Body',
      hashtags: ['#TypeScript'],
      githubUrl: null,
      fullText: 'Shipped Dev2Share!',
      characterCount: 18,
      status: 'draft',
      versions: [],
      updatedAt: new Date().toISOString(),
    };

    mgr.save(draft);
    mgr.updateContent('d-1', 'Updated text', ['#TypeScript', '#VSCode']);
    const snap = mgr.exportSnapshot();

    const restored = new DraftManager();
    expect(restored.restoreSnapshot(snap)).toBe(1);
    expect(restored.get('d-1')?.fullText).toBe('Updated text');
    expect(restored.get('d-1')?.hashtags).toEqual(['#TypeScript', '#VSCode']);

    // Corrupted data recovery
    expect(restored.restoreSnapshot(null)).toBe(0);
    expect(restored.restoreSnapshot({ drafts: [{ bad: true }, draft] })).toBe(1);

    expect(restored.delete('d-1')).toBe(true);
    expect(restored.list()).toHaveLength(0);
  });

  it('exports/restores publishing history, prevents duplicates, enforces retention, and handles corruption', () => {
    const history = new HistoryManager(2);
    const rec1: PublishingHistoryRecord = {
      id: 'h-1',
      projectId: 'p-1',
      projectName: 'Dev2Share',
      destination: 'linkedin',
      status: 'success',
      lifecycleStatus: 'Published',
      publicationId: 'urn:li:share:100',
      timestamp: new Date().toISOString(),
    };
    const rec2: PublishingHistoryRecord = { ...rec1, id: 'h-2', publicationId: 'urn:li:share:100' };
    const rec3: PublishingHistoryRecord = { ...rec1, id: 'h-3', publicationId: 'urn:li:share:200' };
    const rec4: PublishingHistoryRecord = { ...rec1, id: 'h-4', publicationId: 'urn:li:share:300' };

    history.add(rec1);
    history.add(rec2); // duplicate publicationId ignored
    expect(history.list()).toHaveLength(1);

    history.add(rec3);
    history.add(rec4); // retention limit = 2
    expect(history.list()).toHaveLength(2);
    expect(history.list()[0].id).toBe('h-4');

    const restored = new HistoryManager(2);
    expect(restored.restoreSnapshot(history.exportSnapshot())).toBe(2);
    expect(restored.restoreSnapshot('corrupted-string')).toBe(0);
  });
});
