import type { SharedStore } from './storage.js';

export interface UsageRecord {
  tenantId: string;
  userId: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  timestamp: string;
}

export interface AIConcurrencyLimits {
  maxConcurrentPerUser: number;
  maxConcurrentPerProvider: number;
  maxConcurrentPerModel: number;
  maxDailyTokensPerUser: number;
}

const DEFAULT_LIMITS: AIConcurrencyLimits = {
  maxConcurrentPerUser: 3,
  maxConcurrentPerProvider: 25,
  maxConcurrentPerModel: 15,
  maxDailyTokensPerUser: 500_000,
};

const MODEL_COST_PER_1K: Record<string, number> = {
  'gpt-4o': 0.005,
  'gpt-4o-mini': 0.00015,
};

/**
 * Enforces per-user, per-provider, and per-model concurrency without a global
 * application lock, plus per-user token quotas and cost tracking.
 */
export class AIConcurrencyManager {
  private readonly activeByUser = new Map<string, number>();
  private readonly activeByProvider = new Map<string, number>();
  private readonly activeByModel = new Map<string, number>();
  private readonly limits: AIConcurrencyLimits;

  constructor(
    private readonly store: SharedStore,
    limits: Partial<AIConcurrencyLimits> = {},
  ) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
  }

  private usageKey(tenantId: string, userId: string): string {
    const day = new Date().toISOString().slice(0, 10);
    return `ai-usage:${tenantId}:${userId}:${day}`;
  }

  public async getUserDailyUsage(
    tenantId: string,
    userId: string,
  ): Promise<{ totalTokens: number; totalCostUsd: number; records: UsageRecord[] }> {
    const records = (await this.store.get<UsageRecord[]>(this.usageKey(tenantId, userId))) ?? [];
    let totalTokens = 0;
    let totalCostUsd = 0;
    for (const r of records) {
      totalTokens += r.promptTokens + r.completionTokens;
      totalCostUsd += r.estimatedCostUsd;
    }
    return { totalTokens, totalCostUsd: Number(totalCostUsd.toFixed(6)), records };
  }

  public async runWithConcurrency<T>(
    params: {
      tenantId: string;
      userId: string;
      provider: string;
      model: string;
      isLocalOllama?: boolean;
      timeoutMs?: number;
    },
    fn: () => Promise<{ result: T; promptTokens?: number; completionTokens?: number }>,
  ): Promise<T> {
    const userKey = `${params.tenantId}:${params.userId}`;
    const providerKey = params.isLocalOllama ? `ollama-local:${userKey}` : params.provider;
    const modelKey = `${providerKey}:${params.model}`;

    if (!params.isLocalOllama) {
      const usage = await this.getUserDailyUsage(params.tenantId, params.userId);
      if (usage.totalTokens >= this.limits.maxDailyTokensPerUser) {
        throw new Error('Daily AI token quota exceeded for user.');
      }
    }

    const waitDeadline = Date.now() + (params.timeoutMs ?? 20_000);
    while (
      (this.activeByUser.get(userKey) ?? 0) >= this.limits.maxConcurrentPerUser ||
      (this.activeByProvider.get(providerKey) ?? 0) >= this.limits.maxConcurrentPerProvider ||
      (this.activeByModel.get(modelKey) ?? 0) >= this.limits.maxConcurrentPerModel
    ) {
      if (Date.now() >= waitDeadline) {
        throw new Error('Timed out waiting for an available AI concurrency slot.');
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }

    const userCount = this.activeByUser.get(userKey) ?? 0;
    const providerCount = this.activeByProvider.get(providerKey) ?? 0;
    const modelCount = this.activeByModel.get(modelKey) ?? 0;

    this.activeByUser.set(userKey, userCount + 1);
    this.activeByProvider.set(providerKey, providerCount + 1);
    this.activeByModel.set(modelKey, modelCount + 1);

    try {
      const timeoutMs = params.timeoutMs ?? 20_000;
      const out = await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`AI request timed out after ${timeoutMs}ms`)), timeoutMs),
        ),
      ]);

      const promptTokens = out.promptTokens ?? 0;
      const completionTokens = out.completionTokens ?? 0;
      const ratePer1k = params.isLocalOllama ? 0 : (MODEL_COST_PER_1K[params.model] ?? 0);
      const estimatedCostUsd = Number((((promptTokens + completionTokens) / 1000) * ratePer1k).toFixed(6));

      const key = this.usageKey(params.tenantId, params.userId);
      const existing = (await this.store.get<UsageRecord[]>(key)) ?? [];
      existing.push({
        tenantId: params.tenantId,
        userId: params.userId,
        provider: params.provider,
        model: params.model,
        promptTokens,
        completionTokens,
        estimatedCostUsd,
        timestamp: new Date().toISOString(),
      });
      await this.store.set(key, existing, 48 * 60 * 60 * 1000);
      return out.result;
    } finally {
      this.activeByUser.set(userKey, Math.max(0, (this.activeByUser.get(userKey) ?? 1) - 1));
      this.activeByProvider.set(
        providerKey,
        Math.max(0, (this.activeByProvider.get(providerKey) ?? 1) - 1),
      );
      this.activeByModel.set(modelKey, Math.max(0, (this.activeByModel.get(modelKey) ?? 1) - 1));
    }
  }
}
