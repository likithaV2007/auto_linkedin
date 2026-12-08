import * as crypto from 'node:crypto';
import type { CompletionEvent, CompletionSignal } from '@dev2linkedin/shared-types';
import { CompletionConfidenceService } from './confidence';

export interface CompletionEngineOptions {
  enabled: boolean;
  threshold: number;
  cooldownMs: number;
  excludedProjects: string[];
}

export const DEFAULT_COMPLETION_OPTIONS: CompletionEngineOptions = {
  enabled: true,
  threshold: 70,
  cooldownMs: 5 * 60 * 1000,
  excludedProjects: [],
};

export class CompletionEngine {
  private readonly confidenceService = new CompletionConfidenceService();
  private readonly history: CompletionEvent[] = [];
  private readonly lastNotifiedByProject = new Map<string, number>();
  private readonly seenSignalKeys = new Set<string>();
  private options: CompletionEngineOptions;

  constructor(options: Partial<CompletionEngineOptions> = {}) {
    this.options = { ...DEFAULT_COMPLETION_OPTIONS, ...options };
  }

  public updateOptions(options: Partial<CompletionEngineOptions>): void {
    this.options = { ...this.options, ...options };
  }

  public getHistory(): CompletionEvent[] {
    return [...this.history];
  }

  public processSignal(
    signal: CompletionSignal,
    projectName: string,
    nowMs = Date.now(),
  ): CompletionEvent | null {
    const isManual = signal.source === 'manual';
    if (!this.options.enabled && !isManual) {
      return null;
    }

    if (
      this.options.excludedProjects.includes(signal.projectId) ||
      this.options.excludedProjects.includes(projectName)
    ) {
      return null;
    }

    const dedupKey = `${signal.projectId}:${signal.source}:${signal.summary}`;
    if (this.seenSignalKeys.has(dedupKey) && !isManual) {
      const skipped: CompletionEvent = {
        id: crypto.randomUUID(),
        projectId: signal.projectId,
        projectName,
        confidence: 0,
        signals: [signal],
        status: 'duplicate-skipped',
        createdAt: new Date(nowMs).toISOString(),
      };
      this.history.unshift(skipped);
      return skipped;
    }

    const evaluation = this.confidenceService.evaluate([signal], this.options.threshold);
    if (!evaluation.isComplete) {
      return null;
    }

    const lastNotified = this.lastNotifiedByProject.get(signal.projectId);
    if (!isManual && lastNotified !== undefined && nowMs - lastNotified < this.options.cooldownMs) {
      const cooldownEvent: CompletionEvent = {
        id: crypto.randomUUID(),
        projectId: signal.projectId,
        projectName,
        confidence: evaluation.score,
        signals: [signal],
        status: 'cooldown-skipped',
        createdAt: new Date(nowMs).toISOString(),
      };
      this.history.unshift(cooldownEvent);
      return cooldownEvent;
    }

    this.seenSignalKeys.add(dedupKey);
    this.lastNotifiedByProject.set(signal.projectId, nowMs);

    const event: CompletionEvent = {
      id: crypto.randomUUID(),
      projectId: signal.projectId,
      projectName,
      confidence: evaluation.score,
      signals: [signal],
      status: 'notified',
      createdAt: new Date(nowMs).toISOString(),
    };
    this.history.unshift(event);
    return event;
  }
}
