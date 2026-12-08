import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';
import { safeReadTextFile } from '../security';

export class PythonProjectDetector implements ProjectDetector {
  public readonly id = 'python';
  public readonly ecosystem = 'Python';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    const manifestFiles = ['pyproject.toml', 'requirements.txt', 'Pipfile'].filter((f) =>
      filesInDir.includes(f),
    );
    if (manifestFiles.length === 0) {
      return null;
    }

    let combinedContent = '';
    const warnings: string[] = [];
    for (const file of manifestFiles) {
      const content = await safeReadTextFile(projectRoot, path.join(projectRoot, file));
      if (content) {
        combinedContent += `\n${content}`;
      } else {
        warnings.push(`Could not read ${file}.`);
      }
    }

    const lower = combinedContent.toLowerCase();
    const frameworks: string[] = [];
    let projectType = 'python';

    if (lower.includes('django')) {
      frameworks.push('Django');
      projectType = 'django';
    }
    if (lower.includes('fastapi')) {
      frameworks.push('FastAPI');
      if (projectType === 'python') projectType = 'fastapi';
    }
    if (lower.includes('flask')) {
      frameworks.push('Flask');
      if (projectType === 'python') projectType = 'flask';
    }

    const dependencies: string[] = [];
    for (const line of combinedContent.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('[')) continue;
      const pkgMatch = trimmed.match(/^([a-zA-Z0-9_.-]+)\s*([=<>!~]|$)/);
      if (pkgMatch?.[1]) {
        dependencies.push(pkgMatch[1]);
      }
    }

    return {
      projectType,
      languages: ['Python'],
      frameworks,
      dependencies: Array.from(new Set(dependencies)).slice(0, 50),
      detectedFiles: manifestFiles,
      confidenceBoost: 80,
      warnings,
    };
  }
}
