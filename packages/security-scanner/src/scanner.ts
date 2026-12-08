import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type {
  GitHubUploadManifest,
  SecurityAuditRecord,
  SecurityFinding,
  SecurityReport,
} from '@dev2linkedin/shared-types';
import {
  FileExclusionManager,
  isBinaryBuffer,
  isSafeSubpath,
  normalizePosixPath,
} from './exclusions';
import {
  EntropyBasedDetector,
  GitignoreValidator,
  RiskSeverityClassifier,
  SecretPatternScanner,
  SensitiveFileDetector,
} from './detectors';
import { buildGitHubUploadManifest } from './privacy';

export interface SecurityScanOptions {
  maxFileSizeBytes?: number;
  maxScanTimeMs?: number;
  maxFiles?: number;
  stagedFiles?: string[];
}

export interface SecurityScanResult {
  report: SecurityReport;
  githubManifest: GitHubUploadManifest;
}

export class SecurityScanner {
  private readonly patternScanner = new SecretPatternScanner();
  private readonly entropyDetector = new EntropyBasedDetector();
  private readonly sensitiveFileDetector = new SensitiveFileDetector();
  private readonly gitignoreValidator = new GitignoreValidator();
  private readonly classifier = new RiskSeverityClassifier();

  public async scanWorkspace(
    workspaceRoot: string,
    options: SecurityScanOptions = {},
  ): Promise<SecurityScanResult> {
    const startMs = Date.now();
    const scanId = crypto.randomUUID();
    const maxFileSizeBytes = options.maxFileSizeBytes ?? 512 * 1024;
    const maxScanTimeMs = options.maxScanTimeMs ?? 5000;
    const maxFiles = options.maxFiles ?? 2000;

    const resolvedRoot = path.resolve(workspaceRoot);
    const exclusions = await FileExclusionManager.fromWorkspace(resolvedRoot);

    const findings: SecurityFinding[] = [];
    const includedFiles: string[] = [];
    const excludedFiles: string[] = [];
    const sensitiveFilesFound: string[] = [];
    let filesScanned = 0;
    let timedOut = false;

    async function readGitignore(): Promise<string | null> {
      try {
        const giPath = path.join(resolvedRoot, '.gitignore');
        if (!isSafeSubpath(resolvedRoot, giPath)) return null;
        const st = await fs.lstat(giPath);
        if (st.isSymbolicLink() || !st.isFile()) return null;
        return await fs.readFile(giPath, 'utf8');
      } catch {
        return null;
      }
    }

    const walk = async (currentDir: string): Promise<void> => {
      if (Date.now() - startMs > maxScanTimeMs || filesScanned >= maxFiles) {
        if (Date.now() - startMs > maxScanTimeMs) timedOut = true;
        return;
      }
      if (!isSafeSubpath(resolvedRoot, currentDir)) return;

      let entries;
      try {
        entries = await fs.readdir(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (Date.now() - startMs > maxScanTimeMs || filesScanned >= maxFiles) {
          if (Date.now() - startMs > maxScanTimeMs) timedOut = true;
          break;
        }

        const fullPath = path.join(currentDir, entry.name);
        const relPosix = normalizePosixPath(path.relative(resolvedRoot, fullPath));

        if (!isSafeSubpath(resolvedRoot, fullPath)) {
          excludedFiles.push(relPosix);
          continue;
        }

        try {
          const lstat = await fs.lstat(fullPath);
          if (lstat.isSymbolicLink()) {
            excludedFiles.push(relPosix);
            continue;
          }

          if (lstat.isDirectory()) {
            if (exclusions.isDirectoryExcluded(entry.name, relPosix)) {
              excludedFiles.push(`${relPosix}/`);
              continue;
            }
            await walk(fullPath);
            continue;
          }

          if (!lstat.isFile()) continue;

          // Check sensitive filename before exclusion so we still report and exclude it
          const earlySensitive = this.sensitiveFileDetector.inspectFileName(relPosix);
          if (earlySensitive) {
            findings.push(earlySensitive);
            sensitiveFilesFound.push(relPosix);
            excludedFiles.push(relPosix);
            continue;
          }

          if (exclusions.isFileExcluded(relPosix) || lstat.size > maxFileSizeBytes) {
            excludedFiles.push(relPosix);
            continue;
          }

          const rawBuf = await fs.readFile(fullPath);
          if (isBinaryBuffer(rawBuf)) {
            excludedFiles.push(relPosix);
            continue;
          }

          filesScanned += 1;
          const text = rawBuf.toString('utf8');

          const contentSensitive = this.sensitiveFileDetector.inspectFileName(relPosix, text);
          if (contentSensitive) {
            findings.push(contentSensitive);
            sensitiveFilesFound.push(relPosix);
            excludedFiles.push(relPosix);
            continue;
          }

          const patternFindings = this.patternScanner.scanContent(relPosix, text);
          const entropyFindings = this.entropyDetector.scanContent(relPosix, text);
          findings.push(...patternFindings, ...entropyFindings);

          if (patternFindings.some((f) => f.severity === 'Critical' || f.severity === 'High')) {
            excludedFiles.push(relPosix);
          } else {
            includedFiles.push(relPosix);
          }
        } catch {
          excludedFiles.push(relPosix);
        }
      }
    };

    await walk(resolvedRoot);

    const gitignoreContent = await readGitignore();
    findings.push(...this.gitignoreValidator.validate(gitignoreContent, sensitiveFilesFound));

    const { blocked, reason } = this.classifier.isUploadBlocked(findings);
    const audit: SecurityAuditRecord = {
      scanId,
      timestamp: new Date().toISOString(),
      workspaceRoot: resolvedRoot,
      filesScanned,
      filesExcluded: excludedFiles.length,
      findingCounts: this.classifier.countBySeverity(findings),
      blocked,
      durationMs: Date.now() - startMs,
      timedOut,
    };

    const report: SecurityReport = {
      scanId,
      timestamp: audit.timestamp,
      blocked,
      blockReason: reason,
      findings,
      audit,
    };

    const githubManifest = buildGitHubUploadManifest(
      includedFiles,
      excludedFiles,
      report,
      options.stagedFiles,
    );

    return { report, githubManifest };
  }
}
