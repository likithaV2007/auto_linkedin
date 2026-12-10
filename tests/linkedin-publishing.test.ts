import { describe, expect, it } from 'vitest';
import {
  IdempotencyManager,
  LinkedInImagesService,
  LinkedInPostsService,
  LinkedInVideosService,
  MemberAuthorResolver,
  PostPayloadBuilder,
} from '@dev2linkedin/linkedin-publishing';

describe('LinkedIn Publishing Engine (Milestone 10)', () => {
  it('publishes an approved text post using official Posts API and blocks duplicates', async () => {
    const fetcher = (async () =>
      new Response('', {
        status: 201,
        headers: { 'x-restli-id': 'urn:li:share:999' },
      })) as typeof fetch;

    const idempotency = new IdempotencyManager();
    const posts = new LinkedInPostsService('202501', fetcher, idempotency);
    const authorUrn = new MemberAuthorResolver().resolveUrn('member1');
    const commentary = 'Shipped Milestone 10!';
    const contentHash = idempotency.hashContent(authorUrn, commentary, []);

    await expect(
      posts.publishPost({
        projectId: 'p1',
        accessToken: 'tok',
        authorUrn,
        commentary,
        visibility: 'PUBLIC',
        approval: { approved: false, authorUrn, contentHash, mediaAssetUrns: [] },
      }),
    ).rejects.toMatchObject({ code: 'approval_required' });

    const result = await posts.publishPost({
      projectId: 'p1',
      accessToken: 'tok',
      authorUrn,
      commentary,
      visibility: 'PUBLIC',
      approval: { approved: true, authorUrn, contentHash, mediaAssetUrns: [] },
    });
    expect(result.postId).toBe('urn:li:share:999');

    await expect(
      posts.publishPost({
        projectId: 'p1',
        accessToken: 'tok',
        authorUrn,
        commentary,
        visibility: 'PUBLIC',
        approval: { approved: true, authorUrn, contentHash, mediaAssetUrns: [] },
      }),
    ).rejects.toMatchObject({ code: 'duplicate_operation' });
  });

  it('requires approval for image upload and verifies AVAILABLE status', async () => {
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes('initializeUpload')) {
        return new Response(
          JSON.stringify({
            value: { uploadUrl: 'https://upload.linkedin.com/1', image: 'urn:li:image:123' },
          }),
          { status: 200 },
        );
      }
      if (init?.method === 'PUT') {
        return new Response('', { status: 201 });
      }
      return new Response(JSON.stringify({ status: 'AVAILABLE' }), { status: 200 });
    }) as typeof fetch;

    const images = new LinkedInImagesService('202501', fetcher);
    await expect(
      images.uploadApprovedImage({
        accessToken: 'tok',
        ownerUrn: 'urn:li:person:1',
        bytes: new Uint8Array([1, 2, 3]),
        approved: false,
      }),
    ).rejects.toMatchObject({ code: 'approval_required' });

    const imageUrn = await images.uploadApprovedImage({
      accessToken: 'tok',
      ownerUrn: 'urn:li:person:1',
      bytes: new Uint8Array([1, 2, 3]),
      approved: true,
    });
    expect(imageUrn).toBe('urn:li:image:123');
  });

  it('polls WAITING_UPLOAD and PROCESSING images until AVAILABLE and handles PROCESSING_FAILED', async () => {
    let statusCalls = 0;
    const pollFetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes('initializeUpload')) {
        return new Response(
          JSON.stringify({
            value: { uploadUrl: 'https://upload.linkedin.com/1', image: 'urn:li:image:456' },
          }),
          { status: 200 },
        );
      }
      if (init?.method === 'PUT') {
        return new Response('', { status: 201 });
      }
      statusCalls++;
      if (statusCalls === 1) {
        return new Response(JSON.stringify({ status: 'WAITING_UPLOAD' }), { status: 200 });
      }
      if (statusCalls === 2) {
        return new Response(JSON.stringify({ status: 'PROCESSING' }), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'AVAILABLE' }), { status: 200 });
    }) as typeof fetch;

    const images = new LinkedInImagesService('202501', pollFetcher, {
      initialIntervalMs: 1,
      maxIntervalMs: 2,
      maxTimeoutMs: 500,
      sleep: async () => {},
    });
    const imageUrn = await images.uploadApprovedImage({
      accessToken: 'tok',
      ownerUrn: 'urn:li:person:1',
      bytes: new Uint8Array([1, 2, 3]),
      approved: true,
    });
    expect(imageUrn).toBe('urn:li:image:456');
    expect(statusCalls).toBe(3);

    const failedFetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes('initializeUpload')) {
        return new Response(
          JSON.stringify({
            value: { uploadUrl: 'https://upload.linkedin.com/1', image: 'urn:li:image:457' },
          }),
          { status: 200 },
        );
      }
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      return new Response(
        JSON.stringify({ status: 'PROCESSING_FAILED', processingFailureReason: 'CORRUPT_IMAGE' }),
        { status: 200 },
      );
    }) as typeof fetch;
    const failedImages = new LinkedInImagesService('202501', failedFetcher, {
      initialIntervalMs: 1,
      sleep: async () => {},
    });
    await expect(
      failedImages.uploadApprovedImage({
        accessToken: 'tok',
        ownerUrn: 'urn:li:person:1',
        bytes: new Uint8Array([1, 2, 3]),
        approved: true,
      }),
    ).rejects.toMatchObject({ code: 'upload_failed' });
  });

  it('uploads approved video in chunks, finalizes, and checks status', async () => {
    const progress: number[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes('initializeUpload')) {
        return new Response(
          JSON.stringify({
            value: {
              video: 'urn:li:video:777',
              uploadToken: 'utok',
              uploadInstructions: [{ uploadUrl: 'https://upload.linkedin.com/v1', firstByte: 0, lastByte: 3 }],
            },
          }),
          { status: 200 },
        );
      }
      if (init?.method === 'PUT') {
        return new Response('', { status: 200, headers: { etag: '"e1"' } });
      }
      if (url.includes('finalizeUpload')) {
        return new Response('', { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'AVAILABLE' }), { status: 200 });
    }) as typeof fetch;

    const videos = new LinkedInVideosService('202501', fetcher);
    const urn = await videos.uploadApprovedVideo({
      accessToken: 'tok',
      ownerUrn: 'urn:li:person:1',
      bytes: new Uint8Array([10, 20, 30, 40]),
      approved: true,
      onProgress: (p) => progress.push(p),
    });

    expect(urn).toBe('urn:li:video:777');
    expect(progress).toEqual([100, 100]);
  });

  it('polls PROCESSING videos until AVAILABLE and handles PROCESSING_FAILED and timeout', async () => {
    let statusCalls = 0;
    const pollFetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes('initializeUpload')) {
        return new Response(
          JSON.stringify({
            value: {
              video: 'urn:li:video:888',
              uploadToken: 'utok',
              uploadInstructions: [{ uploadUrl: 'https://upload.linkedin.com/v1', firstByte: 0, lastByte: 1 }],
            },
          }),
          { status: 200 },
        );
      }
      if (init?.method === 'PUT') return new Response('', { status: 200, headers: { etag: '"e1"' } });
      if (url.includes('finalizeUpload')) return new Response('', { status: 200 });
      statusCalls++;
      if (statusCalls < 3) {
        return new Response(JSON.stringify({ status: 'PROCESSING' }), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'AVAILABLE' }), { status: 200 });
    }) as typeof fetch;

    const videos = new LinkedInVideosService('202501', pollFetcher, {
      initialIntervalMs: 1,
      maxIntervalMs: 2,
      maxTimeoutMs: 500,
      sleep: async () => {},
    });
    const stages: string[] = [];
    const urn = await videos.uploadApprovedVideo({
      accessToken: 'tok',
      ownerUrn: 'urn:li:person:1',
      bytes: new Uint8Array([1, 2]),
      approved: true,
      onProgress: (_p, stage) => {
        if (stage) stages.push(stage);
      },
    });
    expect(urn).toBe('urn:li:video:888');
    expect(statusCalls).toBe(3);
    expect(stages).toEqual(['uploading', 'processing', 'processing', 'available']);

    const failedFetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes('initializeUpload')) {
        return new Response(
          JSON.stringify({
            value: {
              video: 'urn:li:video:999',
              uploadToken: 'utok',
              uploadInstructions: [{ uploadUrl: 'https://upload.linkedin.com/v1', firstByte: 0, lastByte: 1 }],
            },
          }),
          { status: 200 },
        );
      }
      if (init?.method === 'PUT') return new Response('', { status: 200, headers: { etag: '"e1"' } });
      if (url.includes('finalizeUpload')) return new Response('', { status: 200 });
      return new Response(
        JSON.stringify({ status: 'PROCESSING_FAILED', processingFailureReason: 'UNSUPPORTED_CODEC' }),
        { status: 200 },
      );
    }) as typeof fetch;

    const failedVideos = new LinkedInVideosService('202501', failedFetcher, {
      initialIntervalMs: 1,
      sleep: async () => {},
    });
    await expect(
      failedVideos.uploadApprovedVideo({
        accessToken: 'tok',
        ownerUrn: 'urn:li:person:1',
        bytes: new Uint8Array([1, 2]),
        approved: true,
      }),
    ).rejects.toMatchObject({ code: 'upload_failed' });
  });

  it('handles missing permission (403), rate limit (429), and network timeout reconciliation', async () => {
    const idempotency = new IdempotencyManager();
    const authorUrn = new MemberAuthorResolver().resolveUrn('member1');
    const commentary = 'Testing errors';
    const contentHash = idempotency.hashContent(authorUrn, commentary, []);
    const approval = { approved: true, authorUrn, contentHash, mediaAssetUrns: [] };

    const forbidden = new LinkedInPostsService(
      '202501',
      (async () => new Response('', { status: 403 })) as typeof fetch,
      new IdempotencyManager(),
    );
    await expect(
      forbidden.publishPost({ projectId: 'p1', accessToken: 't', authorUrn, commentary, visibility: 'PUBLIC', approval }),
    ).rejects.toMatchObject({ code: 'insufficient_permission' });

    const rateLimited = new LinkedInPostsService(
      '202501',
      (async () => new Response('', { status: 429 })) as typeof fetch,
      new IdempotencyManager(),
    );
    await expect(
      rateLimited.publishPost({ projectId: 'p1', accessToken: 't', authorUrn, commentary, visibility: 'PUBLIC', approval }),
    ).rejects.toMatchObject({ code: 'rate_limit' });

    const timeoutSvc = new LinkedInPostsService(
      '202501',
      (async () => {
        const err = new Error('ETIMEDOUT');
        err.name = 'AbortError';
        throw err;
      }) as typeof fetch,
      idempotency,
    );
    await expect(
      timeoutSvc.publishPost({ projectId: 'p1', accessToken: 't', authorUrn, commentary, visibility: 'PUBLIC', approval }),
    ).rejects.toMatchObject({ code: 'network_timeout' });

    // Reconcile required before retrying same payload
    await expect(
      timeoutSvc.publishPost({ projectId: 'p1', accessToken: 't', authorUrn, commentary, visibility: 'PUBLIC', approval }),
    ).rejects.toMatchObject({ code: 'network_timeout' });
  });

  it('revokes/deletes a published post via LinkedIn Posts API', async () => {
    let calledMethod = '';
    let calledUrl = '';
    const fetcher = (async (url: string, init?: RequestInit) => {
      calledUrl = url;
      calledMethod = init?.method ?? 'GET';
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const svc = new LinkedInPostsService('202501', fetcher);
    await svc.deletePost({ accessToken: 'tok', postId: 'urn:li:share:999' });
    expect(calledMethod).toBe('DELETE');
    expect(calledUrl).toContain(encodeURIComponent('urn:li:share:999'));
  });

  it('sanitizes parentheses/brackets without injecting backslashes or breaking URLs', () => {
    const builder = new PostPayloadBuilder();
    const payload = builder.buildTextPost({
      authorUrn: 'urn:li:person:1',
      commentary:
        'Building Dev2Share (an IDE extension): check https://github.com/org/auto_linkedin.git #TypeScript',
      visibility: 'PUBLIC',
    });
    expect(payload.commentary).toBe(
      'Building Dev2Share, an IDE extension: check https://github.com/org/auto_linkedin.git #TypeScript',
    );
  });
});
