import type {
  AIProviderId,
  ProjectAnalysisResult,
  SanitizedProjectManifest,
} from '@dev2linkedin/shared-types';
import { AIProviderError, type AIProvider, type TokenUsageRecord } from './types';
import { StructuredOutputValidator, validateAnalysisQuality } from './validator';

export interface ApprovedFileExcerpt {
  filePath: string;
  excerpt: string;
}

export class PromptTemplateManager {
  public buildSystemPrompt(): string {
    return [
      'You are an expert product and software architecture analyst explaining software projects clearly to BOTH technical and non-technical readers.',
      'Carefully read the provided project manifest and actual source code excerpts.',
      'Write in plain, everyday language so someone who does not know programming can understand what the project is, why it was built, what problem it solves, who uses it, what happens when a user opens it, and how its parts work together (explain any technical terms simply).',
      'Return ONLY a valid JSON object with these exact keys:',
      '{ "projectIdentity": { "name": string, "type": string, "purpose": string, "platform": string[] },',
      '"projectName": string, "projectCategory": string,',
      '"executiveSummary": string (clear 2-4 sentence plain-English summary of what this specific project does and why it exists),',
      '"description": string (clear multi-sentence explanation specific to the codebase),',
      '"problemSolved": string (the specific real-world problem this project solves),',
      '"targetUsers": string[],',
      '"userWorkflow": string[] (step-by-step what happens when a user opens and uses it),',
      '"mainTechnologies": string[], "frameworks": string[], "technologyStack": string[] (plain-English role for each tech, e.g. "Firebase: handles user sign-in and cloud storage"),',
      '"architecture": string, "modules": string[],',
      '"features": [{ "claim": string, "evidenceSource": string, "confidence": "Confirmed" | "Inferred" | "Unknown" }],',
      '"backendComponents": string[], "frontendComponents": string[], "integrations": string[],',
      '"implementationHighlights": string[], "completedCapabilities": string[], "limitations": string[],',
      '"deploymentInfo": string | null, "evidenceSources": string[],',
      '"missingInformation": string[], "securityWarnings": string[],',
      '"showcaseReadiness": "ready" | "needs-info" | "blocked" }.',
      'STRICT ACCURACY RULES: Base every claim directly on the provided files.',
      'Every feature MUST cite a real filePath from approvedExcerpts or manifest in evidenceSource.',
      'Do NOT invent features (such as payments, login, AI, or mobile screens) that are not evidenced in the source files.',
      'List incomplete or missing pieces honestly under "limitations" and "missingInformation".',
    ].join(' ');
  }

  public buildUserPrompt(
    manifest: SanitizedProjectManifest,
    excerpts: ApprovedFileExcerpt[],
  ): string {
    return JSON.stringify(
      {
        sanitizedManifest: manifest,
        approvedExcerpts: excerpts.slice(0, 12).map((e) => ({
          filePath: e.filePath,
          excerpt: e.excerpt.slice(0, 1800),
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
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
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

    let validated: ProjectAnalysisResult | undefined;
    let lastInvalidErr: unknown;
    for (let jsonAttempt = 0; jsonAttempt < 2; jsonAttempt++) {
      const effectiveUserPrompt =
        jsonAttempt === 0
          ? userPrompt
          : `${userPrompt}\n\nIMPORTANT: Your previous response was not valid JSON. Respond with ONLY one raw JSON object starting with { and ending with }, with no extra text or markdown.`;

      const response = await this.retryManager.execute(() =>
        provider.complete({ systemPrompt, userPrompt: effectiveUserPrompt, maxTokens: 4096 }),
      );

      this.tokenTracker.record(provider.id, response.promptTokens, response.completionTokens);

      try {
        validated = this.validator.validate(response.content, manifest.projectId, provider.id);
        break;
      } catch (err) {
        lastInvalidErr = err;
        if (!(err instanceof AIProviderError) || err.code !== 'invalid_output' || jsonAttempt === 1) {
          throw err;
        }
      }
    }
    if (!validated) {
      throw lastInvalidErr;
    }
    const localEvidence = this.evidenceExtractor.extractLocalEvidence(manifest, approvedExcerpts);
    validated.evidenceSources = Array.from(new Set([...validated.evidenceSources, ...localEvidence]));

    const quality = validateAnalysisQuality(
      validated,
      manifest,
      approvedExcerpts.map((e) => e.filePath),
    );
    if (!quality.ok) {
      throw new AIProviderError('invalid_output', quality.issues.join(' '));
    }

    this.storage.save(manifest.projectId, validated);
    return validated;
  }

  public getCachedAnalysis(projectId: string): ProjectAnalysisResult | undefined {
    return this.storage.get(projectId);
  }
}
