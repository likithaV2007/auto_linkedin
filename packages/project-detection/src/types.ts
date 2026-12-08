export interface PartialProjectDetection {
  projectName?: string;
  projectType: string;
  languages: string[];
  frameworks: string[];
  dependencies: string[];
  description?: string;
  detectedFiles: string[];
  confidenceBoost: number;
  warnings: string[];
  isMonorepo?: boolean;
}

export interface ProjectDetector {
  readonly id: string;
  readonly ecosystem: string;
  detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null>;
}

export interface ScanOptions {
  maxDepth?: number;
  maxProjects?: number;
  maxFileSizeBytes?: number;
  trusted?: boolean;
  excludedDirs?: string[];
}
