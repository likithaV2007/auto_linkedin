import { describe, expect, it } from 'vitest';
import {
  CompletionConfidenceService,
  CompletionEngine,
  NullAntigravityAgentAdapter,
} from '@dev2linkedin/completion-engine';

describe('Project Completion Engine (Milestone 03)', () => {
  it('never marks a project complete using weak signals alone', () => {
    const confidence = new CompletionConfidenceService();
    const result = confidence.evaluate([
      {
        id: 'w1',
        projectId: 'p1',
        source: 'ide-inactivity',
        strength: 'weak',
        summary: 'No edits for 30 minutes',
        timestamp: new Date().toISOString(),
      },
    ]);
    expect(result.isComplete).toBe(false);
    expect(result.hasNonWeakSignal).toBe(false);
  });

  it('marks project complete on strong signals (build/test/manual) and enforces dedup + cooldown', () => {
    const engine = new CompletionEngine({ cooldownMs: 60_000, threshold: 70 });
    const t0 = 1_000_000;

    const first = engine.processSignal(
      {
        id: 's1',
        projectId: 'p1',
        source: 'test-task',
        strength: 'strong',
        summary: 'All tests passed',
        timestamp: new Date(t0).toISOString(),
      },
      'MyApp',
      t0,
    );
    expect(first?.status).toBe('notified');

    const dup = engine.processSignal(
      {
        id: 's2',
        projectId: 'p1',
        source: 'test-task',
        strength: 'strong',
        summary: 'All tests passed',
        timestamp: new Date(t0 + 1000).toISOString(),
      },
      'MyApp',
      t0 + 1000,
    );
    expect(dup?.status).toBe('duplicate-skipped');

    const cooldown = engine.processSignal(
      {
        id: 's3',
        projectId: 'p1',
        source: 'build-task',
        strength: 'strong',
        summary: 'Production build succeeded',
        timestamp: new Date(t0 + 5000).toISOString(),
      },
      'MyApp',
      t0 + 5000,
    );
    expect(cooldown?.status).toBe('cooldown-skipped');
  });

  it('respects excluded projects and keeps NullAntigravityAgentAdapter disabled', () => {
    const engine = new CompletionEngine({ excludedProjects: ['ignored-proj'] });
    const skipped = engine.processSignal(
      {
        id: 's4',
        projectId: 'ignored-proj',
        source: 'build-task',
        strength: 'strong',
        summary: 'Build passed',
        timestamp: new Date().toISOString(),
      },
      'ignored-proj',
    );
    expect(skipped).toBeNull();

    const adapter = new NullAntigravityAgentAdapter();
    expect(adapter.isAvailable()).toBe(false);
    expect(adapter.getStatusMessage()).toContain('Disabled');
  });
});
