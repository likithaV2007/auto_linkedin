import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export const DEFAULT_EXCLUDED_DIRS = new Set<string>([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'target',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  'vendor',
  'coverage',
  '.vscode-test',
]);

const BINARY_EXTENSIONS = new Set<string>([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip',
  '.tar', '.gz', '.vsix', '.exe', '.dll', '.so', '.dylib', '.wasm',
  '.woff', '.woff2', '.ttf', '.eot', '.mp4', '.mp3', '.mov', '.bin',
]);

export function normalizePosixPath(inputPath: string): string {
  return inputPath.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isSafeSubpath(rootDir: string, targetPath: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep);
}

export function isBinaryExtension(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

export function isBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 512);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export class FileExclusionManager {
  private readonly patterns: string[] = [];

  constructor(patterns: string[] = []) {
    this.patterns = patterns
      .map((p) => normalizePosixPath(p.trim()))
      .filter((p) => p.length > 0 && !p.startsWith('#'));
  }

  public static async fromWorkspace(workspaceRoot: string): Promise<FileExclusionManager> {
    const patterns: string[] = [];
    for (const ignoreFile of ['.dev2linkedinignore', '.gitignore']) {
      try {
        const full = path.join(workspaceRoot, ignoreFile);
        if (!isSafeSubpath(workspaceRoot, full)) continue;
        const stat = await fs.lstat(full);
        if (stat.isSymbolicLink() || !stat.isFile()) continue;
        const content = await fs.readFile(full, 'utf8');
        patterns.push(...content.split(/\r?\n/));
      } catch {
        // Ignore missing ignore files
      }
    }
    return new FileExclusionManager(patterns);
  }

  public isDirectoryExcluded(dirName: string, relPosixPath: string): boolean {
    if (DEFAULT_EXCLUDED_DIRS.has(dirName)) return true;
    return this.matchesPattern(relPosixPath, true);
  }

  public isFileExcluded(relPosixPath: string): boolean {
    const normalized = normalizePosixPath(relPosixPath);
    if (isBinaryExtension(normalized)) return true;
    return this.matchesPattern(normalized, false);
  }

  private matchesPattern(relPosixPath: string, isDir: boolean): boolean {
    const normalized = normalizePosixPath(relPosixPath);
    const base = path.posix.basename(normalized);

    for (const raw of this.patterns) {
      if (raw.startsWith('!')) continue;
      const pat = raw.endsWith('/') ? raw.slice(0, -1) : raw;
      if (raw.endsWith('/') && !isDir && !normalized.startsWith(`${pat}/`)) {
        continue;
      }
      if (pat === normalized || pat === base) return true;
      if (pat.startsWith('*.') && base.endsWith(pat.slice(1))) return true;
      if (normalized.startsWith(`${pat}/`)) return true;
    }
    return false;
  }
}
