import type { AIModelOption, AIProviderId } from '@dev2linkedin/shared-types';
import {
  AIProviderError,
  type AICompletionRequest,
  type AICompletionResponse,
  type AIProvider,
} from './types';

export type FetchLike = typeof fetch;

async function extractHttpErrorDetail(res: Response): Promise<string> {
  try {
    const raw = await res.text();
    if (!raw) return '';
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
      if (typeof parsed.error === 'object' && parsed.error?.message) {
        return parsed.error.message;
      }
      if (typeof parsed.error === 'string') return parsed.error;
      if (parsed.message) return parsed.message;
    } catch {
      // plain text body
    }
    return raw.slice(0, 200).trim();
  } catch {
    return '';
  }
}

export class OpenAICompatibleProvider implements AIProvider {
  constructor(
    public readonly id: AIProviderId,
    public readonly displayName: string,
    private readonly endpointUrl: string,
    private readonly apiKey: string,
    private readonly defaultModel: string,
    private readonly fetcher: FetchLike = fetch,
  ) {}

  public async complete(request: AICompletionRequest): Promise<AICompletionResponse> {
    if (!this.apiKey || this.apiKey.trim().length === 0) {
      throw new AIProviderError('invalid_api_key', `${this.displayName} API key is not configured.`);
    }

    let res: Response;
    try {
      res = await this.fetcher(this.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: request.model ?? this.defaultModel,
          messages: [
            { role: 'system', content: request.systemPrompt },
            { role: 'user', content: request.userPrompt },
          ],
          response_format: { type: 'json_object' },
          max_tokens:
            this.id === 'ollama' ? Math.max(request.maxTokens ?? 4096, 8192) : (request.maxTokens ?? 4096),
        }),
      });
      if (res.status === 400) {
        // Retry without response_format for open-weights / router models that reject json_object
        res = await this.fetcher(this.endpointUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            model: request.model ?? this.defaultModel,
            messages: [
              { role: 'system', content: request.systemPrompt },
              { role: 'user', content: request.userPrompt },
            ],
            max_tokens:
              this.id === 'ollama' ? Math.max(request.maxTokens ?? 4096, 8192) : (request.maxTokens ?? 4096),
          }),
        });
      }
    } catch (err) {
      throw new AIProviderError(
        'network_error',
        `${this.displayName} network failure: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }

    if (res.status === 401 || res.status === 403) {
      const detail = await extractHttpErrorDetail(res);
      throw new AIProviderError(
        'invalid_api_key',
        detail ? `${this.displayName} API key rejected: ${detail}` : `${this.displayName} API key was rejected.`,
      );
    }
    if (res.status === 429) {
      throw new AIProviderError('rate_limit', `${this.displayName} rate limit exceeded.`, true);
    }
    if (res.status === 400) {
      const detail = await extractHttpErrorDetail(res);
      throw new AIProviderError(
        'context_limit',
        detail
          ? `${this.displayName} request rejected: ${detail}`
          : `${this.displayName} request rejected (check context limits).`,
      );
    }
    if (!res.ok) {
      const detail = await extractHttpErrorDetail(res);
      throw new AIProviderError(
        'network_error',
        detail ? `${this.displayName} HTTP ${res.status}: ${detail}` : `${this.displayName} HTTP ${res.status}`,
        res.status >= 500,
      );
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };

    const content = data.choices?.[0]?.message?.content ?? '';
    return {
      content,
      promptTokens: data.usage?.prompt_tokens ?? 0,
      completionTokens: data.usage?.completion_tokens ?? 0,
      totalTokens: data.usage?.total_tokens ?? 0,
    };
  }
}

export class OpenAIProvider extends OpenAICompatibleProvider {
  constructor(apiKey: string, model = 'gpt-4o-mini', fetcher: FetchLike = fetch) {
    super('openai', 'OpenAI', 'https://api.openai.com/v1/chat/completions', apiKey, model, fetcher);
  }
}

export class GroqProvider extends OpenAICompatibleProvider {
  constructor(apiKey: string, model = 'llama-3.3-70b-versatile', fetcher: FetchLike = fetch) {
    super('groq', 'Groq', 'https://api.groq.com/openai/v1/chat/completions', apiKey, model, fetcher);
  }
}

export class OpenRouterProvider extends OpenAICompatibleProvider {
  constructor(
    apiKey: string,
    model = 'meta-llama/llama-3.3-70b-instruct:free',
    fetcher: FetchLike = fetch,
  ) {
    super('openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1/chat/completions', apiKey, model, fetcher);
  }
}

export class HuggingFaceProvider extends OpenAICompatibleProvider {
  constructor(
    apiKey: string,
    model = 'Qwen/Qwen2.5-Coder-32B-Instruct',
    fetcher: FetchLike = fetch,
  ) {
    super(
      'huggingface',
      'Hugging Face',
      'https://router.huggingface.co/v1/chat/completions',
      apiKey,
      model,
      fetcher,
    );
  }
}

export class OllamaProvider implements AIProvider {
  public readonly id = 'ollama' as const;
  public readonly displayName = 'Ollama (Local)';

  constructor(
    private readonly model = 'llama3.2',
    private readonly baseUrl = 'http://localhost:11434',
    private readonly fetcher: FetchLike = fetch,
  ) {}

  public async complete(request: AICompletionRequest): Promise<AICompletionResponse> {
    let res: Response;
    try {
      res = await this.fetcher(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: request.model ?? this.model,
          format: 'json',
          stream: false,
          messages: [
            { role: 'system', content: request.systemPrompt },
            { role: 'user', content: request.userPrompt },
          ],
        }),
      });
    } catch (err) {
      throw new AIProviderError(
        'network_error',
        `Ollama local server unreachable at ${this.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }

    if (!res.ok) {
      throw new AIProviderError('network_error', `Ollama HTTP ${res.status}`, res.status >= 500);
    }

    const data = (await res.json()) as { message?: { content?: string } };
    return {
      content: data.message?.content ?? '',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    };
  }
}

