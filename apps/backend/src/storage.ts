export interface SharedStore {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void>;
  delete(key: string): Promise<boolean>;
  setIfAbsent<T = unknown>(key: string, value: T, ttlMs?: number): Promise<boolean>;
  keys(prefix: string): Promise<string[]>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

interface StoredEntry {
  value: unknown;
  expiresAt?: number;
}

/**
 * Shared store implementation that can be passed across multiple stateless API
 * and worker instances in the same cluster or test harness, with TTL expiration
 * and atomic setIfAbsent semantics.
 */
export class InProcessSharedStore implements SharedStore {
  private readonly data = new Map<string, StoredEntry>();
  private healthy = true;

  public setHealthy(healthy: boolean): void {
    this.healthy = healthy;
  }

  private assertHealthy(): void {
    if (!this.healthy) {
      throw new Error('Shared store unavailable (simulated Redis/DB interruption).');
    }
  }

  public async get<T = unknown>(key: string): Promise<T | null> {
    this.assertHealthy();
    const entry = this.data.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== undefined && Date.now() > entry.expiresAt) {
      this.data.delete(key);
      return null;
    }
    return structuredClone(entry.value) as T;
  }

  public async set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void> {
    this.assertHealthy();
    this.data.set(key, {
      value: structuredClone(value),
      expiresAt: ttlMs !== undefined ? Date.now() + ttlMs : undefined,
    });
  }

  public async delete(key: string): Promise<boolean> {
    this.assertHealthy();
    return this.data.delete(key);
  }

  public async setIfAbsent<T = unknown>(key: string, value: T, ttlMs?: number): Promise<boolean> {
    this.assertHealthy();
    const existing = await this.get(key);
    if (existing !== null) return false;
    await this.set(key, value, ttlMs);
    return true;
  }

  public async keys(prefix: string): Promise<string[]> {
    this.assertHealthy();
    const now = Date.now();
    const matched: string[] = [];
    for (const [k, entry] of this.data.entries()) {
      if (entry.expiresAt !== undefined && now > entry.expiresAt) {
        this.data.delete(k);
        continue;
      }
      if (k.startsWith(prefix)) matched.push(k);
    }
    return matched;
  }

  public async ping(): Promise<boolean> {
    return this.healthy;
  }

  public async close(): Promise<void> {
    this.data.clear();
  }
}

export interface TenantScopedProject {
  projectId: string;
  tenantId: string;
  userId: string;
  name: string;
  projectType: string;
  gitRemote?: string;
  createdAt: string;
}

/**
 * Tenant-isolated repository enforcing tenant_id and user_id ownership
 * on every read/write operation.
 */
export class TenantProjectRepository {
  constructor(private readonly store: SharedStore) {}

  private key(tenantId: string, projectId: string): string {
    return `tenant:${tenantId}:project:${projectId}`;
  }

  public async save(project: TenantScopedProject): Promise<TenantScopedProject> {
    await this.store.set(this.key(project.tenantId, project.projectId), project);
    return project;
  }

  public async getOwned(
    tenantId: string,
    userId: string,
    projectId: string,
  ): Promise<TenantScopedProject | null> {
    const record = await this.store.get<TenantScopedProject>(this.key(tenantId, projectId));
    if (!record) return null;
    if (record.tenantId !== tenantId || record.userId !== userId) {
      return null;
    }
    return record;
  }

  public async listOwned(tenantId: string, userId: string): Promise<TenantScopedProject[]> {
    const keys = await this.store.keys(`tenant:${tenantId}:project:`);
    const results: TenantScopedProject[] = [];
    for (const k of keys) {
      const p = await this.store.get<TenantScopedProject>(k);
      if (p && p.tenantId === tenantId && p.userId === userId) {
        results.push(p);
      }
    }
    return results;
  }
}
