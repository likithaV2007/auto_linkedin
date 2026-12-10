import * as crypto from 'node:crypto';
import type { PublishingHistoryRecord } from '@dev2linkedin/shared-types';

export const DEFAULT_LINKEDIN_API_VERSION = '202610';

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
      | 'approval_required'
      | 'cancelled',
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
  /**
   * LinkedIn Posts API uses "Little Text" formatting in `commentary`, where
   * unescaped `( ) [ ] { } < >` can cause LinkedIn to truncate the post mid-sentence.
   * Converting parentheses/brackets to natural punctuation avoids truncation without
   * introducing literal backslashes. URLs and `#hashtags` are preserved intact.
   */
  public sanitizeCommentary(text: string): string {
    return text
      .split(/(https?:\/\/[^\s]+)/g)
      .map((part, idx) => {
        if (idx % 2 === 1) return part;
        return part
          .replace(/\s*\(([^)]*)\)/g, (_, inner: string) => (inner.trim() ? `, ${inner.trim()}` : ''))
          .replace(/[()[\]{}<>]/g, '');
      })
      .join('');
  }

  public buildTextPost(params: {
    authorUrn: string;
    commentary: string;
    visibility: 'PUBLIC' | 'CONNECTIONS';
    mediaUrn?: string;
    mediaUrns?: string[];
    mediaTitle?: string;
  }): Record<string, unknown> {
    if (!params.commentary || params.commentary.trim().length === 0) {
      throw new LinkedInPublishError('invalid_payload', 'Post commentary cannot be empty.');
    }

    const base: Record<string, unknown> = {
      author: params.authorUrn,
      commentary: this.sanitizeCommentary(params.commentary),
      visibility: params.visibility,
      distribution: {
        feedDistribution: 'MAIN_FEED',
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    };

    const multiUrns = params.mediaUrns?.filter(Boolean) ?? [];
    if (multiUrns.length > 1) {
      base.content = {
        multiImage: {
          images: multiUrns.map((id) => ({ id })),
        },
      };
    } else {
      const singleUrn = params.mediaUrn ?? multiUrns[0];
      if (singleUrn) {
        base.content = {
          media: {
            id: singleUrn,
            ...(params.mediaTitle ? { title: params.mediaTitle } : {}),
          },
        };
      }
    }

    return base;
  }
}

export class IdempotencyManager {
  private readonly completed = new Map<string, string>();
  private readonly pendingTimeout = new Set<string>();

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
    if (this.pendingTimeout.has(key)) {
      throw new LinkedInPublishError(
        'network_timeout',
        'Previous submission timed out. Reconcile your LinkedIn feed before retrying to avoid duplicate posts.',
      );
    }
  }

  public markPendingTimeout(key: string): void {
    this.pendingTimeout.add(key);
  }

  public clearPendingTimeout(key: string): void {
    this.pendingTimeout.delete(key);
  }

  public markCompleted(key: string, postId: string): void {
    this.pendingTimeout.delete(key);
    this.completed.set(key, postId);
  }
}

export class PublishingStateManager {
  private state: 'idle' | 'uploading-media' | 'processing-media' | 'publishing' | 'published' | 'failed' | 'cancelled' = 'idle';

