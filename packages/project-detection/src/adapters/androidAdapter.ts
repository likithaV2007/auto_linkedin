import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';

export class AndroidNativeProjectDetector implements ProjectDetector {
  public readonly id = 'android-native';
  public readonly ecosystem = 'Android Native';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    const hasBuildGradle =
      filesInDir.includes('build.gradle') ||
      filesInDir.includes('build.gradle.kts') ||
      filesInDir.includes('AndroidManifest.xml');

    if (!hasBuildGradle) return null;

    // Defer to Flutter or React Native when those cross-platform manifests exist
    if (filesInDir.includes('pubspec.yaml') || filesInDir.includes('package.json')) {
      return null;
    }

    // Check for Android marker in gradle or AndroidManifest.xml
    const manifestPath = path.join(projectRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
    const rootManifestPath = path.join(projectRoot, 'AndroidManifest.xml');
    let hasAndroidManifest = filesInDir.includes('AndroidManifest.xml');
    if (!hasAndroidManifest) {
      try {
        await fs.access(manifestPath);
        hasAndroidManifest = true;
      } catch {
        // ignore
      }
    }
    if (!hasAndroidManifest) {
      try {
        await fs.access(rootManifestPath);
        hasAndroidManifest = true;
      } catch {
        // ignore
      }
    }
    if (!hasAndroidManifest) return null;

    const detectedFiles = filesInDir.filter((f) =>
      ['build.gradle', 'build.gradle.kts', 'AndroidManifest.xml', 'settings.gradle', 'settings.gradle.kts'].includes(f),
    );
    return {
      projectName: path.basename(projectRoot),
      projectType: 'mobile-app',
      languages: ['Kotlin', 'Java'],
      frameworks: ['Android'],
      dependencies: ['android-sdk'],
      detectedFiles,
      confidenceBoost: 80,
      warnings: [],
    };
  }
}
