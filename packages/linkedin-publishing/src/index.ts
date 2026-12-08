import * as crypto from 'node:crypto';
import type { PublishingHistoryRecord } from '@dev2linkedin/shared-types';

export interface PublishingApproval {
  approved: boolean;
  authorUrn: string;
  contentHash: string;
  mediaAssetUrns: string[];
}

export class LinkedInPublishError extends Error {
  constructor(
    public readonly code:
      | 'unauthorized'
      | 'insufficient_permission'
      | 'expired_token'
      | 'rate_limit'
      | 'invalid_payload'
      | 'invalid_media'
      | 'upload_failed'
      | 'media_processing_delay'
      | 'network_timeout'
      | 'duplicate_operation'
      | 'api_version_sunset'
      | 'approval_required',
    message: string,
  ) {
    super(message);
    this.name = 'LinkedInPublishError';
  }
}

export class LinkedInResponseMapper {
  public mapHttpError(status: number, context: string): LinkedInPublishError {
    if (status === 401) return new LinkedInPublishError('unauthorized', `${context}: Unauthorized or expired token.`);
    if (status === 403) return new LinkedInPublishError('insufficient_permission', `${context}: Missing w_member_social permission.`);
    if (status === 429) return new LinkedInPublishError('rate_limit', `${context}: LinkedIn rate limit exceeded.`);
    if (status === 426) return new LinkedInPublishError('api_version_sunset', `${context}: LinkedIn API version sunset.`);
    if (status === 400 || status === 422) return new LinkedInPublishError('invalid_payload', `${context}: Invalid payload (HTTP ${status}).`);
    return new LinkedInPublishError('upload_failed', `${context}: HTTP ${status}.`);
  }
}

export class MemberAuthorResolver {
  public resolveUrn(sub: string): string {
    if (!sub || sub.trim().length === 0) {
      throw new LinkedInPublishError('unauthorized', 'Cannot resolve member URN without authenticated member sub.');
    }
    return sub.startsWith('urn:li:person:') ? sub : `urn:li:person:${sub}`;
  }
}

export class PostPayloadBuilder {
  public buildTextPost(params: {
    authorUrn: string;
    commentary: string;
    visibility: 'PUBLIC' | 'CONNECTIONS';
    mediaUrn?: string;
    mediaTitle?: string;
  }): Record<string, unknown> {
    if (!params.commentary || params.commentary.trim().length === 0) {
      throw new LinkedInPublishError('invalid_payload', 'Post commentary cannot be empty.');
    }

    const base: Record<string, unknown> = {
      author: params.authorUrn,
      commentary: params.commentary,
      visibility: params.visibility,
      distribution: {
        feedDistribution: 'MAIN_FEED',
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    };

    if (params.mediaUrn) {
      base.content = {
        media: {
          id: params.mediaUrn,
          ...(params.mediaTitle ? { title: params.mediaTitle } : {}),
        },
      };
    }

    return base;
  }
}

export class IdempotencyManager {
  private readonly completed = new Map<string, string>();

  public hashContent(authorUrn: string, commentary: string, mediaUrns: string[]): string {
    return crypto
      .createHash('sha256')
      .update(`${authorUrn}:${commentary}:${mediaUrns.join(',')}`)
      .digest('hex');
  }

  public checkOrThrow(key: string): void {
    if (this.completed.has(key)) {
      throw new LinkedInPublishError('duplicate_operation', 'This exact post has already been published.');
    }
  }

  public markCompleted(key: string, postId: string): void {
    this.completed.set(key, postId);
  }
}

export class PublishingStateManager {
  private state: 'idle' | 'uploading-media' | 'publishing' | 'published' | 'failed' = 'idle';

  public setState(next: 'idle' | 'uploading-media' | 'publishing' | 'published' | 'failed'): void {
    this.state = next;
  }

  public getState(): string {
    return this.state;
  }
}

export class RetryManager {
  public async retryIdempotent<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i <= maxRetries; i++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        if (i === maxRetries) throw err;
      }
    }
    throw lastErr;
  }
}

export class PublishingHistory {
  private readonly records: PublishingHistoryRecord[] = [];

  public add(record: PublishingHistoryRecord): void {
    this.records.unshift(record);
  }

  public list(): PublishingHistoryRecord[] {
    return [...this.records];
  }
}

export class ImageUploadInitializer {
  private readonly mapper = new LinkedInResponseMapper();

  constructor(
    private readonly apiVersion = '202501',
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  public async initialize(accessToken: string, ownerUrn: string): Promise<{ uploadUrl: string; imageUrn: string }> {
    const res = await this.fetcher('https://api.linkedin.com/rest/images?action=initializeUpload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'LinkedIn-Version': this.apiVersion,
        'X-Restli-Protocol-Version': '2.0.0',
      },
      body: JSON.stringify({ initializeUploadRequest: { owner: ownerUrn } }),
    });

    if (!res.ok) throw this.mapper.mapHttpError(res.status, 'Image upload initialization failed');

    const data = (await res.json()) as { value?: { uploadUrl?: string; image?: string } };
    if (!data.value?.uploadUrl || !data.value?.image) {
      throw new LinkedInPublishError('upload_failed', 'LinkedIn initializeUpload response missing uploadUrl or image URN.');
    }
    return { uploadUrl: data.value.uploadUrl, imageUrn: data.value.image };
  }
}