export class GeminiProvider implements AIProvider {
  public readonly id = 'gemini' as const;
  public readonly displayName = 'Google Gemini';

  constructor(
    private readonly apiKey: string,
    private readonly model = 'gemini-3.6-flash',
    private readonly fetcher: FetchLike = fetch,
  ) {}

  public async complete(request: AICompletionRequest): Promise<AICompletionResponse> {
    if (!this.apiKey || this.apiKey.trim().length === 0) {
      throw new AIProviderError('invalid_api_key', 'Gemini API key is not configured.');
    }

    const normalizedModel = (request.model ?? this.model).trim().replace(/^models\//, '') || 'gemini-3.6-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(normalizedModel)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    let res: Response;
    try {
      res = await this.fetcher(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: request.systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: request.userPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            maxOutputTokens: Math.max(request.maxTokens ?? 4096, 8192),
          },
        }),
      });
    } catch (err) {
      throw new AIProviderError(
        'network_error',
        `Gemini network failure: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }

    if (res.status === 401 || res.status === 403) {
      const detail = await extractHttpErrorDetail(res);
      throw new AIProviderError(
        'invalid_api_key',
        detail ? `Gemini API key rejected: ${detail}` : 'Gemini API key was rejected.',
      );
    }
    if (res.status === 429) {
      throw new AIProviderError('rate_limit', 'Gemini rate limit exceeded.', true);
    }
    if (!res.ok) {
      const detail = await extractHttpErrorDetail(res);
      const hint =
        res.status === 404
          ? `Model "${normalizedModel}" was not found or is restricted on your API key (${detail || 'choose an active Gemini 3.x model in the Model dropdown'}).`
          : detail || `Gemini HTTP ${res.status}`;
      throw new AIProviderError('network_error', `Gemini HTTP ${res.status}: ${hint}`, res.status >= 500);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const answerParts = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text!);
    const content =
      answerParts.length > 0
        ? answerParts.join('\n')
        : parts.map((p) => p.text ?? '').join('\n');
    return {
      content,
      promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
      completionTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
      totalTokens: data.usageMetadata?.totalTokenCount ?? 0,
    };
  }
}

export class ProviderSelector {
  private readonly providers = new Map<AIProviderId, AIProvider>();

  public register(provider: AIProvider): void {
    this.providers.set(provider.id, provider);
  }

  public select(providerId: AIProviderId): AIProvider {
    const provider = this.providers.get(providerId);
    if (!provider) {
      throw new AIProviderError('unsupported_provider', `Provider "${providerId}" is not configured.`);
    }
    return provider;
  }
}

export function createAIProvider(
  providerId: AIProviderId,
  apiKey: string,
  model?: string,
  fetcher: FetchLike = fetch,
): AIProvider {
  switch (providerId) {
    case 'gemini':
      return new GeminiProvider(apiKey, model ?? 'gemini-3.6-flash', fetcher);
    case 'groq':
      return new GroqProvider(apiKey, model ?? 'llama-3.3-70b-versatile', fetcher);
    case 'openrouter':
      return new OpenRouterProvider(
        apiKey,
        model ?? 'meta-llama/llama-3.3-70b-instruct:free',
        fetcher,
      );
    case 'huggingface':
      return new HuggingFaceProvider(apiKey, model ?? 'Qwen/Qwen2.5-Coder-32B-Instruct', fetcher);
    case 'ollama':
      if (apiKey && apiKey.trim().length > 0) {
        return new OpenAICompatibleProvider(
          'ollama',
          'Ollama Cloud',
          'https://ollama.com/v1/chat/completions',
          apiKey.trim(),
          model ?? 'deepseek-v4.1-flash',
          fetcher,
        );
      }
      return new OllamaProvider(model ?? 'llama3.2', 'http://localhost:11434', fetcher);
    case 'openai':
      return new OpenAIProvider(apiKey, model ?? 'gpt-4o-mini', fetcher);
    default:
      throw new AIProviderError('unsupported_provider', `Unsupported AI provider: ${String(providerId)}`);
  }
}

export async function fetchAvailableGeminiModels(
  apiKey: string,
  fetcher: FetchLike = fetch,
): Promise<AIModelOption[]> {
  const trimmed = apiKey.trim();
  if (!trimmed) return [];
  try {
    const res = await fetcher(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(trimmed)}`,
      { signal: AbortSignal.timeout(6000) },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    const rawFiltered = (data.models ?? [])
      .filter(
        (m) =>
          typeof m.name === 'string' &&
          m.name.startsWith('models/gemini-') &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          !/(?:embedding|imagen|tts|native-audio|image|aqa|vision|bisect|gemini-1\.|gemini-2\.0|gemini-2\.5-(?:flash|pro)$)/i.test(
            m.name,
          ),
      )
      .map((m) => {
        const id = m.name!.replace(/^models\//, '');
        return {
          id,
          label: m.displayName ? `${m.displayName} (${id})` : id,
          isFree: true,
        };
      });

    // Prioritize current active Flash text models first
    rawFiltered.sort((a, b) => {
      const score = (id: string) =>
        (/flash/i.test(id) && !/lite|8b/i.test(id) ? 30 : /flash/i.test(id) ? 20 : 10) +
        (/gemini-4/i.test(id) ? 25 : /gemini-3/i.test(id) ? 20 : /gemini-2\.5/i.test(id) ? 5 : 0);
      return score(b.id) - score(a.id);
    });

    return rawFiltered;
  } catch {
    return [];
  }
}

export async function fetchAvailableOllamaModels(
  apiKey: string,
  fetcher: FetchLike = fetch,
): Promise<AIModelOption[]> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    try {
      const res = await fetcher('http://localhost:11434/api/tags', {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        models?: Array<{ name?: string; model?: string }>;
      };
      return (data.models ?? [])
        .map((m) => m.name ?? m.model ?? '')
        .filter((id) => id.length > 0)
        .map((id) => ({ id, label: `${id} (Local Ollama)`, isFree: true }));
    } catch {
      return [];
    }
  }

  try {
    const res = await fetcher('https://ollama.com/v1/models', {
      headers: { Authorization: `Bearer ${trimmed}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{ id?: string }>;
      models?: Array<{
        slug?: string;
        display_name?: string;
        visibility?: string;
        supported_in_api?: boolean;
      }>;
    };

    const metaBySlug = new Map(
      (data.models ?? [])
        .filter((m) => typeof m.slug === 'string')
        .map((m) => [m.slug!, m]),
    );

    const ids = new Set<string>();
    for (const item of data.data ?? []) {
      if (item.id) ids.add(item.id);
    }
    for (const item of data.models ?? []) {
      if (item.slug && item.visibility !== 'hide' && item.supported_in_api !== false) {
        ids.add(item.slug);
      }
    }

    const options: AIModelOption[] = [];
    for (const id of ids) {
      const meta = metaBySlug.get(id);
      if (meta && (meta.visibility === 'hide' || meta.supported_in_api === false)) {
        continue;
      }
      options.push({
        id,
        label: meta?.display_name ? `${meta.display_name} (Ollama Cloud)` : `${id} (Ollama Cloud)`,
        isFree: true,
      });
    }

    options.sort((a, b) => {
      const score = (id: string) =>
        (id === 'deepseek-v4.1-flash' ? 100 : 0) +
        (/flash/i.test(id) ? 30 : /code/i.test(id) ? 20 : 10);
      return score(b.id) - score(a.id);
    });

    return options;
  } catch {
    return [];
  }
}

export async function verifyProviderApiKey(
  providerId: AIProviderId,
  apiKey: string,
  fetcher: FetchLike = fetch,
): Promise<{ valid: boolean; reason?: string }> {
  const trimmed = apiKey.trim();
  if (providerId === 'ollama') {
    if (!trimmed) {
      try {
        const res = await fetcher('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(3000) });
        return res.ok ? { valid: true } : { valid: false, reason: `Ollama returned HTTP ${res.status}` };
      } catch {
        return {
          valid: false,
          reason:
            'Ollama is not running on http://localhost:11434. Start local Ollama or enter your Ollama Cloud API key.',
        };
      }
    }

    try {
      const res = await fetcher('https://ollama.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${trimmed}`,
        },
        body: JSON.stringify({
          model: 'deepseek-v4.1-flash',
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok || res.status === 429) {
        return { valid: true };
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return { valid: false, reason: `API key rejected (HTTP ${res.status}).` };
      }
      return { valid: false, reason: `Verification failed (HTTP ${res.status}).` };
    } catch (err) {
      return {
        valid: false,
        reason: `Network error while verifying key: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (!trimmed) {
    return { valid: false, reason: 'API key cannot be empty.' };
  }

  try {
    let res: Response;
    if (providerId === 'gemini') {
      res = await fetcher(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(trimmed)}`,
        { signal: AbortSignal.timeout(6000) },
      );
    } else if (providerId === 'groq') {
      res = await fetcher('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${trimmed}` },
        signal: AbortSignal.timeout(6000),
      });
    } else if (providerId === 'openrouter') {
      res = await fetcher('https://openrouter.ai/api/v1/auth/key', {
        headers: { Authorization: `Bearer ${trimmed}` },
        signal: AbortSignal.timeout(6000),
      });
    } else if (providerId === 'huggingface') {
      res = await fetcher('https://huggingface.co/api/whoami-v2', {
        headers: { Authorization: `Bearer ${trimmed}` },
        signal: AbortSignal.timeout(6000),
      });
    } else {
      res = await fetcher('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${trimmed}` },
        signal: AbortSignal.timeout(6000),
      });
    }

    if (res.ok) return { valid: true };
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return { valid: false, reason: `API key rejected (HTTP ${res.status}).` };
    }
    return { valid: false, reason: `Verification failed (HTTP ${res.status}).` };
  } catch (err) {
    return {
      valid: false,
      reason: `Network error while verifying key: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
