import { describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  appName: 'Antigravity IDE',
  uriScheme: 'antigravity',
  appHost: 'desktop',
  openExternal: vi.fn(async () => true),
}));

vi.mock('vscode', () => ({
  env: {
    get appName() {
      return mockState.appName;
    },
    get uriScheme() {
      return mockState.uriScheme;
    },
    get appHost() {
      return mockState.appHost;
    },
    openExternal: mockState.openExternal,
  },
  window: {
    createWebviewPanel: vi.fn(),
    registerWebviewViewProvider: vi.fn(),
  },
  Uri: {
    parse: (value: string) => ({ toString: () => value }),
  },
}));

import { IdeCompatibilityAdapter } from '../apps/extension/src/ideAdapter';

describe('IdeCompatibilityAdapter', () => {
  it('detects Antigravity IDE and public VS Code capabilities', () => {
    mockState.appName = 'Antigravity IDE';
    mockState.uriScheme = 'antigravity';
    const adapter = new IdeCompatibilityAdapter();
    const caps = adapter.detectCapabilities({
      secrets: { get: vi.fn(), store: vi.fn(), delete: vi.fn(), onDidChange: vi.fn() },
      globalState: { get: vi.fn(), update: vi.fn(), keys: vi.fn(), setKeysForSync: vi.fn() },
    } as never);

    expect(caps.hostKind).toBe('antigravity');
    expect(caps.webview).toBe(true);
    expect(caps.secretStorage).toBe(true);
    expect(caps.globalState).toBe(true);
    expect(caps.openExternal).toBe(true);
  });

  it('detects Visual Studio Code host and opens external URLs', async () => {
    mockState.appName = 'Visual Studio Code';
    mockState.uriScheme = 'vscode';
    const adapter = new IdeCompatibilityAdapter();
    const caps = adapter.detectCapabilities({} as never);

    expect(caps.hostKind).toBe('vscode');
    expect(caps.secretStorage).toBe(false);
    expect(caps.globalState).toBe(false);

    const ok = await adapter.openExternalUrl('https://www.linkedin.com/oauth/v2/authorization');
    expect(ok).toBe(true);
    expect(mockState.openExternal).toHaveBeenCalledTimes(1);
  });
});