  public setState(next: 'idle' | 'uploading-media' | 'processing-media' | 'publishing' | 'published' | 'failed' | 'cancelled'): void {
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
        if (err instanceof LinkedInPublishError && err.code === 'cancelled') {
          throw err;
        }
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
    private readonly apiVersion = DEFAULT_LINKEDIN_API_VERSION,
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

export interface MediaPollOptions {
  initialIntervalMs?: number;
  maxIntervalMs?: number;
  maxTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class MediaProcessingStatusChecker {
  private readonly mapper = new LinkedInResponseMapper();

  constructor(
    private readonly apiVersion = DEFAULT_LINKEDIN_API_VERSION,
    private readonly fetcher: typeof fetch = fetch,
    private readonly pollOptions: MediaPollOptions = {},
  ) {}

  public async verifyReady(accessToken: string, imageUrn: string): Promise<void> {
    const url = `https://api.linkedin.com/rest/images/${encodeURIComponent(imageUrn)}`;
    const initialIntervalMs = this.pollOptions.initialIntervalMs ?? 1000;
    const maxIntervalMs = this.pollOptions.maxIntervalMs ?? 5000;
    const maxTimeoutMs = this.pollOptions.maxTimeoutMs ?? 45000;
    const sleep =
      this.pollOptions.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

    const startMs = Date.now();
    let delayMs = initialIntervalMs;

    while (true) {
      const res = await this.fetcher(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'LinkedIn-Version': this.apiVersion,
          'X-Restli-Protocol-Version': '2.0.0',
        },
      });
      if (res.status >= 500) {
        if (Date.now() - startMs + delayMs > maxTimeoutMs) {
          throw this.mapper.mapHttpError(res.status, 'Media status check failed');
        }
        await sleep(delayMs);
        delayMs = Math.min(maxIntervalMs, delayMs * 2);
        continue;
      }
      if (!res.ok) throw this.mapper.mapHttpError(res.status, 'Media status check failed');
      const data = (await res.json()) as { status?: string; processingFailureReason?: string };
      if (data.status === 'AVAILABLE') {
        return;
      }
      if (data.status === 'PROCESSING_FAILED') {
        const reason = data.processingFailureReason ? ` (${data.processingFailureReason})` : '';
        throw new LinkedInPublishError('upload_failed', `LinkedIn failed to process the uploaded image${reason}.`);
      }
      if (data.status !== 'WAITING_UPLOAD' && data.status !== 'PROCESSING') {
        throw new LinkedInPublishError('media_processing_delay', `Media status is ${data.status ?? 'UNKNOWN'}.`);
      }
      if (Date.now() - startMs + delayMs > maxTimeoutMs) {
        throw new LinkedInPublishError(
          'media_processing_delay',
          `Timed out waiting for LinkedIn image processing (last status: ${data.status}).`,
        );
      }
      await sleep(delayMs);
      delayMs = Math.min(maxIntervalMs, delayMs * 2);
    }
  }
}

export class LinkedInImagesService {
  private readonly initializer: ImageUploadInitializer;
  private readonly uploader: ImageBinaryUploader;
  private readonly checker: MediaProcessingStatusChecker;

  constructor(
    apiVersion = DEFAULT_LINKEDIN_API_VERSION,
    fetcher: typeof fetch = fetch,
    pollOptions: MediaPollOptions = {},
  ) {
    this.initializer = new ImageUploadInitializer(apiVersion, fetcher);
    this.uploader = new ImageBinaryUploader(fetcher);
    this.checker = new MediaProcessingStatusChecker(apiVersion, fetcher, pollOptions);
  }

  public async uploadApprovedImage(params: {
    accessToken: string;
    ownerUrn: string;
    bytes: Uint8Array;
    contentType?: string;
    approved: boolean;
  }): Promise<string> {
    if (!params.approved) {
      throw new LinkedInPublishError('approval_required', 'Explicit approval is required for LinkedIn image upload.');
    }
    const { uploadUrl, imageUrn } = await this.initializer.initialize(params.accessToken, params.ownerUrn);
    await this.uploader.upload(uploadUrl, params.bytes, params.contentType ?? 'image/png');
    await this.checker.verifyReady(params.accessToken, imageUrn);
    return imageUrn;
  }
}

export interface VideoUploadInstruction {
  uploadUrl: string;
  firstByte: number;
  lastByte: number;
}

export class LinkedInVideosService {
  private readonly mapper = new LinkedInResponseMapper();
  private readonly retry = new RetryManager();

  constructor(
    private readonly apiVersion = DEFAULT_LINKEDIN_API_VERSION,
    private readonly fetcher: typeof fetch = fetch,
    private readonly pollOptions: {
      initialIntervalMs?: number;
      maxIntervalMs?: number;
      maxTimeoutMs?: number;
      sleep?: (ms: number) => Promise<void>;
    } = {},
  ) {}

