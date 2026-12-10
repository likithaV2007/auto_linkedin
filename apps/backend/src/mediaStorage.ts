import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { SharedStore } from './storage.js';

export interface StoredMediaAsset {
  assetId: string;
  tenantId: string;
  userId: string;
  projectId: string;
  jobId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256Hash: string;
  storagePath: string;
  expiresAt: number;
}

const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm']);
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

function sanitizeSegment(seg: string): string {
  const cleaned = seg.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.includes('..')) {
    throw new Error('Invalid path segment');
  }
  return cleaned;
}

/**
 * Tenant-, user-, project-, and job-isolated media storage with signed URLs,
 * size/MIME validation, path-traversal guards, and retention cleanup.
 */
export class IsolatedMediaStorage {
  private readonly rootDir: string;

  constructor(
    private readonly store: SharedStore,
    private readonly signingSecret: string,
    rootDir = path.join(os.tmpdir(), 'dev2share-isolated-media'),
  ) {
    this.rootDir = path.resolve(rootDir);
  }

  public buildRelativePath(params: {
    tenantId: string;
    userId: string;
    projectId: string;
    jobId: string;
    fileName: string;
  }): string {
    return path.posix.join(
      'tenants',
      sanitizeSegment(params.tenantId),
      'users',
      sanitizeSegment(params.userId),
      'projects',
      sanitizeSegment(params.projectId),
      'jobs',
      sanitizeSegment(params.jobId),
      sanitizeSegment(params.fileName),
    );
  }

  public async storeMedia(params: {
    tenantId: string;
    userId: string;
    projectId: string;
    jobId: string;
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
    ttlMs?: number;
  }): Promise<StoredMediaAsset> {
    if (!ALLOWED_MIME_TYPES.has(params.mimeType)) {
      throw new Error(`Unsupported media MIME type: ${params.mimeType}`);
    }
    if (params.bytes.byteLength === 0 || params.bytes.byteLength > MAX_MEDIA_BYTES) {
      throw new Error(`Media size must be between 1 byte and ${MAX_MEDIA_BYTES} bytes.`);
    }

    const assetId = crypto.randomUUID();
    const safeFileName = `${assetId}-${sanitizeSegment(params.fileName)}`;
    const relPath = this.buildRelativePath({
      tenantId: params.tenantId,
      userId: params.userId,
      projectId: params.projectId,
      jobId: params.jobId,
      fileName: safeFileName,
    });
    const absPath = path.resolve(this.rootDir, relPath);
    if (!absPath.startsWith(this.rootDir + path.sep)) {
      throw new Error('Path traversal blocked.');
    }

    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.writeFile(absPath, params.bytes);

    const sha256Hash = crypto.createHash('sha256').update(params.bytes).digest('hex');
    const ttlMs = params.ttlMs ?? 24 * 60 * 60 * 1000;
    const asset: StoredMediaAsset = {
      assetId,
      tenantId: params.tenantId,
      userId: params.userId,
      projectId: params.projectId,
      jobId: params.jobId,
      fileName: safeFileName,
      mimeType: params.mimeType,
      sizeBytes: params.bytes.byteLength,
      sha256Hash,
      storagePath: relPath,
      expiresAt: Date.now() + ttlMs,
    };

    await this.store.set(`media:${assetId}`, asset, ttlMs);
    return asset;
  }

  public async createSignedDownloadToken(
    tenantId: string,
    userId: string,
    assetId: string,
    ttlSeconds = 300,
  ): Promise<string | null> {
    const asset = await this.store.get<StoredMediaAsset>(`media:${assetId}`);
    if (!asset || asset.tenantId !== tenantId || asset.userId !== userId) {
      return null;
    }
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const payload = `${assetId}:${tenantId}:${userId}:${exp}`;
    const sig = crypto.createHmac('sha256', this.signingSecret).update(payload).digest('base64url');
    return Buffer.from(`${payload}:${sig}`).toString('base64url');
  }

  public async verifyAndReadMedia(
    signedToken: string,
    expectedTenantId: string,
    expectedUserId: string,
  ): Promise<{ asset: StoredMediaAsset; bytes: Buffer } | null> {
    let decoded = '';
    try {
      decoded = Buffer.from(signedToken, 'base64url').toString('utf8');
    } catch {
      return null;
    }
    const parts = decoded.split(':');
    if (parts.length !== 5) return null;
    const [assetId, tenantId, userId, expStr, sig] = parts;
    if (tenantId !== expectedTenantId || userId !== expectedUserId) return null;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) >= exp) return null;

    const payload = `${assetId}:${tenantId}:${userId}:${expStr}`;
    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('base64url');
    if (
      sig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))
    ) {
      return null;
    }

    const asset = await this.store.get<StoredMediaAsset>(`media:${assetId}`);
    if (!asset || asset.tenantId !== expectedTenantId || asset.userId !== expectedUserId) {
      return null;
    }
    const absPath = path.resolve(this.rootDir, asset.storagePath);
    if (!absPath.startsWith(this.rootDir + path.sep)) return null;
    const bytes = await fs.readFile(absPath);
    return { asset, bytes };
  }

  public async cleanupExpired(nowMs = Date.now()): Promise<number> {
    let removed = 0;
    const keys = await this.store.keys('media:');
    for (const k of keys) {
      const asset = await this.store.get<StoredMediaAsset>(k);
      if (asset && nowMs > asset.expiresAt) {
        const absPath = path.resolve(this.rootDir, asset.storagePath);
        await fs.rm(absPath, { force: true }).catch(() => undefined);
        await this.store.delete(k);
        removed += 1;
      }
    }
    return removed;
  }
}
