import type { PartialProjectDetection, ProjectDetector } from '../types';

export class DotNetProjectDetector implements ProjectDetector {
  public readonly id = 'dotnet';
  public readonly ecosystem = '.NET / C#';

  public async detect(_projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    const csproj = filesInDir.filter((f) => f.endsWith('.csproj'));
    const sln = filesInDir.filter((f) => f.endsWith('.sln'));
    const detectedFiles = [...csproj, ...sln];

    if (detectedFiles.length === 0) {
      return null;
    }

    const projectName = csproj[0]?.replace(/\.csproj$/, '') ?? sln[0]?.replace(/\.sln$/, '');

    return {
      projectName,
      projectType: csproj.length > 0 ? 'csharp' : 'dotnet',
      languages: ['C#'],
      frameworks: ['.NET'],
      dependencies: [],
      detectedFiles,
      confidenceBoost: 80,
      warnings: [],
    };
  }
}
