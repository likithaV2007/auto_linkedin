import * as path from 'node:path';
import { safeReadTextFile } from './security';

const README_CANDIDATES = ['README.md', 'readme.md', 'README.txt', 'README'];

export async function parseReadmeSummary(
  workspaceRoot: string,
  projectRoot: string,
  filesInDir: string[],
): Promise<string> {
  const match = README_CANDIDATES.find((name) => filesInDir.includes(name));
  if (!match) {
    return '';
  }

  const content = await safeReadTextFile(workspaceRoot, path.join(projectRoot, match), 128 * 1024);
  if (!content) {
    return '';
  }

  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !line.startsWith('#') &&
        !line.startsWith('![') &&
        !line.startsWith('[![') &&
        !line.startsWith('```'),
    );

  const summary = lines.slice(0, 3).join(' ').replace(/\s+/g, ' ').trim();
  return summary.length > 300 ? `${summary.slice(0, 297)}...` : summary;
}