  public async uploadApprovedVideo(params: {
    accessToken: string;
    ownerUrn: string;
    bytes: Uint8Array;
    approved: boolean;
    onProgress?: (percent: number, stage?: 'uploading' | 'processing' | 'available') => void;
    signal?: AbortSignal;
  }): Promise<string> {
    if (!params.approved) {
      throw new LinkedInPublishError('approval_required', 'Explicit approval is required for LinkedIn video upload.');
    }
    if (params.bytes.byteLength === 0) {
      throw new LinkedInPublishError('invalid_media', 'Video payload is empty.');
    }
    if (params.signal?.aborted) {
      throw new LinkedInPublishError('cancelled', 'Video upload cancelled by user.');
    }

    const initRes = await this.fetcher('https://api.linkedin.com/rest/videos?action=initializeUpload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
        'LinkedIn-Version': this.apiVersion,
        'X-Restli-Protocol-Version': '2.0.0',
      },
      body: JSON.stringify({
        initializeUploadRequest: {
          owner: params.ownerUrn,
          fileSizeBytes: params.bytes.byteLength,
          uploadCaptions: false,
          uploadThumbnail: false,
        },
      }),
      signal: params.signal,
    });

    if (!initRes.ok) {
      throw this.mapper.mapHttpError(initRes.status, 'Video upload initialization failed');
    }

    const initData = (await initRes.json()) as {
      value?: {
        video?: string;
        uploadToken?: string;
        uploadInstructions?: VideoUploadInstruction[];
      };
    };

    const videoUrn = initData.value?.video;
    const uploadToken = initData.value?.uploadToken ?? '';
    const instructions = initData.value?.uploadInstructions ?? [];

    if (!videoUrn || instructions.length === 0) {
      throw new LinkedInPublishError('upload_failed', 'LinkedIn video initializeUpload response missing video URN or uploadInstructions.');
    }

