import { z } from 'zod';
import type { AIProviderId, ProjectAnalysisResult } from '@dev2linkedin/shared-types';
import { AIProviderError } from './types';
import * as crypto from 'node:crypto';

export const AnalysisOutputSchema = z.object({
  projectName: z.string().min(1),
  projectCategory: z.string().min(1),
  description: z.string().min(1),
  mainTechnologies: z.array(z.string()),
  frameworks: z.array(z.string()),
  architecture: z.string(),
  features: z.array(
    z.object({
      claim: z.string().min(1),
      evidenceSource: z.string().min(1),
    }),
  ),
  backendComponents: z.array(z.string()),
  frontendComponents: z.array(z.string()),
  integrations: z.array(z.string()),
  deploymentInfo: z.string().nullable(),
  evidenceSources: z.array(z.string()),
  missingInformation: z.array(z.string()),
  securityWarnings: z.array(z.string()),
  showcaseReadiness: z.enum(['ready', 'needs-info', 'blocked']),
});

export class StructuredOutputValidator {
  public validate(
    rawText: string,
    projectId: string,
    provider: AIProviderId,
  ): ProjectAnalysisResult {
    let parsedJson: unknown;
    try {
      const cleaned = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      parsedJson = JSON.parse(cleaned);
    } catch {
      throw new AIProviderError('invalid_output', 'AI response was not valid JSON.');
    }

    const result = AnalysisOutputSchema.safeParse(parsedJson);
    if (!result.success) {
      throw new AIProviderError(
        'invalid_output',
        `AI output failed schema validation: ${result.error.issues[0]?.message ?? 'unknown'}`,
      );
    }

    return {
      analysisId: crypto.randomUUID(),
      projectId,
      provider,
      ...result.data,
      createdAt: new Date().toISOString(),
    };
  }
}
