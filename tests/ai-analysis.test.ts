import { describe, expect, it, vi } from 'vitest';
import {
  AIProviderError,
  createAIProvider,
  GeminiProvider,
  OpenAIProvider,
  ProjectAnalysisService,
  ProviderSelector,
  TokenUsageTracker,
  verifyProviderApiKey,
} from '@dev2linkedin/ai-analysis';
import type { SanitizedProjectManifest } from '@dev2linkedin/shared-types';

const validPayload = {
  projectName: 'dev2linkedin',
  projectCategory: 'IDE Extension',
  description: 'Extension that analyses workspaces.',
  mainTechnologies: ['TypeScript'],
  frameworks: ['React'],
  architecture: 'pnpm monorepo',
  features: [{ claim: 'Project detection', evidenceSource: 'package.json' }],
  backendComponents: ['scanner'],
  frontendComponents: ['App.tsx'],
  integrations: [],
  deploymentInfo: null,
  evidenceSources: ['package.json'],
  missingInformation: [],
  securityWarnings: [],
  showcaseReadiness: 'ready',
};

const baseManifest: SanitizedProjectManifest = {
  projectId: 'p1',
  projectName: 'dev2linkedin',
  projectType: 'react',
  languages: ['TypeScript'],
  frameworks: ['React'],
  readmeSummary: 'IDE extension',
  gitBranch: 'main',
  cloudConsentGranted: true,
  fieldsIncluded: ['projectName', 'languages'],
};

describe('AI Project Analysis Engine (Milestone 05)', () => {
  it('supports OpenAI and Gemini providers with structured output validation and token tracking', async () => {
    const mockOpenAIFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(validPayload) } }],
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        }),
        { status: 200 },
      ),
    );
    const mockGeminiFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(validPayload) }] } }],
          usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 40, totalTokenCount: 120 },
        }),
        { status: 200 },
      ),
    );

    const selector = new ProviderSelector();
    selector.register(new OpenAIProvider('sk-test', 'gpt-4o-mini', mockOpenAIFetch as typeof fetch));
    selector.register(new GeminiProvider('AIza-test', 'gemini-2.5-flash', mockGeminiFetch as typeof fetch));

    const tracker = new TokenUsageTracker();
    const service = new ProjectAnalysisService(tracker);

    const openaiRes = await service.analyse(selector.select('openai'), baseManifest, [
      { filePath: 'package.json', excerpt: '{"name":"dev2linkedin"}' },
    ]);
    expect(openaiRes.provider).toBe('openai');
    expect(openaiRes.features[0].evidenceSource).toBe('package.json');

    const geminiRes = await service.analyse(selector.select('gemini'), baseManifest);
    expect(geminiRes.provider).toBe('gemini');
    expect(tracker.getTotalTokens()).toBe(270);
  });

  it('requires cloud consent and rejects invalid API keys or malformed JSON', async () => {
    const service = new ProjectAnalysisService();
    const provider = new OpenAIProvider('sk-test', 'gpt-4o-mini', (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), {
        status: 200,
      })) as typeof fetch);

    await expect(
      service.analyse(provider, { ...baseManifest, cloudConsentGranted: false }),
    ).rejects.toMatchObject({ code: 'consent_required' });

    await expect(service.analyse(provider, baseManifest)).rejects.toMatchObject({
      code: 'invalid_output',
    });

    const unauthProvider = new OpenAIProvider('', 'gpt-4o-mini');
    await expect(service.analyse(unauthProvider, baseManifest)).rejects.toBeInstanceOf(AIProviderError);
  });

  it('supports free-tier providers (Groq, OpenRouter, Hugging Face, Ollama) via createAIProvider', async () => {
    const mockOpenAICompatFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(validPayload) } }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }),
        { status: 200 },
      ),
    );
    const mockOllamaFetch = vi.fn(async () =>
      new Response(JSON.stringify({ message: { content: JSON.stringify(validPayload) } }), {
        status: 200,
      }),
    );

    const service = new ProjectAnalysisService();
    const groq = createAIProvider('groq', 'gsk_test', 'llama-3.3-70b-versatile', mockOpenAICompatFetch as typeof fetch);
    const openrouter = createAIProvider('openrouter', 'sk-or-test', undefined, mockOpenAICompatFetch as typeof fetch);
    const hf = createAIProvider('huggingface', 'hf_test', undefined, mockOpenAICompatFetch as typeof fetch);
    const ollama = createAIProvider('ollama', '', 'llama3.2', mockOllamaFetch as typeof fetch);

    expect((await service.analyse(groq, baseManifest)).provider).toBe('groq');
    expect((await service.analyse(openrouter, baseManifest)).provider).toBe('openrouter');
    expect((await service.analyse(hf, baseManifest)).provider).toBe('huggingface');
    expect((await service.analyse(ollama, baseManifest)).provider).toBe('ollama');
  });

  it('verifies API keys for all free and paid providers and rejects invalid ones', async () => {
    const okFetch = vi.fn(async () => new Response('{}', { status: 200 }));
    const badFetch = vi.fn(async () => new Response('invalid', { status: 401 }));

    for (const provider of ['gemini', 'groq', 'openrouter', 'huggingface', 'openai'] as const) {
      expect(await verifyProviderApiKey(provider, 'valid-key', okFetch as typeof fetch)).toEqual({
        valid: true,
      });
      const badRes = await verifyProviderApiKey(provider, 'bad-key', badFetch as typeof fetch);
      expect(badRes.valid).toBe(false);
      expect(badRes.reason).toContain('401');
    }

    expect(await verifyProviderApiKey('ollama', '', okFetch as typeof fetch)).toEqual({
      valid: true,
    });
    const badOllama = await verifyProviderApiKey(
      'ollama',
      '',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    );
    expect(badOllama.valid).toBe(false);
  });
});
