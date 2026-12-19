import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';

export class IosNativeProjectDetector implements ProjectDetector {
  public readonly id = 'ios-native';
  public readonly ecosystem = 'iOS Native';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    // Defer to Flutter or React Native when cross-platform manifests exist at this level
    if (filesInDir.includes('pubspec.yaml') || filesInDir.includes('package.json')) {
      return null;
    }

    const xcodeProj = filesInDir.find((f) => /\.(?:xcodeproj|xcworkspace)$/i.test(f));
    const hasPodfile = filesInDir.includes('Podfile');
    const hasPackageSwift = filesInDir.includes('Package.swift');
    const hasInfoPlist = filesInDir.includes('Info.plist');

    if (!xcodeProj && !hasPodfile && !hasPackageSwift && !hasInfoPlist) {
      return null;
    }

    const detectedFiles = filesInDir.filter((f) =>
      /\.(?:xcodeproj|xcworkspace)$/i.test(f) || ['Podfile', 'Package.swift', 'Info.plist'].includes(f),
    );

    const frameworks = ['iOS'];
    if (hasPackageSwift) {
      try {
        const raw = await fs.readFile(path.join(projectRoot, 'Package.swift'), 'utf8');
        if (/SwiftUI/i.test(raw)) frameworks.push('SwiftUI');
      } catch {
        // ignore
      }
    }

    return {
      projectName: xcodeProj ? xcodeProj.replace(/\.(?:xcodeproj|xcworkspace)$/i, '') : path.basename(projectRoot),
      projectType: 'ios',
      languages: ['Swift'],
      frameworks,
      dependencies: hasPodfile ? ['CocoaPods'] : hasPackageSwift ? ['SwiftPM'] : ['Xcode'],
      detectedFiles,
      confidenceBoost: 80,
      warnings: [],
    };
  }
}
