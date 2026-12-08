import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';
import { safeReadTextFile } from '../security';

export class PhpProjectDetector implements ProjectDetector {
  public readonly id = 'php';
  public readonly ecosystem = 'PHP / Laravel';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    if (!filesInDir.includes('composer.json')) {
      return null;
    }

    const raw = await safeReadTextFile(projectRoot, path.join(projectRoot, 'composer.json'));
    if (!raw) {
      return {
        projectType: 'php',
        languages: ['PHP'],
        frameworks: [],
        dependencies: [],
        detectedFiles: ['composer.json'],
        confidenceBoost: 40,
        warnings: ['Could not read composer.json.'],
      };
    }

    try {
      const json = JSON.parse(raw) as Record<string, unknown>;
      const req = (typeof json.require === 'object' && json.require !== null ? json.require : {}) as Record<
        string,
        unknown
      >;
      const deps = Object.keys(req);
      const isLaravel = 'laravel/framework' in req;

      return {
        projectName: typeof json.name === 'string' ? json.name : undefined,
        projectType: isLaravel ? 'laravel' : 'php',
        languages: ['PHP'],
        frameworks: isLaravel ? ['Laravel'] : [],
        dependencies: deps,
        description: typeof json.description === 'string' ? json.description : undefined,
        detectedFiles: ['composer.json'],
        confidenceBoost: 85,
        warnings: [],
      };
    } catch {
      return {
        projectType: 'php',
        languages: ['PHP'],
        frameworks: [],
        dependencies: [],
        detectedFiles: ['composer.json'],
        confidenceBoost: 30,
        warnings: ['Malformed composer.json: failed to parse JSON.'],
      };
    }
  }
}
