import { z } from 'zod';
import type { AIProviderId, ProjectAnalysisResult, SanitizedProjectManifest } from '@dev2linkedin/shared-types';
import { AIProviderError } from './types';
import * as crypto from 'node:crypto';

export const AnalysisOutputSchema = z.object({
  projectIdentity: z
    .object({
      name: z.string().default(''),
      type: z.string().default(''),
      purpose: z.string().default(''),
      platform: z.array(z.string()).default([]),
    })
    .optional(),
  projectName: z.string().min(1),
  projectCategory: z.string().min(1),
  executiveSummary: z.string().optional(),
  description: z.string().min(1),
  problemSolved: z.string().optional(),
  targetUsers: z.array(z.string()).default([]),
  userWorkflow: z.array(z.string()).default([]),
  mainTechnologies: z.array(z.string()).default([]),
  frameworks: z.array(z.string()).default([]),
  technologyStack: z.array(z.string()).default([]),
  architecture: z.string().default(''),
  modules: z.array(z.string()).default([]),
  features: z
    .array(
      z.object({
        claim: z.string().min(1),
        evidenceSource: z.string().min(1),
        confidence: z.enum(['Confirmed', 'Inferred', 'Unknown']).optional(),
      }),
    )
    .default([]),
  backendComponents: z.array(z.string()).default([]),
  frontendComponents: z.array(z.string()).default([]),
  integrations: z.array(z.string()).default([]),
  implementationHighlights: z.array(z.string()).default([]),
  completedCapabilities: z.array(z.string()).default([]),
  limitations: z.array(z.string()).default([]),
  deploymentInfo: z.string().nullable().default(null),
  evidenceSources: z.array(z.string()).default([]),
  missingInformation: z.array(z.string()).default([]),
  securityWarnings: z.array(z.string()).default([]),
  showcaseReadiness: z.enum(['ready', 'needs-info', 'blocked']).default('ready'),
});

const GENERIC_FILLER_RE =
  /^(?:a new (?:flutter|react|next\.js|node\.js|python) project\.?|this project is a software application designed to make everyday workflows simpler and faster\.?)$/i;

export class AnalysisQualityError extends AIProviderError {
  constructor(message: string) {
    super('invalid_output', message, false);
    this.name = 'AnalysisQualityError';
  }
}

export function validateAnalysisQuality(
  result: ProjectAnalysisResult,
  manifest: SanitizedProjectManifest,
  excerptPaths: string[],
): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const textToCheck = (result.executiveSummary || result.description || '').trim();

  if (GENERIC_FILLER_RE.test(textToCheck)) {
    issues.push('AI response contained generic boilerplate instead of project-specific details.');
  }

  // When rich source excerpts (>1) were supplied, verify description isn't trivially generic
  if (excerptPaths.length >= 3 && textToCheck.length < 40) {
    issues.push('AI description is too brief given the available source code context.');
  }

  // Check that cited evidence sources actually relate to known project files or manifest
  const allowedSources = new Set(
    [
      'README',
      'package.json',
      'pubspec.yaml',
      'pyproject.toml',
      'requirements.txt',
      'manifest',
      ...excerptPaths.map((p) => p.replace(/\\/g, '/')),
    ].map((s) => s.toLowerCase()),
  );

  for (const f of result.features) {
    const src = f.evidenceSource.trim().toLowerCase();
    const matchesKnown =
      allowedSources.has(src) ||
      Array.from(allowedSources).some((k) => k.endsWith(`/${src}`) || src.includes(k) || k.includes(src));
    if (!matchesKnown && excerptPaths.length >= 2) {
      // Mark confidence unknown if evidence wasn't matched directly, don't crash on slight path differences
      f.confidence = f.confidence ?? 'Inferred';
    } else if (!f.confidence) {
      f.confidence = 'Confirmed';
    }
  }

  // Ensure description references the project name or a key detected technology when rich excerpts were provided
  if (excerptPaths.length >= 3) {
    const lowerCombined = `${textToCheck} ${result.problemSolved ?? ''} ${result.architecture}`.toLowerCase();
    const tokens = [
      manifest.projectName.toLowerCase(),
      ...manifest.languages.map((l) => l.toLowerCase()),
      ...manifest.frameworks.map((f) => f.toLowerCase()),
    ].filter((t) => t.length >= 3);
    if (tokens.length > 0 && !tokens.some((t) => lowerCombined.includes(t))) {
      issues.push(`AI response did not reference "${manifest.projectName}" or its detected stack.`);
    }
  }

  return { ok: issues.length === 0, issues };
}

export function extractJsonFromLlmText(rawText: string): unknown {
  const withoutThink = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // 1. Direct parse
  try {
    return JSON.parse(withoutThink);
  } catch {
    // try fenced or embedded JSON below
  }

  // 2. Any fenced ```json ... ``` or ``` ... ``` block inside prose
  const fencedMatch = withoutThink.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch?.[1]) {
    try {
      return JSON.parse(fencedMatch[1].trim());
    } catch {
      // fall through
    }
  }

  // 3. First '{' to last '}' substring
  const firstBrace = withoutThink.indexOf('{');
  const lastBrace = withoutThink.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return JSON.parse(withoutThink.slice(firstBrace, lastBrace + 1));
  }

  throw new Error('No JSON object found in model output.');
}

export class StructuredOutputValidator {
  public validate(
    rawText: string,
    projectId: string,
    provider: AIProviderId,
  ): ProjectAnalysisResult {
    let parsedJson: unknown;
    try {
      parsedJson = extractJsonFromLlmText(rawText);
    } catch {
      const preview = rawText.trim().slice(0, 140).replace(/\s+/g, ' ');
      throw new AIProviderError(
        'invalid_output',
        preview ? `AI response was not valid JSON (received: "${preview}...").` : 'AI response was empty (no JSON returned).',
      );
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
