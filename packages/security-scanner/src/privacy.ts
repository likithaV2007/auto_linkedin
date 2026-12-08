import type {
  GitHubUploadManifest,
  ProjectManifest,
  SanitizedProjectManifest,
  SecurityReport,
} from '@dev2linkedin/shared-types';
import { RedactionEngine } from './redaction';

const redactor = new RedactionEngine();

export function buildSanitizedProjectManifest(
  project: ProjectManifest,
  cloudConsentGranted: boolean,
): SanitizedProjectManifest {
  return {
    projectId: project.projectId,
    projectName: project.projectName,
    projectType: project.projectType,
    languages: project.languages,
    frameworks: project.frameworks,
    readmeSummary: redactor.redactText(project.readmeSummary),
    gitBranch: project.gitBranch,
    cloudConsentGranted,
    fieldsIncluded: [
      'projectName',
      'projectType',
      'languages',
      'frameworks',
      'readmeSummary (redacted)',
      'gitBranch',
    ],
  };
}

export function buildGitHubUploadManifest(
  includedFiles: string[],
  excludedFiles: string[],
  securityReport: SecurityReport,
  stagedFiles?: string[],
): GitHubUploadManifest {
  const excludedSet = new Set(excludedFiles);
  const stagedFilesVerified =
    stagedFiles !== undefined
      ? stagedFiles.every((file) => !excludedSet.has(file)) && !securityReport.blocked
      : !securityReport.blocked;

  return {
    includedFiles,
    excludedFiles,
    stagedFilesVerified,
    blockedBySecurity: securityReport.blocked,
  };
}
