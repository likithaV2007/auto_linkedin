import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';
import { safeReadTextFile } from '../security';

export class NodeProjectDetector implements ProjectDetector {
  public readonly id = 'node';
  public readonly ecosystem = 'Node.js / JavaScript / TypeScript';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    if (!filesInDir.includes('package.json')) {
      return null;
    }

    const warnings: string[] = [];
    const raw = await safeReadTextFile(projectRoot, path.join(projectRoot, 'package.json'));
    if (!raw) {
      return {
        projectType: 'nodejs',
        languages: ['JavaScript'],
        frameworks: [],
        dependencies: [],
        detectedFiles: ['package.json'],
        confidenceBoost: 40,
        warnings: ['package.json could not be read or exceeded size limit.'],
      };
    }

    let pkg: Record<string, unknown>;
    try {
      pkg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {
        projectType: 'nodejs',
        languages: ['JavaScript'],
        frameworks: [],
        dependencies: [],
        detectedFiles: ['package.json'],
        confidenceBoost: 30,
        warnings: ['Malformed package.json: failed to parse JSON.'],
      };
    }

    const depsObj = {
      ...(typeof pkg.dependencies === 'object' && pkg.dependencies !== null ? pkg.dependencies : {}),
      ...(typeof pkg.devDependencies === 'object' && pkg.devDependencies !== null ? pkg.devDependencies : {}),
    } as Record<string, unknown>;

    const dependencies = Object.keys(depsObj);
    const frameworks: string[] = [];
    let projectType = 'nodejs';

    if ('next' in depsObj) {
      frameworks.push('Next.js');
      projectType = 'nextjs';
    }
    if ('react' in depsObj) {
      frameworks.push('React');
      if (projectType === 'nodejs') projectType = 'react';
    }
    if ('vue' in depsObj) {
      frameworks.push('Vue');
      if (projectType === 'nodejs') projectType = 'vue';
    }
    if ('@angular/core' in depsObj) {
      frameworks.push('Angular');
      if (projectType === 'nodejs') projectType = 'angular';
    }

    const languages = new Set<string>(['JavaScript']);
    if ('typescript' in depsObj || filesInDir.includes('tsconfig.json')) {
      languages.add('TypeScript');
    }

    const isMonorepo = Boolean(pkg.workspaces) || filesInDir.includes('pnpm-workspace.yaml');
    if (isMonorepo) {
      frameworks.push('Monorepo');
    }

    return {
      projectName: typeof pkg.name === 'string' ? pkg.name : undefined,
      projectType,
      languages: Array.from(languages),
      frameworks,
      dependencies,
      description: typeof pkg.description === 'string' ? pkg.description : undefined,
      detectedFiles: ['package.json'],
      confidenceBoost: 85,
      warnings,
      isMonorepo,
    };
  }
}
