import type {
  AIProviderId,
  ProjectAnalysisResult,
  SanitizedProjectManifest,
} from '@dev2linkedin/shared-types';
import { AIProviderError, type AIProvider, type TokenUsageRecord } from './types';
import { StructuredOutputValidator } from './validator';

export interface ApprovedFileExcerpt {
  filePath: string;
  excerpt: string;
}

export class PromptTemplateManager {
  public buildSystemPrompt(): string {
    return [
      'You are an accurate software architecture analyst.',
      'Return ONLY a valid JSON object with these exact keys:',
      '{ "projectName": string, "projectCategory": string, "description": string (at least 2-3 clear sentences),',
      '"mainTechnologies": string[], "frameworks": string[], "architecture": string,',
      '"features": [{ "claim": string, "evidenceSource": string }],',
      '"backendComponents": string[], "frontendComponents": string[], "integrations": string[],',
      '"deploymentInfo": string | null, "evidenceSources": string[],',
      '"missingInformation": string[], "securityWarnings": string[],',
      '"showcaseReadiness": "ready" | "needs-info" | "blocked" }.',
      'Every feature claim MUST cite an evidenceSource from the provided manifest or approved excerpts.',
      'Do NOT invent features, deployment URLs, or test results that are not evidenced.',
    ].join(' ');
  }

  public buildUserPrompt(
    manifest: SanitizedProjectManifest,
    excerpts: ApprovedFileExcerpt[],
  ): string {
    return JSON.stringify(
      {
        sanitizedManifest: manifest,
        approvedExcerpts: excerpts.map((e) => ({
          filePath: e.filePath,
          excerpt: e.excerpt.slice(0, 1500),
        })),
      },
      null,
      2,
    );
  }
}

export class EvidenceExtractor {
  public extractLocalEvidence(
    manifest: SanitizedProjectManifest,
    excerpts: ApprovedFileExcerpt[],
  ): string[] {
    const sources = new Set<string>();
    if (manifest.readmeSummary) sources.add('README');
    if (manifest.gitBranch) sources.add(`git:${manifest.gitBranch}`);
    for (const ex of excerpts) {
      sources.add(ex.filePath);
    }
    return Array.from(sources);
  }
}

export class RetryManager {
  public async execute<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastError = err;
        const isRetryable = err instanceof AIProviderError && err.retryable;
        if (!isRetryable || attempt === maxRetries) {
          throw err;
        }
      }
    }
    throw lastError;
  }
}

export class TokenUsageTracker {
  private readonly records: TokenUsageRecord[] = [];

  public record(provider: AIProviderId, promptTokens: number, completionTokens: number): void {
    this.records.push({
      provider,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      timestamp: new Date().toISOString(),
    });
  }

  public getTotalTokens(): number {
    return this.records.reduce((sum, r) => sum + r.totalTokens, 0);
  }

  public getRecords(): TokenUsageRecord[] {
    return [...this.records];
  }
}

export class LocalDraftStorage<T> {
  private readonly items = new Map<string, T>();

  public save(key: string, value: T): void {
    this.items.set(key, value);
  }

  public get(key: string): T | undefined {
    return this.items.get(key);
  }

  public list(): T[] {
    return Array.from(this.items.values());
  }
}

export class ProjectAnalysisService {
  private readonly promptManager = new PromptTemplateManager();
  private readonly evidenceExtractor = new EvidenceExtractor();
  private readonly validator = new StructuredOutputValidator();
  private readonly retryManager = new RetryManager();

  constructor(
    private readonly tokenTracker = new TokenUsageTracker(),
    private readonly storage = new LocalDraftStorage<ProjectAnalysisResult>(),
  ) {}

  public async analyse(
    provider: AIProvider,
    manifest: SanitizedProjectManifest,
    approvedExcerpts: ApprovedFileExcerpt[] = [],
  ): Promise<ProjectAnalysisResult> {
    if (!manifest.cloudConsentGranted) {
      throw new AIProviderError(
        'consent_required',
        'Cloud AI analysis requires explicit user consent.',
      );
    }

    if (!manifest.projectName || (manifest.languages.length === 0 && approvedExcerpts.length === 0)) {
      throw new AIProviderError(
        'empty_project',
        'Insufficient project metadata or excerpts to perform AI analysis.',
      );
    }

    const systemPrompt = this.promptManager.buildSystemPrompt();
    const userPrompt = this.promptManager.buildUserPrompt(manifest, approvedExcerpts);

    const response = await this.retryManager.execute(() =>
      provider.complete({ systemPrompt, userPrompt }),
    );

    this.tokenTracker.record(provider.id, response.promptTokens, response.completionTokens);

    const validated = this.validator.validate(response.content, manifest.projectId, provider.id);
    const localEvidence = this.evidenceExtractor.extractLocalEvidence(manifest, approvedExcerpts);
    validated.evidenceSources = Array.from(new Set([...validated.evidenceSources, ...localEvidence]));

    this.storage.save(manifest.projectId, validated);
    return validated;
  }

  public getCachedAnalysis(projectId: string): ProjectAnalysisResult | undefined {
    return this.storage.get(projectId);
  }
}
