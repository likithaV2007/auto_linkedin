import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';
import { safeReadTextFile } from '../security';

export class RustProjectDetector implements ProjectDetector {
  public readonly id = 'rust';
  public readonly ecosystem = 'Rust';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    if (!filesInDir.includes('Cargo.toml')) {
      return null;
    }

    const raw = await safeReadTextFile(projectRoot, path.join(projectRoot, 'Cargo.toml'));
    const nameMatch = raw?.match(/^name\s*=\s*"([^"]+)"/m);

    return {
      projectName: nameMatch?.[1],
      projectType: 'rust',
      languages: ['Rust'],
      frameworks: [],
      dependencies: [],
      detectedFiles: ['Cargo.toml'],
      confidenceBoost: 85,
      warnings: raw ? [] : ['Could not read Cargo.toml.'],
    };
  }
}
