import type { AIProviderId } from '@dev2linkedin/shared-types';
import {
  AIProviderError,
  type AICompletionRequest,
  type AICompletionResponse,
  type AIProvider,
} from './types';

export type FetchLike = typeof fetch;

export class OpenAIProvider implements AIProvider {
  public readonly id = 'openai' as const;
  public readonly displayName = 'OpenAI';

  constructor(
    private readonly apiKey: string,
    private readonly model = 'gpt-4o-mini',
    private readonly fetcher: FetchLike = fetch,
  ) {}

  public async complete(request: AICompletionRequest): Promise<AICompletionResponse> {
    if (!this.apiKey || this.apiKey.trim().length === 0) {
      throw new AIProviderError('invalid_api_key', 'OpenAI API key is not configured.');
    }

    let res: Response;
    try {
      res = await this.fetcher('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: request.model ?? this.model,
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
        `OpenAI network failure: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }

    if (res.status === 401 || res.status === 403) {
      throw new AIProviderError('invalid_api_key', 'OpenAI API key was rejected.');
    }
    if (res.status === 429) {
      throw new AIProviderError('rate_limit', 'OpenAI rate limit exceeded.', true);
    }
    if (res.status === 400) {
      throw new AIProviderError('context_limit', 'OpenAI request rejected (check context limits).');
    }
    if (!res.ok) {
      throw new AIProviderError('network_error', `OpenAI HTTP ${res.status}`, res.status >= 500);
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
