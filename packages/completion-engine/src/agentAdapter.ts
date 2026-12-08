import type { CompletionSignal } from '@dev2linkedin/shared-types';

export interface AgentIntegrationAdapter {
  readonly id: string;
  readonly name: string;
  isAvailable(): boolean;
  getStatusMessage(): string;
  subscribe(onSignal: (signal: CompletionSignal) => void): () => void;
}

/**
 * Default safe adapter when no documented Antigravity agent completion hook
 * is available in the current environment.
 */
export class NullAntigravityAgentAdapter implements AgentIntegrationAdapter {
  public readonly id = 'antigravity-agent';
  public readonly name = 'Antigravity Agent Adapter';

  public isAvailable(): boolean {
    return false;
  }

  public getStatusMessage(): string {
    return 'Disabled: No documented Antigravity agent completion hook is available.';
  }

  public subscribe(_onSignal: (signal: CompletionSignal) => void): () => void {
    return () => undefined;
  }
}
