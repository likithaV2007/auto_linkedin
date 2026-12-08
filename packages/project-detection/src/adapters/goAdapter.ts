import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';
import { safeReadTextFile } from '../security';

export class GoProjectDetector implements ProjectDetector {
  public readonly id = 'go';
  public readonly ecosystem = 'Go';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    if (!filesInDir.includes('go.mod')) {
      return null;
    }

    const raw = await safeReadTextFile(projectRoot, path.join(projectRoot, 'go.mod'));
    const moduleMatch = raw?.match(/^module\s+(\S+)/m);
    const projectName = moduleMatch?.[1]?.split('/').pop();

    return {
      projectName,
      projectType: 'go',
      languages: ['Go'],
      frameworks: [],
      dependencies: [],
      detectedFiles: ['go.mod'],
      confidenceBoost: 85,
      warnings: raw ? [] : ['Could not read go.mod.'],
    };
  }
}
