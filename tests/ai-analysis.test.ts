import { describe, expect, it, vi } from 'vitest';
import {
  AIProviderError,
  createAIProvider,
  fetchAvailableGeminiModels,
  fetchAvailableOllamaModels,
  GeminiProvider,
  OpenAIProvider,
  ProjectAnalysisService,
  ProviderSelector,
  TokenUsageTracker,
  verifyProviderApiKey,
} from '@dev2linkedin/ai-analysis';
import { AI_MODEL_CATALOG, type SanitizedProjectManifest } from '@dev2linkedin/shared-types';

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

  it('discovers live Gemini generateContent models and includes helpful 404 details', async () => {
    const modelsFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-3.6-flash',
              displayName: 'Gemini 3.6 Flash',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/embedding-001',
              displayName: 'Embedding',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const live = await fetchAvailableGeminiModels('AIza-test', modelsFetch as typeof fetch);
    expect(live).toHaveLength(1);
    expect(live[0].id).toBe('gemini-3.6-flash');

    const service = new ProjectAnalysisService();
    const notFoundProvider = new GeminiProvider(
      'AIza-test',
      'models/gemini-old',
      (async () =>
        new Response(
          JSON.stringify({ error: { message: 'models/gemini-old is not found for API version v1beta' } }),
          { status: 404 },
        )) as typeof fetch,
    );
    await expect(service.analyse(notFoundProvider, baseManifest)).rejects.toMatchObject({
      message: expect.stringContaining('Gemini HTTP 404'),
    });
  });

  it('extracts JSON from Gemini thought parts and prose/fenced LLM responses with retry', async () => {
    const mockGeminiThoughtFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: 'Let me analyze the architecture first...' },
                  { text: `Here is the analysis:\n\`\`\`json\n${JSON.stringify(validPayload)}\n\`\`\`` },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const tracker = new TokenUsageTracker();
    const service = new ProjectAnalysisService(tracker);
    const gem = new GeminiProvider('AIza-test', 'gemini-3.6-flash', mockGeminiThoughtFetch as typeof fetch);
    const res = await service.analyse(gem, baseManifest);
    expect(res.projectName).toBe('dev2linkedin');

    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: 'Sorry, let me explain...' } }] }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              { message: { content: `<think>ok</think>\nSummary:\n${JSON.stringify(validPayload)}\nThanks!` } },
            ],
          }),
          { status: 200 },
        ),
      );
    const openAiRetry = new OpenAIProvider('sk-test', 'gpt-4o-mini', retryFetch as typeof fetch);
    const retriedRes = await service.analyse(openAiRetry, baseManifest);
    expect(retriedRes.projectName).toBe('dev2linkedin');
    expect(retryFetch).toHaveBeenCalledTimes(2);
  });

  it('supports Ollama Cloud API key authentication, verification, and model discovery alongside local Ollama', async () => {
    const ollamaCatalog = AI_MODEL_CATALOG.find((p) => p.id === 'ollama');
    expect(ollamaCatalog?.supportsApiKey).toBe(true);
    expect(ollamaCatalog?.keyPortalUrl).toBe('https://ollama.com/settings/keys');
    expect(ollamaCatalog?.models.some((m) => m.id === 'deepseek-v4.1-flash')).toBe(true);

    const cloudFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toBe('https://ollama.com/v1/chat/completions');
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.Authorization).toBe('Bearer ollama-cloud-test-key');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(validPayload) } }],
          usage: { prompt_tokens: 15, completion_tokens: 25, total_tokens: 40 },
        }),
        { status: 200 },
      );
    });

    const service = new ProjectAnalysisService();
    const ollamaCloud = createAIProvider(
      'ollama',
      'ollama-cloud-test-key',
      'deepseek-v4.1-flash',
      cloudFetch as typeof fetch,
    );
    const analysis = await service.analyse(ollamaCloud, baseManifest);
    expect(analysis.provider).toBe('ollama');
    expect(cloudFetch).toHaveBeenCalledTimes(1);

    const verifyOk = await verifyProviderApiKey(
      'ollama',
      'ollama-cloud-test-key',
      cloudFetch as typeof fetch,
    );
    expect(verifyOk).toEqual({ valid: true });

    const verifyBad = await verifyProviderApiKey(
      'ollama',
      'bad-ollama-key',
      (async () => new Response('Unauthorized', { status: 401 })) as typeof fetch,
    );
    expect(verifyBad.valid).toBe(false);
    expect(verifyBad.reason).toContain('401');

    const modelsFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [{ id: 'gpt-oss:120b' }, { id: 'deepseek-v4.1-flash' }],
          models: [
            { slug: 'deepseek-v4.1-flash', display_name: 'deepseek-v4.1-flash', visibility: 'list', supported_in_api: true },
            { slug: 'hidden-model', display_name: 'hidden-model', visibility: 'hide', supported_in_api: false },
          ],
        }),
        { status: 200 },
      ),
    );
    const models = await fetchAvailableOllamaModels('ollama-cloud-test-key', modelsFetch as typeof fetch);
    expect(models.some((m) => m.id === 'deepseek-v4.1-flash')).toBe(true);
    expect(models.some((m) => m.id === 'hidden-model')).toBe(false);
    expect(models[0].id).toBe('deepseek-v4.1-flash');
  });

  it('instantiates and analyses cleanly for every provider and model in AI_MODEL_CATALOG', async () => {
    const mockFetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(validPayload) }] } }],
          }),
          { status: 200 },
        );
      }
      if (u.includes('/api/chat')) {
        return new Response(JSON.stringify({ message: { content: JSON.stringify(validPayload) } }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(validPayload) } }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }),
        { status: 200 },
      );
    });

    const service = new ProjectAnalysisService();
    let testedModels = 0;
    for (const entry of AI_MODEL_CATALOG) {
      for (const model of entry.models) {
        const key = entry.id === 'ollama' ? '' : 'test-key-123';
        const provider = createAIProvider(entry.id, key, model.id, mockFetch as typeof fetch);
        const res = await service.analyse(provider, baseManifest);
        expect(res.provider).toBe(entry.id);
        expect(res.projectName).toBe('dev2linkedin');
        testedModels += 1;
      }
    }
    expect(AI_MODEL_CATALOG.length).toBe(6);
    expect(testedModels).toBeGreaterThanOrEqual(20);
  });
});
