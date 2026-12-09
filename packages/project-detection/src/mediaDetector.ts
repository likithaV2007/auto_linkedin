import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { ProjectMediaItem } from '@dev2linkedin/shared-types';
import { DEFAULT_IGNORED_DIRS, isSafePath, isSymlink } from './security';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v']);
const LOGO_HINT_RE = /(?:logo|brand|app-icon|appicon|ic_launcher|emblem)/i;
const FRAMEWORK_PLACEHOLDER_RE = /^(?:flutter|react|react-native|expo|ionic|vscode|antigravity|placeholder|default)[_-]?(?:logo|icon)?$/i;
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
  const maxDepth = options.maxDepth ?? 8;
  const maxItems = options.maxItems ?? 40;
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
        const baseNoExt = path.basename(entry.name, ext);
        const isFrameworkPlaceholder = FRAMEWORK_PLACEHOLDER_RE.test(baseNoExt);
        const isLogo =
          !isFrameworkPlaceholder &&
          (LOGO_HINT_RE.test(entry.name) ||
            LOGO_HINT_RE.test(path.basename(currentDir)) ||
            /mipmap-(?:xxxhdpi|xxhdpi|xhdpi|hdpi)|AppIcon\.appiconset/i.test(currentDir));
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

function scoreResolution(filePath: string, width?: number, height?: number): number {
  const area = (width ?? 0) * (height ?? 0);
  let hint = 0;
  if (/xxxhdpi|1024/i.test(filePath)) hint = 500_000;
  else if (/xxhdpi|512/i.test(filePath)) hint = 400_000;
  else if (/xhdpi|192/i.test(filePath)) hint = 300_000;
  else if (/hdpi|144/i.test(filePath)) hint = 200_000;
  else if (/mdpi/i.test(filePath)) hint = 100_000;
  return area + hint;
}

/**
 * Resolves the configured production application logo / launcher icon for Mobile projects
 * (Flutter, React Native, Expo, Native Android, iOS).
 * Never substitutes framework default or placeholder logos when a real logo is absent.
 */
export async function detectMobileAppLogo(projectRoot: string): Promise<ProjectMediaItem | null> {
  const resolvedRoot = path.resolve(projectRoot);
  const configuredPaths: string[] = [];

  // 1. Check Flutter pubspec.yaml launcher icon configuration
  try {
    const pubspec = await fs.readFile(path.join(resolvedRoot, 'pubspec.yaml'), 'utf8');
    const iconSection = pubspec.match(/(?:flutter_launcher_icons|flutter_icons)\s*:[\s\S]{0,600}/m);
    if (iconSection) {
      for (const m of iconSection[0].matchAll(/(?:image_path|image_path_android|image_path_ios)\s*:\s*['"]?([^\r\n'"]+)['"]?/g)) {
        if (m[1]?.trim()) configuredPaths.push(m[1].trim());
      }
    }
  } catch {
    // ignore
  }

  // 2. Check Expo / React Native app.json or app.config.json
  for (const cfgFile of ['app.json', 'app.config.json']) {
    try {
      const raw = await fs.readFile(path.join(resolvedRoot, cfgFile), 'utf8');
      const parsed = JSON.parse(raw) as {
        icon?: string;
        expo?: { icon?: string; android?: { adaptiveIcon?: { foregroundImage?: string } }; ios?: { icon?: string } };
      };
      const candidates = [
        parsed.expo?.icon,
        parsed.expo?.android?.adaptiveIcon?.foregroundImage,
        parsed.expo?.ios?.icon,
        parsed.icon,
      ];
      for (const c of candidates) {
        if (typeof c === 'string' && c.trim()) configuredPaths.push(c.trim());
      }
    } catch {
      // ignore
    }
  }

  for (const rel of configuredPaths) {
    const abs = path.resolve(resolvedRoot, rel);
    if (!isSafePath(resolvedRoot, abs)) continue;
    const baseNoExt = path.basename(abs, path.extname(abs));
    if (FRAMEWORK_PLACEHOLDER_RE.test(baseNoExt)) continue;
    const check = await validateMediaFile(abs, 'image');
    if (check.valid) {
      return {
        id: makeMediaId(abs),
        name: path.basename(abs),
        kind: 'logo',
        source: 'detected',
        filePath: abs,
        previewUri: '',
        selected: true,
        captureStatus: 'app-logo',
      };
    }
  }

  // 3. Check AndroidManifest.xml android:icon attribute (e.g. @mipmap/ic_launcher_brand)
  let manifestIconName = 'ic_launcher';
  const manifestCandidates = [
    path.join(resolvedRoot, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
    path.join(resolvedRoot, 'app', 'src', 'main', 'AndroidManifest.xml'),
    path.join(resolvedRoot, 'AndroidManifest.xml'),
  ];
  for (const mf of manifestCandidates) {
    try {
      const xml = await fs.readFile(mf, 'utf8');
      const iconMatch = xml.match(/android:icon\s*=\s*["']@(?:mipmap|drawable)\/([a-zA-Z0-9_.-]+)["']/);
      if (iconMatch?.[1]) {
        manifestIconName = iconMatch[1];
        break;
      }
    } catch {
      // ignore
    }
  }

  // 4. Scan project assets, Android mipmap/drawable, and iOS AppIcon sets for valid non-framework logos
  const media = await detectProjectMedia(resolvedRoot, { maxDepth: 8, maxItems: 60 });
  const nonFrameworkLogos: Array<{ item: ProjectMediaItem; score: number }> = [];

  for (const item of media) {
    if (item.kind !== 'logo' && item.kind !== 'image') continue;
    const baseNoExt = path.basename(item.name, path.extname(item.name));
    if (FRAMEWORK_PLACEHOLDER_RE.test(baseNoExt)) continue;

    const isConfiguredAndroidIcon =
      /mipmap-|drawable-/i.test(item.filePath) && baseNoExt === manifestIconName;
    const isIosAppIcon = /AppIcon\.appiconset/i.test(item.filePath);
    const isAssetLogo =
      /(?:^|[\\/])assets[\\/]/i.test(item.filePath) && LOGO_HINT_RE.test(item.name);
    const isRootLogo = LOGO_HINT_RE.test(item.name);

    if (!isConfiguredAndroidIcon && !isIosAppIcon && !isAssetLogo && !isRootLogo) {
      continue;
    }

    const check = await validateMediaFile(item.filePath, 'image');
    if (!check.valid) continue;

    let priority = scoreResolution(item.filePath, check.width, check.height);
    if (isAssetLogo || isRootLogo) priority += 2_000_000; // Prefer explicit project logo asset over OS template
    if (isConfiguredAndroidIcon) priority += 1_000_000;
    if (isIosAppIcon) priority += 900_000;

    nonFrameworkLogos.push({
      item: { ...item, kind: 'logo', selected: true, captureStatus: 'app-logo' },
      score: priority,
    });
  }

  if (nonFrameworkLogos.length === 0) {
    return null;
  }

  nonFrameworkLogos.sort((a, b) => b.score - a.score);
  return nonFrameworkLogos[0].item;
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
