import type { AIProviderId } from '@dev2linkedin/shared-types';
import {
  AIProviderError,
  type AICompletionRequest,
  type AICompletionResponse,
  type AIProvider,
} from './types';

export type FetchLike = typeof fetch;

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
          max_tokens: request.maxTokens ?? 1200,
        }),
      });
    } catch (err) {
      throw new AIProviderError(
        'network_error',
        `${this.displayName} network failure: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }

    if (res.status === 401 || res.status === 403) {
      throw new AIProviderError('invalid_api_key', `${this.displayName} API key was rejected.`);
    }
    if (res.status === 429) {
      throw new AIProviderError('rate_limit', `${this.displayName} rate limit exceeded.`, true);
    }
    if (res.status === 400) {
      throw new AIProviderError('context_limit', `${this.displayName} request rejected (check context limits).`);
    }
    if (!res.ok) {
      throw new AIProviderError('network_error', `${this.displayName} HTTP ${res.status}`, res.status >= 500);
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
    private readonly model = 'gemini-2.5-flash',
    private readonly fetcher: FetchLike = fetch,
  ) {}

  public async complete(request: AICompletionRequest): Promise<AICompletionResponse> {
    if (!this.apiKey || this.apiKey.trim().length === 0) {
      throw new AIProviderError('invalid_api_key', 'Gemini API key is not configured.');
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${request.model ?? this.model}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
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
            maxOutputTokens: request.maxTokens ?? 1200,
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
      throw new AIProviderError('invalid_api_key', 'Gemini API key was rejected.');
    }
    if (res.status === 429) {
      throw new AIProviderError('rate_limit', 'Gemini rate limit exceeded.', true);
    }
    if (!res.ok) {
      throw new AIProviderError('network_error', `Gemini HTTP ${res.status}`, res.status >= 500);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };

    const content = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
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
      return new GeminiProvider(apiKey, model ?? 'gemini-2.5-flash', fetcher);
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
      return new OllamaProvider(model ?? 'llama3.2', 'http://localhost:11434', fetcher);
    case 'openai':
      return new OpenAIProvider(apiKey, model ?? 'gpt-4o-mini', fetcher);
    default:
      throw new AIProviderError('unsupported_provider', `Unsupported AI provider: ${String(providerId)}`);
  }
}

export async function verifyProviderApiKey(
  providerId: AIProviderId,
  apiKey: string,
  fetcher: FetchLike = fetch,
): Promise<{ valid: boolean; reason?: string }> {
  const trimmed = apiKey.trim();
  if (providerId === 'ollama') {
    try {
      const res = await fetcher('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(3000) });
      return res.ok ? { valid: true } : { valid: false, reason: `Ollama returned HTTP ${res.status}` };
    } catch {
      return { valid: false, reason: 'Ollama is not running on http://localhost:11434.' };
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
