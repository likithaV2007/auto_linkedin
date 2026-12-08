import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export const DEFAULT_IGNORED_DIRS = new Set<string>([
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
  'bin',
  'obj',
  '.dart_tool',
  '.gradle',
  'coverage',
  '.cache',
  '.turbo',
]);

const SENSITIVE_FILE_RE = /^(\.env(\..+)?|id_rsa.*|.*\.(pem|key|p12|pfx)|secrets?\..*|credentials?\..*)$/i;

export function isSensitiveFile(fileName: string): boolean {
  return SENSITIVE_FILE_RE.test(fileName);
}

export function isSafePath(rootDir: string, targetPath: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  return (
    resolvedTarget === resolvedRoot ||
    resolvedTarget.startsWith(resolvedRoot + path.sep)
  );
}

export async function isSymlink(targetPath: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(targetPath);
    return stat.isSymbolicLink();
  } catch {
    return true;
  }
}

export async function safeReadTextFile(
  rootDir: string,
  filePath: string,
  maxBytes = 256 * 1024,
): Promise<string | null> {
  const fileName = path.basename(filePath);
  if (isSensitiveFile(fileName)) {
    return null;
  }
  if (!isSafePath(rootDir, filePath)) {
    return null;
  }
  if (await isSymlink(filePath)) {
    return null;
  }
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size > maxBytes) {
      return null;
    }
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}
