import * as path from 'node:path';
import { safeReadTextFile } from './security';

const README_CANDIDATES = ['README.md', 'readme.md', 'README.txt', 'README'];

function stripMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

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
        !line.startsWith('```') &&
        !/^[-*+]\s+`?(?:apps|packages|src|tests|docs)\b/i.test(line) &&
        !/^[-*+]\s+\*\*(?:privacy|compatibility|support|license|links?|quick start)/i.test(line) &&
        !/^(?:privacy policy|compatibility matrix|support & issues)\s*:/i.test(line) &&
        !/https?:\/\/\S+$/i.test(line) &&
        !/\.md\)?$/i.test(line) &&
        !/^(?:pnpm|npm|yarn|git)\s+/i.test(line),
    )
    .map(stripMarkdown)
    .filter((line) => line.length > 15);

  const summary = lines.slice(0, 3).join(' ').replace(/\s+/g, ' ').trim();
  const isStarterBoilerplate =
    /this template provides a minimal setup|this is a next\.js project bootstrapped|getting started with create react app|this project was bootstrapped with|^a new flutter project\.?$/i.test(
      summary,
    );
  if (isStarterBoilerplate) {
    return '';
  }

  if (summary.length <= 360) return summary;
  const cut = summary.slice(0, 360);
  const lastPeriod = cut.lastIndexOf('.');
  return lastPeriod > 120 ? cut.slice(0, lastPeriod + 1) : `${cut.trim()}...`;
}
