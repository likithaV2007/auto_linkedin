import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { ProjectMediaItem } from '@dev2linkedin/shared-types';
import { DEFAULT_IGNORED_DIRS, isSafePath, isSymlink } from './security';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v']);
const LOGO_HINT_RE = /(?:logo|brand|app-icon|appicon|ic_launcher|emblem)/i;
const IGNORED_ICON_SVG_RE = /^(?:icon|favicon)\.svg$/i;
const SECRET_FILE_RE = /(?:\.env|\.pem|\.key|\.p12|\.pfx|id_rsa|credentials|secrets)/i;

export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_SIZE_BYTES = 200 * 1024 * 1024; // 200 MB

export interface MediaValidationResult {
  valid: boolean;
  mimeType?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  sha256?: string;
  error?: string;
}

function makeMediaId(filePath: string): string {
  return crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 12);
}

function detectMimeFromSignature(buf: Buffer, ext: string): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf.length >= 6 && buf.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'image/gif';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (ext === '.svg') {
    const head = buf.subarray(0, 256).toString('utf8').toLowerCase();
    if (head.includes('<svg')) return 'image/svg+xml';
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return ext === '.mov' ? 'video/quicktime' : 'video/mp4';
  }
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'video/webm';
  }
  return null;
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } | undefined {
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50) {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }
  return undefined;
}

/**
 * Validates readability, symlink safety, secret-file exclusion, size, MIME, and magic-byte signature.
 */
export async function validateMediaFile(
  filePath: string,
  expectedKind?: 'image' | 'video',
): Promise<MediaValidationResult> {
  const resolved = path.resolve(filePath);
  const baseName = path.basename(resolved);

  if (SECRET_FILE_RE.test(baseName)) {
    return { valid: false, error: `Refusing to attach sensitive file "${baseName}".` };
  }

  let lstat;
  try {
    lstat = await fs.lstat(resolved);
  } catch {
    return { valid: false, error: `File "${baseName}" is not readable or does not exist.` };
  }

  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    return { valid: false, error: `Refusing symlink or non-file "${baseName}".` };
  }

  const ext = path.extname(resolved).toLowerCase();
  const isImageExt = IMAGE_EXTS.has(ext);
  const isVideoExt = VIDEO_EXTS.has(ext);

  if (!isImageExt && !isVideoExt) {
    return { valid: false, error: `Unsupported media format "${ext || 'unknown'}".` };
  }
  if (expectedKind === 'image' && !isImageExt) {
    return { valid: false, error: `Expected an image file, got "${ext}".` };
  }
  if (expectedKind === 'video' && !isVideoExt) {
    return { valid: false, error: `Expected a video file, got "${ext}".` };
  }

  const maxBytes = isImageExt ? MAX_IMAGE_SIZE_BYTES : MAX_VIDEO_SIZE_BYTES;
  if (lstat.size === 0) {
    return { valid: false, error: `File "${baseName}" is empty.` };
  }
  if (lstat.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return { valid: false, error: `File "${baseName}" exceeds the ${maxMb} MB limit.` };
  }

  let bytes: Buffer;
  try {
    bytes = await fs.readFile(resolved);
  } catch {
    return { valid: false, error: `Unable to read file "${baseName}".` };
  }

  const mimeType = detectMimeFromSignature(bytes, ext);
  if (!mimeType) {
    return { valid: false, error: `File "${baseName}" failed magic-byte signature validation for ${ext}.` };
  }

  const dims = mimeType === 'image/png' ? parsePngDimensions(bytes) : undefined;
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

  return {
    valid: true,
    mimeType,
    sizeBytes: lstat.size,
    width: dims?.width,
    height: dims?.height,
    sha256,
  };
}

/**
 * Scans a project directory for validated logo, image, and video assets.
 */
