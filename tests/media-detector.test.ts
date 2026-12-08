import { describe, expect, it, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  detectProjectMedia,
  MAX_IMAGE_SIZE_BYTES,
  validateMediaFile,
} from '@dev2linkedin/project-detection';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'd2l-media-'));
  tempDirs.push(dir);
  return dir;
}

function makeMinimalPng(width = 16, height = 16): Buffer {
  const buf = Buffer.alloc(24);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeMinimalMp4(): Buffer {
  const buf = Buffer.alloc(16);
  buf.write('ftyp', 4, 'ascii');
  buf.write('isom', 8, 'ascii');
  return buf;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Media Detection & Validation', () => {
  it('validates valid PNG images and extracts dimensions', async () => {
    const root = await makeTempDir();
    const logoPath = path.join(root, 'logo.png');
    await fs.writeFile(logoPath, makeMinimalPng(128, 64));

    const res = await validateMediaFile(logoPath, 'image');
    expect(res.valid).toBe(true);
    expect(res.mimeType).toBe('image/png');
    expect(res.width).toBe(128);
    expect(res.height).toBe(64);
  });

  it('validates valid MP4 videos and rejects unsupported/corrupt/oversized/missing/secret files', async () => {
    const root = await makeTempDir();
    const mp4Path = path.join(root, 'demo.mp4');
    await fs.writeFile(mp4Path, makeMinimalMp4());
    expect((await validateMediaFile(mp4Path, 'video')).valid).toBe(true);

    const corruptPng = path.join(root, 'bad.png');
    await fs.writeFile(corruptPng, 'not-a-png');
    expect((await validateMediaFile(corruptPng, 'image')).valid).toBe(false);

    const unsupportedVid = path.join(root, 'clip.avi');
    await fs.writeFile(unsupportedVid, 'avi');
    expect((await validateMediaFile(unsupportedVid, 'video')).valid).toBe(false);

    const envFile = path.join(root, '.env.png');
    await fs.writeFile(envFile, makeMinimalPng());
    expect((await validateMediaFile(envFile, 'image')).valid).toBe(false);

    const hugeFile = path.join(root, 'huge.png');
    const huge = Buffer.alloc(MAX_IMAGE_SIZE_BYTES + 10);
    makeMinimalPng().copy(huge, 0);
    await fs.writeFile(hugeFile, huge);
    expect((await validateMediaFile(hugeFile, 'image')).valid).toBe(false);

    expect((await validateMediaFile(path.join(root, 'missing.png'), 'image')).valid).toBe(false);
  });

  it('detects logos/images/videos and deduplicates identical assets', async () => {
    const root = await makeTempDir();
    const png = makeMinimalPng();
    await fs.writeFile(path.join(root, 'logo.png'), png);
    await fs.writeFile(path.join(root, 'logo-copy.png'), png);
    await fs.writeFile(path.join(root, 'demo.mp4'), makeMinimalMp4());

    const detected = await detectProjectMedia(root);
    expect(detected).toHaveLength(2);
    expect(detected[0].kind).toBe('logo');
    expect(detected[1].kind).toBe('video');
  });
});
