import { describe, expect, it, vi, beforeEach } from 'vitest';

const {
  registeredCommands,
  showErrorMessage,
  showInformationMessage,
  createTreeView,
  createOutputChannel,
  getMockWorkspaceFolders,
  setMockWorkspaceFolders,
} = vi.hoisted(() => {
  let folders: Array<{ name: string; uri: { fsPath: string } }> | undefined = [
    { name: 'auto_linkedin', uri: { fsPath: '/tmp/auto_linkedin' } },
  ];
  return {
    registeredCommands: new Map<string, (...args: unknown[]) => unknown>(),
    showErrorMessage: vi.fn(),
    showInformationMessage: vi.fn(),
    createTreeView: vi.fn(() => ({ dispose: vi.fn() })),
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
  window: {
    createTreeView,
    createOutputChannel,
    showErrorMessage,
    showInformationMessage,
    createWebviewPanel: vi.fn(() => ({
      webview: {
        html: '',
        cspSource: 'vscode-webview://test',
        asWebviewUri: (uri: { fsPath: string }) => uri,
        postMessage: vi.fn(),
        onDidReceiveMessage: vi.fn(() => ({ dispose: vi.fn() })),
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

    expect(createTreeView).toHaveBeenCalledWith(
      'dev2linkedin.navigationView',
      expect.objectContaining({ showCollapseAll: false }),
    );
    expect(registeredCommands.has('dev2linkedin.openDashboard')).toBe(true);
    expect(registeredCommands.has('dev2linkedin.analyseProject')).toBe(true);
    expect(registeredCommands.has('dev2linkedin.generatePost')).toBe(true);
    expect(registeredCommands.has('dev2linkedin.openHistory')).toBe(true);
    expect(registeredCommands.has('dev2linkedin.openSettings')).toBe(true);

    deactivate();
  });

  it('provides all 10 navigation items in the sidebar', () => {
    const provider = new Dev2LinkedInSidebarProvider();
    const items = provider.getChildren();
    expect(items).toHaveLength(10);
    expect(items.map((i) => i.label)).toEqual([
      'Dashboard',
      'Current Project',
      'Project Analysis',
      'GitHub Studio',
      'Media Studio',
      'Post Studio',
      'Approval Center',
      'LinkedIn Settings',
      'Publishing History',
      'General Settings',
    ]);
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
});
