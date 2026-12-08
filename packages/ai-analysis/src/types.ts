import type { AIProviderId } from '@dev2linkedin/shared-types';

export type AIErrorCode =
  | 'invalid_api_key'
  | 'rate_limit'
  | 'network_error'
  | 'invalid_output'
  | 'context_limit'
  | 'unsupported_provider'
  | 'consent_required'
  | 'empty_project';

export class AIProviderError extends Error {
  constructor(
    public readonly code: AIErrorCode,
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'AIProviderError';
  }
}

export interface AICompletionRequest {
  systemPrompt: string;
  userPrompt: string;
  model?: string;
  maxTokens?: number;
}

export interface AICompletionResponse {
  content: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AIProvider {
  readonly id: AIProviderId;
  readonly displayName: string;
  complete(request: AICompletionRequest): Promise<AICompletionResponse>;
}

export interface TokenUsageRecord {
  provider: AIProviderId;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  timestamp: string;
}
