import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isSafePath, isSymlink } from './security';

export interface GitMetadata {
  branch: string | null;
  remote: string | null;
}

function sanitizeRemoteUrl(rawUrl: string): string {
  try {
    if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
      const parsed = new URL(rawUrl);
      parsed.username = '';
      parsed.password = '';
      return parsed.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

export async function detectGitMetadata(projectRoot: string): Promise<GitMetadata> {
  const gitDir = path.join(projectRoot, '.git');
  if (!isSafePath(projectRoot, gitDir) || (await isSymlink(gitDir))) {
    return { branch: null, remote: null };
  }

  let branch: string | null = null;
  let remote: string | null = null;

  try {
    const headPath = path.join(gitDir, 'HEAD');
    const headContent = (await fs.readFile(headPath, 'utf8')).trim();
    if (headContent.startsWith('ref: refs/heads/')) {
      branch = headContent.slice('ref: refs/heads/'.length).trim();
    } else if (headContent.length > 0) {
      branch = headContent.slice(0, 7);
    }
  } catch {
    // No .git/HEAD
  }

  try {
    const configPath = path.join(gitDir, 'config');
    const configContent = await fs.readFile(configPath, 'utf8');
    const originMatch = configContent.match(/\[remote "origin"\][\s\S]*?url\s*=\s*(.+)/);
    if (originMatch?.[1]) {
      remote = sanitizeRemoteUrl(originMatch[1].trim());
    }
  } catch {
    // No .git/config
  }

  return { branch, remote };
}
