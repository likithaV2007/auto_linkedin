import type { SecurityScanResult } from './scanner';

interface CacheEntry {
  fingerprint: string;
  createdAt: number;
  result: SecurityScanResult;
}

export class SecurityScanCache {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly ttlMs = 60_000) {}

  public get(workspaceRoot: string, fingerprint: string, nowMs = Date.now()): SecurityScanResult | null {
    const entry = this.cache.get(workspaceRoot);
    if (!entry) return null;
    if (entry.fingerprint !== fingerprint || nowMs - entry.createdAt > this.ttlMs) {
      this.cache.delete(workspaceRoot);
      return null;
    }
    return entry.result;
  }

  public set(workspaceRoot: string, fingerprint: string, result: SecurityScanResult, nowMs = Date.now()): void {
    this.cache.set(workspaceRoot, { fingerprint, createdAt: nowMs, result });
  }

  public invalidate(workspaceRoot?: string): void {
    if (workspaceRoot) {
      this.cache.delete(workspaceRoot);
    } else {
      this.cache.clear();
    }
  }
}