export async function detectProjectMedia(
  projectRoot: string,
  options: { maxDepth?: number; maxItems?: number } = {},
): Promise<ProjectMediaItem[]> {
  const maxDepth = options.maxDepth ?? 5;
  const maxItems = options.maxItems ?? 24;
  const resolvedRoot = path.resolve(projectRoot);
  const items: ProjectMediaItem[] = [];
  const seenHashes = new Set<string>();

  async function walk(currentDir: string, depth: number): Promise<void> {
    if (depth > maxDepth || items.length >= maxItems) return;
    if (!isSafePath(resolvedRoot, currentDir) || (await isSymlink(currentDir))) return;

    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (items.length >= maxItems) break;

      if (entry.isDirectory()) {
        if (!DEFAULT_IGNORED_DIRS.has(entry.name)) {
          await walk(path.join(currentDir, entry.name), depth + 1);
        }
        continue;
      }

      if (!entry.isFile()) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (!IMAGE_EXTS.has(ext) && !VIDEO_EXTS.has(ext)) continue;
      if (IGNORED_ICON_SVG_RE.test(entry.name)) continue;

      const fullPath = path.join(currentDir, entry.name);
      const check = await validateMediaFile(fullPath);
      if (!check.valid || !check.sha256 || seenHashes.has(check.sha256)) {
        continue;
      }
      seenHashes.add(check.sha256);

      if (IMAGE_EXTS.has(ext)) {
        const isLogo =
          LOGO_HINT_RE.test(entry.name) ||
          LOGO_HINT_RE.test(path.basename(currentDir)) ||
          /mipmap-xxxhdpi|AppIcon\.appiconset/i.test(currentDir);
        items.push({
          id: makeMediaId(fullPath),
          name: entry.name,
          kind: isLogo ? 'logo' : 'image',
          source: 'detected',
          filePath: fullPath,
          previewUri: '',
          selected: isLogo,
        });
      } else if (VIDEO_EXTS.has(ext)) {
        items.push({
          id: makeMediaId(fullPath),
          name: entry.name,
          kind: 'video',
          source: 'detected',
          filePath: fullPath,
          previewUri: '',
          selected: false,
        });
      }
    }
  }

  await walk(resolvedRoot, 0);

  const order = { logo: 0, image: 1, video: 2 };
  items.sort((a, b) => order[a.kind] - order[b.kind]);

  // Deduplicate mobile/app launcher icon sets (e.g. AppIcon.appiconset/Icon-App-20x20, mipmap-*):
  // If a custom logo/brand image exists, drop boilerplate OS icon-set variants; otherwise keep only 1.
  const isOsIconSet = (p: string) => /AppIcon\.appiconset|mipmap-|Icon-App-/i.test(p);
  const hasCustomLogo = items.some((i) => i.kind === 'logo' && !isOsIconSet(i.filePath));
  if (hasCustomLogo) {
    return items.filter((i) => !isOsIconSet(i.filePath));
  }
  let keptOsIcon = false;
  return items.filter((i) => {
    if (!isOsIconSet(i.filePath)) return true;
    if (keptOsIcon) return false;
    keptOsIcon = true;
    return true;
  });
}

/**
 * Attempts to detect who developed the project from package.json or .git/config.
 * Returned as a suggested value only, never verified ownership.
 */
export async function detectDevelopedBy(projectRoot: string): Promise<string> {
  const resolvedRoot = path.resolve(projectRoot);

  try {
    const raw = await fs.readFile(path.join(resolvedRoot, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw) as { author?: string | { name?: string } };
    if (typeof pkg.author === 'string' && pkg.author.trim()) {
      return pkg.author.trim();
    }
    if (pkg.author && typeof pkg.author === 'object' && typeof pkg.author.name === 'string' && pkg.author.name.trim()) {
      return pkg.author.name.trim();
    }
  } catch {
    // ignore
  }

  try {
    const gitConfig = await fs.readFile(path.join(resolvedRoot, '.git', 'config'), 'utf8');
    const match = gitConfig.match(/\[user\][^[]*?\bname\s*=\s*(.+)/i);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  } catch {
    // ignore
  }

  return '';
}
