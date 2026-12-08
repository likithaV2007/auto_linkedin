import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';
import { safeReadTextFile } from '../security';

export class FlutterDartProjectDetector implements ProjectDetector {
  public readonly id = 'flutter-dart';
  public readonly ecosystem = 'Flutter / Dart';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    if (!filesInDir.includes('pubspec.yaml')) {
      return null;
    }

    const raw = await safeReadTextFile(projectRoot, path.join(projectRoot, 'pubspec.yaml'));
    if (!raw) {
      return {
        projectType: 'dart',
        languages: ['Dart'],
        frameworks: [],
        dependencies: [],
        detectedFiles: ['pubspec.yaml'],
        confidenceBoost: 40,
        warnings: ['Could not read pubspec.yaml.'],
      };
    }

    const nameMatch = raw.match(/^name:\s*(.+)$/m);
    const descMatch = raw.match(/^description:\s*(.+)$/m);
    const isFlutter = /^\s*flutter:/m.test(raw) || raw.includes('sdk: flutter');

    return {
      projectName: nameMatch?.[1]?.trim(),
      projectType: isFlutter ? 'flutter' : 'dart',
      languages: ['Dart'],
      frameworks: isFlutter ? ['Flutter'] : [],
      dependencies: isFlutter ? ['flutter'] : [],
      description: descMatch?.[1]?.trim().replace(/^['"]|['"]$/g, ''),
      detectedFiles: ['pubspec.yaml'],
      confidenceBoost: 85,
      warnings: [],
    };
  }
}
