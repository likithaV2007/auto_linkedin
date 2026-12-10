import { describe, expect, it, vi, beforeEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

const {
  registeredCommands,
  showErrorMessage,
  showInformationMessage,
  showWarningMessage,
  createTreeView,
  registerWebviewViewProvider,
  createOutputChannel,
  getMockWorkspaceFolders,
  setMockWorkspaceFolders,
  panelMessages,
  setReceiveHandler,
  getReceiveHandler,
} = vi.hoisted(() => {
  let folders: Array<{ name: string; uri: { fsPath: string } }> | undefined = [
    { name: 'auto_linkedin', uri: { fsPath: '/tmp/auto_linkedin' } },
  ];
  let receiveHandler: ((msg: unknown) => void) | undefined;
  return {
    registeredCommands: new Map<string, (...args: unknown[]) => unknown>(),
    panelMessages: [] as unknown[],
    setReceiveHandler: (fn: (msg: unknown) => void) => {
      receiveHandler = fn;
    },
    getReceiveHandler: () => receiveHandler,
    showErrorMessage: vi.fn(),
    showInformationMessage: vi.fn(),
    showWarningMessage: vi.fn(async () => undefined),
    createTreeView: vi.fn(() => ({ dispose: vi.fn() })),
    registerWebviewViewProvider: vi.fn(() => ({ dispose: vi.fn() })),
    createOutputChannel: vi.fn(() => ({
      appendLine: vi.fn(),
      show: vi.fn(),
      dispose: vi.fn(),
    })),
    getMockWorkspaceFolders: () => folders,
    setMockWorkspaceFolders: (next: Array<{ name: string; uri: { fsPath: string } }> | undefined) => {
      folders = next;
    },
  };
});

vi.mock('vscode', () => ({
  env: {
    appName: 'Visual Studio Code',
    uriScheme: 'vscode',
    appHost: 'desktop',
    openExternal: vi.fn(async () => true),
  },
  window: {
    createTreeView,
    registerWebviewViewProvider,
    createOutputChannel,
    showErrorMessage,
    showInformationMessage,
    showWarningMessage,
    createWebviewPanel: vi.fn(() => ({
      webview: {
        html: '',
        cspSource: 'vscode-webview://test',
        asWebviewUri: (uri: { fsPath: string }) => uri,
        postMessage: vi.fn((m: unknown) => {
          panelMessages.push(m);
        }),
        onDidReceiveMessage: vi.fn((fn: (msg: unknown) => void) => {
          setReceiveHandler(fn);
          return { dispose: vi.fn() };
        }),
      },
      reveal: vi.fn(),
      onDidDispose: vi.fn(() => ({ dispose: vi.fn() })),
      dispose: vi.fn(),
    })),
  },
  commands: {
    registerCommand: vi.fn((name: string, handler: (...args: unknown[]) => unknown) => {
      registeredCommands.set(name, handler);
      return { dispose: vi.fn() };
    }),
    executeCommand: vi.fn(),
  },
  workspace: {
    get workspaceFolders() {
      return getMockWorkspaceFolders();
    },
    name: 'auto_linkedin',
    getConfiguration: vi.fn(() => ({
      get: (_key: string, defaultValue: unknown) => defaultValue,
    })),
    onDidChangeWorkspaceFolders: vi.fn(() => ({ dispose: vi.fn() })),
    onDidChangeConfiguration: vi.fn(() => ({ dispose: vi.fn() })),
  },
  Uri: {
    joinPath: (base: { fsPath: string }, ...parts: string[]) => ({
      fsPath: [base.fsPath, ...parts].join('/'),
      toString: () => [base.fsPath, ...parts].join('/'),
    }),
    file: (fsPath: string) => ({
      fsPath,
      toString: () => fsPath,
    }),
  },
  ViewColumn: { One: 1 },
  TreeItem: class {
    constructor(public label: string) {}
  },
  TreeItemCollapsibleState: { None: 0 },
  EventEmitter: class {
    event = vi.fn();
    fire = vi.fn();
  },
}));

import { activate, deactivate } from '../apps/extension/src/extension';
import { Dev2LinkedInSidebarProvider } from '../apps/extension/src/sidebar';
import { detectWorkspaceInfo } from '../apps/extension/src/workspace';

describe('Dev2LinkedIn Extension Core', () => {
  beforeEach(() => {
    registeredCommands.clear();
    panelMessages.length = 0;
    vi.clearAllMocks();
    setMockWorkspaceFolders([{ name: 'auto_linkedin', uri: { fsPath: '/tmp/auto_linkedin' } }]);
  });

  it('activates, registers all 5 public commands, and creates the sidebar tree view', () => {
    const context = {
      subscriptions: [],
      extensionUri: { fsPath: '/ext' },
      extension: { packageJSON: { version: '0.1.0' } },
    } as unknown as Parameters<typeof activate>[0];

    activate(context);

    expect(registerWebviewViewProvider).toHaveBeenCalledWith(
      'dev2linkedin.navigationView',
      expect.any(Dev2LinkedInSidebarProvider),
    );
    expect(registeredCommands.has('dev2linkedin.openDashboard')).toBe(true);
    expect(registeredCommands.has('dev2linkedin.analyseProject')).toBe(true);
    expect(registeredCommands.has('dev2linkedin.generatePost')).toBe(true);
    expect(registeredCommands.has('dev2linkedin.openHistory')).toBe(true);
    expect(registeredCommands.has('dev2linkedin.openSettings')).toBe(true);

    deactivate();
  });

  it('resolves the sidebar WebviewView with the Dev2Share UI', () => {
    const provider = new Dev2LinkedInSidebarProvider('0.1.0');
    const mockWebviewView = {
      webview: {
        options: {},
        cspSource: 'vscode-webview://test',
        html: '',
        postMessage: vi.fn(),
        onDidReceiveMessage: vi.fn(),
      },
    } as unknown as Parameters<Dev2LinkedInSidebarProvider['resolveWebviewView']>[0];

    provider.resolveWebviewView(mockWebviewView);
    expect(mockWebviewView.webview.html).toContain('Dev2Share');
    expect(mockWebviewView.webview.html).toContain('Project Analysis');
    expect(mockWebviewView.webview.html).toContain('Preview &amp; Publish');
    expect(mockWebviewView.webview.html).toContain('LinkedIn Account');
  });

  it('detects workspace availability accurately', () => {
    const available = detectWorkspaceInfo();
    expect(available.available).toBe(true);
    expect(available.name).toBe('auto_linkedin');

    setMockWorkspaceFolders(undefined);
    const unavailable = detectWorkspaceInfo();
    expect(unavailable.available).toBe(false);
    expect(unavailable.detectedProject).toBeNull();
  });

  it('handles command errors gracefully without crashing', async () => {
    const context = {
      subscriptions: [],
      extensionUri: { fsPath: '/ext' },
      extension: { packageJSON: { version: '0.1.0' } },
    } as unknown as Parameters<typeof activate>[0];

    activate(context);
    showInformationMessage.mockImplementationOnce(() => {
      throw new Error('Simulated UI failure');
    });

    const handler = registeredCommands.get('dev2linkedin.generatePost');
    await handler?.();

    expect(showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining('Simulated UI failure'),
    );
  });

  it('blocks Analyse Project with a popup when no API key is configured', async () => {
    const context = {
      subscriptions: [],
      extensionUri: { fsPath: '/ext' },
      extension: { packageJSON: { version: '0.1.0' } },
      secrets: { get: vi.fn(async () => undefined), store: vi.fn(), delete: vi.fn() },
      globalState: { get: vi.fn(), update: vi.fn() },
    } as unknown as Parameters<typeof activate>[0];

    activate(context);
    const handler = registeredCommands.get('dev2linkedin.analyseProject');
    await handler?.();

    expect(showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining('Please provide an API key'),
      { modal: true },
      'Enter API Key',
      'Get API Key',
    );
    expect(showInformationMessage).not.toHaveBeenCalled();
  });

  it('aborts Analyse Project with a modal error popup and no default details when AI throws', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'd2s-ext-err-'));
    await fs.writeFile(path.join(tmpDir, 'package.json'), '{"name":"demo-app","dependencies":{"react":"19.0.0"}}');
    setMockWorkspaceFolders([{ name: 'demo-app', uri: { fsPath: tmpDir } }]);

    const context = {
      subscriptions: [],
      extensionUri: { fsPath: '/ext' },
      extension: { packageJSON: { version: '0.1.0' } },
      secrets: { get: vi.fn(async () => 'AIza-test-key'), store: vi.fn(), delete: vi.fn() },
      globalState: { get: vi.fn(), update: vi.fn() },
    } as unknown as Parameters<typeof activate>[0];

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: 'Model not found' } }), { status: 404 }),
    ) as typeof fetch;

    try {
      activate(context);
      const handler = registeredCommands.get('dev2linkedin.analyseProject');
      const res = (await handler?.()) as unknown;
      expect(res).toBeUndefined();
      expect(showErrorMessage).toHaveBeenCalledWith(
        expect.stringContaining('AI analysis failed'),
        { modal: true },
      );
      expect(showInformationMessage).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = origFetch;
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('uses saved Ollama Cloud API key from SecretStorage when Ollama provider is active', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'd2s-ext-ollama-'));
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      '{"name":"ollama-demo","description":"API demo","dependencies":{"express":"^5.0.0"}}',
    );
    setMockWorkspaceFolders([{ name: 'ollama-demo', uri: { fsPath: tmpDir } }]);

    const context = {
      subscriptions: [],
      extensionUri: { fsPath: '/ext' },
      extension: { packageJSON: { version: '0.1.0' } },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === 'dev2linkedin.aiKey.ollama' ? 'ollama-cloud-secret' : undefined,
        ),
        store: vi.fn(),
        delete: vi.fn(),
      },
      globalState: {
        get: vi.fn((key: string) =>
          key === 'dev2linkedin.aiProvider'
            ? 'ollama'
            : key === 'dev2linkedin.aiModel'
              ? 'deepseek-v4.1-flash'
              : undefined,
        ),
        update: vi.fn(),
      },
    } as unknown as Parameters<typeof activate>[0];

    const origFetch = globalThis.fetch;
    const seenUrls: string[] = [];
    let seenAuthHeader = '';
    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      seenUrls.push(url);
      if (url === 'https://ollama.com/v1/models') {
        return new Response(
          JSON.stringify({ data: [{ id: 'deepseek-v4.1-flash' }] }),
          { status: 200 },
        );
      }
      const headers = init?.headers as Record<string, string> | undefined;
      seenAuthHeader = headers?.Authorization ?? '';
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  projectIdentity: { name: 'ollama-demo', type: 'express', purpose: 'API demo', platform: ['Node.js'] },
                  projectName: 'ollama-demo',
                  projectCategory: 'Backend API',
                  executiveSummary: 'ollama-demo is an Express backend API verified from package.json.',
                  description: 'Express API service.',
                  problemSolved: 'Serves API endpoints.',
                  targetUsers: ['Developers'],
                  userWorkflow: ['Start Express server'],
                  mainTechnologies: ['Node.js'],
                  frameworks: ['Express'],
                  architecture: 'Single-service backend',
                  features: [{ claim: 'Express HTTP API', evidenceSource: 'package.json', confidence: 'Confirmed' }],
                  backendComponents: ['package.json'],
                  frontendComponents: [],
                  integrations: [],
                  limitations: [],
                  deploymentInfo: null,
                  evidenceSources: ['package.json'],
                  missingInformation: [],
                  securityWarnings: [],
                  showcaseReadiness: 'ready',
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    try {
      activate(context);
      const handler = registeredCommands.get('dev2linkedin.analyseProject');
      await handler?.();
      expect(seenUrls).toContain('https://ollama.com/v1/chat/completions');
      expect(seenAuthHeader).toBe('Bearer ollama-cloud-secret');
      expect(showErrorMessage).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = origFetch;
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('emits Preparing LinkedIn Post loading progress stages and clears loading when finished', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'd2s-ext-post-'));
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      '{"name":"post-progress-demo","description":"Demo app","dependencies":{"react":"^19.0.0"}}',
    );
    setMockWorkspaceFolders([{ name: 'post-progress-demo', uri: { fsPath: tmpDir } }]);

    const context = {
      subscriptions: [],
      extensionUri: { fsPath: '/ext' },
      extension: { packageJSON: { version: '0.1.0' } },
      secrets: { get: vi.fn(async () => undefined), store: vi.fn(), delete: vi.fn() },
      globalState: { get: vi.fn(), update: vi.fn() },
    } as unknown as Parameters<typeof activate>[0];

    try {
      activate(context);
      const openHandler = registeredCommands.get('dev2linkedin.openDashboard');
      await openHandler?.();
      const receive = getReceiveHandler();
      expect(receive).toBeDefined();

      // Trigger initial workspace scan via webview:refresh so a project is selected
      receive?.({ type: 'webview:refresh' });
      for (let i = 0; i < 60; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        const hasProject = panelMessages.some(
          (m) =>
            typeof m === 'object' &&
            m !== null &&
            (m as { type?: string; payload?: { detectedProjects?: unknown[] } }).type === 'extension:state' &&
            ((m as { payload?: { detectedProjects?: unknown[] } }).payload?.detectedProjects?.length ?? 0) > 0,
        );
        if (hasProject) break;
      }

      panelMessages.length = 0;
      receive?.({
        type: 'webview:generatePost',
        style: 'professional-announcement',
        tone: 'professional',
      });

      // Wait for async handleGeneratePost promise microtasks to flush
      for (let i = 0; i < 60; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        const hasStop = panelMessages.some(
          (m) =>
            typeof m === 'object' &&
            m !== null &&
            (m as { type?: string }).type === 'extension:loading' &&
            (m as { isLoading?: boolean }).isLoading === false,
        );
        if (hasStop) break;
      }

      const loadingMsgs = panelMessages.filter(
        (m) =>
          typeof m === 'object' &&
          m !== null &&
          (m as { type?: string }).type === 'extension:loading',
      ) as Array<{ isLoading: boolean; title?: string; progress?: number }>;

      expect(loadingMsgs.some((m) => m.isLoading && m.title === 'Preparing LinkedIn Post')).toBe(true);
      expect(loadingMsgs.some((m) => m.isLoading && m.progress === 100)).toBe(true);
      expect(loadingMsgs[loadingMsgs.length - 1]?.isLoading).toBe(false);

      const finalState = [...panelMessages]
        .reverse()
        .find(
          (m) =>
            typeof m === 'object' &&
            m !== null &&
            (m as { type?: string }).type === 'extension:state',
        ) as { payload?: { activeSection?: string; postDrafts?: unknown[] } } | undefined;

      expect(finalState?.payload?.activeSection).toBe('post-studio');
      expect(finalState?.payload?.postDrafts?.length).toBeGreaterThan(0);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
