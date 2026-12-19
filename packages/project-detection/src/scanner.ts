import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { ProjectManifest } from '@dev2linkedin/shared-types';
import { DEFAULT_IGNORED_DIRS, isSafePath, isSymlink } from './security';
import { detectGitMetadata } from './gitDetector';
import { parseReadmeSummary } from './readmeParser';
import { detectDevelopedBy, detectMobileAppLogo, detectProjectMedia } from './mediaDetector';
import type { ProjectDetector, ScanOptions } from './types';
import { NodeProjectDetector } from './adapters/nodeAdapter';
import { PythonProjectDetector } from './adapters/pythonAdapter';
import { FlutterDartProjectDetector } from './adapters/flutterDartAdapter';
import { JavaProjectDetector } from './adapters/javaAdapter';
import { RustProjectDetector } from './adapters/rustAdapter';
import { GoProjectDetector } from './adapters/goAdapter';
import { PhpProjectDetector } from './adapters/phpAdapter';
import { DotNetProjectDetector } from './adapters/dotnetAdapter';
import { AndroidNativeProjectDetector } from './adapters/androidAdapter';
import { IosNativeProjectDetector } from './adapters/iosAdapter';

export const DEFAULT_DETECTORS: ProjectDetector[] = [
  new NodeProjectDetector(),
  new PythonProjectDetector(),
  new FlutterDartProjectDetector(),
  new AndroidNativeProjectDetector(),
  new IosNativeProjectDetector(),
  new JavaProjectDetector(),
  new RustProjectDetector(),
  new GoProjectDetector(),
  new PhpProjectDetector(),
  new DotNetProjectDetector(),
];

function makeProjectId(workspaceId: string, projectRoot: string): string {
  return crypto.createHash('sha1').update(`${workspaceId}:${projectRoot}`).digest('hex').slice(0, 12);
}

export async function scanWorkspace(
  workspaceRoot: string,
  workspaceId: string,
  options: ScanOptions = {},
  detectors: ProjectDetector[] = DEFAULT_DETECTORS,
): Promise<ProjectManifest[]> {
  if (options.trusted === false) {
    return [];
  }

  const maxDepth = options.maxDepth ?? 3;
  const maxProjects = options.maxProjects ?? 20;
  const ignored = new Set<string>([...DEFAULT_IGNORED_DIRS, ...(options.excludedDirs ?? [])]);

  const resolvedRoot = path.resolve(workspaceRoot);
  const rootGit = await detectGitMetadata(resolvedRoot);
  const projects: ProjectManifest[] = [];

  async function walk(currentDir: string, depth: number): Promise<void> {
    if (depth > maxDepth || projects.length >= maxProjects) {
      return;
    }
    if (!isSafePath(resolvedRoot, currentDir) || (await isSymlink(currentDir))) {
      return;
    }

    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    const filesInDir = entries.filter((e) => e.isFile()).map((e) => e.name);
    const subDirs = entries.filter((e) => e.isDirectory() && !ignored.has(e.name));

    const detections = (
      await Promise.all(detectors.map((d) => d.detect(currentDir, filesInDir)))
    ).filter((d): d is NonNullable<typeof d> => d !== null);

    if (detections.length > 0) {
      const primary = detections[0];
      const languages = Array.from(new Set(detections.flatMap((d) => d.languages)));
      const frameworks = Array.from(new Set(detections.flatMap((d) => d.frameworks)));
      const dependencies = Array.from(new Set(detections.flatMap((d) => d.dependencies)));
      const detectedFiles = Array.from(new Set(detections.flatMap((d) => d.detectedFiles)));
      const warnings = Array.from(new Set(detections.flatMap((d) => d.warnings)));
      const isMonorepo = detections.some((d) => d.isMonorepo);

      const readmeSummary = await parseReadmeSummary(resolvedRoot, currentDir, filesInDir);
      const developedBy = await detectDevelopedBy(currentDir) || await detectDevelopedBy(resolvedRoot);
      const isMobileType = ['flutter', 'dart', 'mobile-app', 'react-native', 'android', 'ios'].includes(
        primary.projectType.toLowerCase(),
      );
      let media = [] as Awaited<ReturnType<typeof detectProjectMedia>>;
      if (isMobileType) {
        const mobileLogo = await detectMobileAppLogo(currentDir);
        if (mobileLogo) {
          media = [mobileLogo];
        } else {
          warnings.push('No custom application logo found in mobile project assets or launcher configuration.');
        }
      } else if (currentDir === resolvedRoot) {
        media = await detectProjectMedia(currentDir);
      }
      const localGit = currentDir === resolvedRoot ? rootGit : await detectGitMetadata(currentDir);
      const gitBranch = localGit.branch ?? rootGit.branch;
      const gitRemote = localGit.remote ?? rootGit.remote;

      const projectName = primary.projectName ?? path.basename(currentDir);
      const stackParts = [...frameworks, ...languages].filter(
        (s) => s && s.toLowerCase() !== 'monorepo',
      );
      const stackText = stackParts.length > 0 ? ` built with ${stackParts.join(', ')}` : '';
      const summaryText = readmeSummary || primary.description || '';
      const brainstorm = summaryText
        ? summaryText
        : `${projectName} is a ${primary.projectType} project${stackText} designed to make everyday workflows simpler and faster.`;

      let confidence = Math.max(...detections.map((d) => d.confidenceBoost));
      if (readmeSummary) confidence = Math.min(100, confidence + 10);
      if (gitBranch || gitRemote) confidence = Math.min(100, confidence + 5);

      const relRoot = path.relative(resolvedRoot, currentDir) || '.';
      projects.push({
        projectId: makeProjectId(workspaceId, currentDir),
        workspaceId,
        projectName,
        projectType: primary.projectType,
        languages,
        frameworks,
        dependencies,
        description: primary.description ?? '',
        readmeSummary,
        developedBy,
        brainstorm,
        media,
        gitBranch,
        gitRemote,
        projectRootReference: relRoot,
        detectedFiles,
        confidence,
        warnings,
        isMonorepo,
      });
    }

    for (const dir of subDirs) {
      if (projects.length >= maxProjects) break;
      await walk(path.join(currentDir, dir.name), depth + 1);
    }
  }

  await walk(resolvedRoot, 0);
  return projects;
}