    const uploadedPartIds: string[] = [];
    for (let i = 0; i < instructions.length; i++) {
      if (params.signal?.aborted) {
        throw new LinkedInPublishError('cancelled', 'Video upload cancelled by user.');
      }
      const inst = instructions[i];
      const chunk = params.bytes.subarray(inst.firstByte, inst.lastByte + 1);
      const etag = await this.retry.retryIdempotent(async () => {
        const putRes = await this.fetcher(inst.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: Buffer.from(chunk),
          signal: params.signal,
        });
        if (!putRes.ok) {
          throw new LinkedInPublishError('upload_failed', `Video chunk upload failed (HTTP ${putRes.status}).`);
        }
        return putRes.headers.get('etag') ?? `"part-${i + 1}"`;
      });
      uploadedPartIds.push(etag);
      params.onProgress?.(Math.round(((i + 1) / instructions.length) * 100), 'uploading');
    }

    const finRes = await this.fetcher('https://api.linkedin.com/rest/videos?action=finalizeUpload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
        'LinkedIn-Version': this.apiVersion,
        'X-Restli-Protocol-Version': '2.0.0',
      },
      body: JSON.stringify({
        finalizeUploadRequest: {
          video: videoUrn,
          uploadToken,
          uploadedPartIds,
        },
      }),
      signal: params.signal,
    });

    if (!finRes.ok) {
      throw this.mapper.mapHttpError(finRes.status, 'Video upload finalization failed');
    }

    await this.waitUntilAvailable(params.accessToken, videoUrn, params.onProgress, params.signal);
    return videoUrn;
  }

  private async waitUntilAvailable(
    accessToken: string,
    videoUrn: string,
    onProgress?: (percent: number, stage?: 'uploading' | 'processing' | 'available') => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const initialMs = this.pollOptions.initialIntervalMs ?? 2000;
    const maxIntervalMs = this.pollOptions.maxIntervalMs ?? 10000;
    const maxTimeoutMs = this.pollOptions.maxTimeoutMs ?? 120_000;
    const sleep =
      this.pollOptions.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

    const startMs = Date.now();
    let delayMs = initialMs;

    while (true) {
      if (signal?.aborted) {
        throw new LinkedInPublishError('cancelled', 'Video processing cancelled by user.');
      }

      const statusRes = await this.fetcher(
        `https://api.linkedin.com/rest/videos/${encodeURIComponent(videoUrn)}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'LinkedIn-Version': this.apiVersion,
            'X-Restli-Protocol-Version': '2.0.0',
          },
          signal,
        },
      );

      if (statusRes.status === 429) {
        const retryAfterSec = Number(statusRes.headers.get('retry-after') ?? '0');
        const waitMs = retryAfterSec > 0 ? retryAfterSec * 1000 : delayMs;
        if (Date.now() - startMs + waitMs > maxTimeoutMs) {
          throw new LinkedInPublishError('rate_limit', 'Rate limited while waiting for video processing.');
        }
        await sleep(waitMs);
        continue;
      }

      if (statusRes.status >= 500) {
        if (Date.now() - startMs + delayMs > maxTimeoutMs) {
          throw this.mapper.mapHttpError(statusRes.status, 'Video status check failed');
        }
        await sleep(delayMs);
        delayMs = Math.min(maxIntervalMs, delayMs * 2);
        continue;
      }

      if (!statusRes.ok) {
        throw this.mapper.mapHttpError(statusRes.status, 'Video status check failed');
      }

      const statusData = (await statusRes.json()) as {
        status?: string;
        processingFailureReason?: string;
      };

      if (statusData.status === 'AVAILABLE') {
        onProgress?.(100, 'available');
        return;
      }

      if (statusData.status === 'PROCESSING_FAILED') {
        const reason = statusData.processingFailureReason
          ? ` (${statusData.processingFailureReason})`
          : '';
        throw new LinkedInPublishError('upload_failed', `LinkedIn failed to process the uploaded video${reason}.`);
      }

      if (statusData.status !== 'PROCESSING' && statusData.status !== 'WAITING_UPLOAD') {
        throw new LinkedInPublishError(
          'media_processing_delay',
          `Unexpected video status "${statusData.status ?? 'UNKNOWN'}".`,
        );
      }

      onProgress?.(50, 'processing');
      if (Date.now() - startMs + delayMs > maxTimeoutMs) {
        throw new LinkedInPublishError(
          'media_processing_delay',
          'Timed out waiting for LinkedIn video processing to become AVAILABLE.',
        );
      }
      await sleep(delayMs);
      delayMs = Math.min(maxIntervalMs, delayMs * 2);
    }
  }
}

export class LinkedInPostsService {
  private readonly mapper = new LinkedInResponseMapper();
  private readonly payloadBuilder = new PostPayloadBuilder();

  constructor(
    private readonly apiVersion = DEFAULT_LINKEDIN_API_VERSION,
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
    mediaUrns?: string[];
    mediaTitle?: string;
    approval: PublishingApproval;
  }): Promise<{ postId: string }> {
    const mediaUrns = params.mediaUrns && params.mediaUrns.length > 0
      ? params.mediaUrns
      : params.mediaUrn
        ? [params.mediaUrn]
        : [];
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
      mediaUrns: params.mediaUrns,
      mediaTitle: params.mediaTitle,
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

      const postId = res.headers.get('x-restli-id') ?? res.headers.get('location');
      if (!postId || postId.trim().length === 0) {
        throw new LinkedInPublishError(
          'upload_failed',
          'LinkedIn did not return a confirmed post identifier (x-restli-id).',
        );
      }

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
      const isTimeout =
        err instanceof Error &&
        (err.name === 'AbortError' || /timeout|ETIMEDOUT|ECONNRESET/i.test(err.message));
      if (isTimeout) {
        this.idempotency.markPendingTimeout(contentHash);
        const timeoutErr = new LinkedInPublishError(
          'network_timeout',
          'LinkedIn request timed out after submission. Check your LinkedIn feed before retrying.',
        );
        this.stateMgr.setState('failed');
        this.history.add({
          id: crypto.randomUUID(),
          projectId: params.projectId,
          destination: 'linkedin',
          status: 'failed',
          errorMessage: timeoutErr.message,
          timestamp: new Date().toISOString(),
        });
        throw timeoutErr;
      }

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

  public async deletePost(params: { accessToken: string; postId: string }): Promise<void> {
    if (!params.postId || params.postId.trim().length === 0) {
      throw new LinkedInPublishError('invalid_payload', 'Post identifier is required to revoke a post.');
    }

    const url = `https://api.linkedin.com/rest/posts/${encodeURIComponent(params.postId)}`;
    const res = await this.fetcher(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'LinkedIn-Version': this.apiVersion,
        'X-Restli-Protocol-Version': '2.0.0',
      },
    });

    if (!res.ok) {
      throw this.mapper.mapHttpError(res.status, 'LinkedIn post deletion failed');
    }
  }
}
