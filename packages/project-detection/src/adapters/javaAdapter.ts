import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';
import { safeReadTextFile } from '../security';

export class JavaProjectDetector implements ProjectDetector {
  public readonly id = 'java';
  public readonly ecosystem = 'Java / Spring Boot';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    const manifestFiles = ['pom.xml', 'build.gradle', 'build.gradle.kts'].filter((f) =>
      filesInDir.includes(f),
    );
    if (manifestFiles.length === 0) {
      return null;
    }

    let content = '';
    for (const file of manifestFiles) {
      const raw = await safeReadTextFile(projectRoot, path.join(projectRoot, file));
      if (raw) content += `\n${raw}`;
    }

    const isSpringBoot = content.includes('spring-boot');
    return {
      projectType: isSpringBoot ? 'spring-boot' : 'java',
      languages: ['Java'],
      frameworks: isSpringBoot ? ['Spring Boot'] : [],
      dependencies: isSpringBoot ? ['spring-boot'] : [],
      detectedFiles: manifestFiles,
      confidenceBoost: 80,
      warnings: [],
    };
  }
}