export class ImageBinaryUploader {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  public async upload(uploadUrl: string, bytes: Uint8Array, contentType = 'image/png'): Promise<void> {
    if (bytes.byteLength === 0) {
      throw new LinkedInPublishError('invalid_media', 'Image payload is empty.');
    }
    const res = await this.fetcher(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: Buffer.from(bytes),
    });
    if (!res.ok) {
      throw new LinkedInPublishError('upload_failed', `Image binary upload failed (HTTP ${res.status}).`);
    }
  }
}

export class MediaProcessingStatusChecker {
  private readonly mapper = new LinkedInResponseMapper();

  constructor(
    private readonly apiVersion = '202501',
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  public async verifyReady(accessToken: string, imageUrn: string): Promise<void> {
    const url = `https://api.linkedin.com/rest/images/${encodeURIComponent(imageUrn)}`;
    const res = await this.fetcher(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'LinkedIn-Version': this.apiVersion,
        'X-Restli-Protocol-Version': '2.0.0',
      },
    });
    if (!res.ok) throw this.mapper.mapHttpError(res.status, 'Media status check failed');
    const data = (await res.json()) as { status?: string };
    if (data.status !== 'AVAILABLE') {
      throw new LinkedInPublishError('media_processing_delay', `Media status is ${data.status ?? 'UNKNOWN'}.`);
    }
  }
}

export class LinkedInImagesService {
  private readonly initializer: ImageUploadInitializer;
  private readonly uploader: ImageBinaryUploader;
  private readonly checker: MediaProcessingStatusChecker;

  constructor(apiVersion = '202501', fetcher: typeof fetch = fetch) {
    this.initializer = new ImageUploadInitializer(apiVersion, fetcher);
    this.uploader = new ImageBinaryUploader(fetcher);
    this.checker = new MediaProcessingStatusChecker(apiVersion, fetcher);
  }

  public async uploadApprovedImage(params: {
    accessToken: string;
    ownerUrn: string;
    bytes: Uint8Array;
    approved: boolean;
  }): Promise<string> {
    if (!params.approved) {
      throw new LinkedInPublishError('approval_required', 'Explicit approval is required for LinkedIn image upload.');
    }
    const { uploadUrl, imageUrn } = await this.initializer.initialize(params.accessToken, params.ownerUrn);
    await this.uploader.upload(uploadUrl, params.bytes);
    await this.checker.verifyReady(params.accessToken, imageUrn);
    return imageUrn;
  }
}

export class LinkedInPostsService {
  private readonly mapper = new LinkedInResponseMapper();
  private readonly payloadBuilder = new PostPayloadBuilder();

  constructor(
    private readonly apiVersion = '202501',
    private readonly fetcher: typeof fetch = fetch,
    private readonly idempotency = new IdempotencyManager(),
    private readonly stateMgr = new PublishingStateManager(),
    private readonly history = new PublishingHistory(),
  ) {}

  public async publishPost(params: {
    projectId: string;
    accessToken: string;
    authorUrn: string;
    commentary: string;
    visibility: 'PUBLIC' | 'CONNECTIONS';
    mediaUrn?: string;
    approval: PublishingApproval;
  }): Promise<{ postId: string }> {
    const mediaUrns = params.mediaUrn ? [params.mediaUrn] : [];
    const contentHash = this.idempotency.hashContent(params.authorUrn, params.commentary, mediaUrns);

    if (
      !params.approval.approved ||
      params.approval.authorUrn !== params.authorUrn ||
      params.approval.contentHash !== contentHash ||
      JSON.stringify(params.approval.mediaAssetUrns) !== JSON.stringify(mediaUrns)
    ) {
      throw new LinkedInPublishError(
        'approval_required',
        'Valid approval bound to exact content, media, and member URN is required.',
      );
    }

    this.idempotency.checkOrThrow(contentHash);
    this.stateMgr.setState('publishing');

    const payload = this.payloadBuilder.buildTextPost({
      authorUrn: params.authorUrn,
      commentary: params.commentary,
      visibility: params.visibility,
      mediaUrn: params.mediaUrn,
    });

    try {
      const res = await this.fetcher('https://api.linkedin.com/rest/posts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
          'LinkedIn-Version': this.apiVersion,
          'X-Restli-Protocol-Version': '2.0.0',
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        throw this.mapper.mapHttpError(res.status, 'LinkedIn post publication failed');
      }

      const postId = res.headers.get('x-restli-id') ?? `urn:li:share:${crypto.randomUUID()}`;
      this.idempotency.markCompleted(contentHash, postId);
      this.stateMgr.setState('published');
      this.history.add({
        id: crypto.randomUUID(),
        projectId: params.projectId,
        destination: 'linkedin',
        status: 'success',
        publicationId: postId,
        timestamp: new Date().toISOString(),
      });
      return { postId };
    } catch (err) {
      this.stateMgr.setState('failed');
      this.history.add({
        id: crypto.randomUUID(),
        projectId: params.projectId,
        destination: 'linkedin',
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : String(err),
        timestamp: new Date().toISOString(),
      });
      throw err;
    }
  }
}
