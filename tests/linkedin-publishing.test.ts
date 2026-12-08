import { describe, expect, it } from 'vitest';
import {
  IdempotencyManager,
  LinkedInImagesService,
  LinkedInPostsService,
  MemberAuthorResolver,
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
});
