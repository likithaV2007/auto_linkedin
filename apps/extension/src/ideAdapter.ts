import * as vscode from 'vscode';

export type HostIdeKind = 'vscode' | 'antigravity' | 'vscode-compatible';

export interface IdeCapabilities {
  hostKind: HostIdeKind;
  appName: string;
  uriScheme: string;
  appHost: string;
  webview: boolean;
  secretStorage: boolean;
  globalState: boolean;
  openExternal: boolean;
}

/**
 * Thin compatibility adapter built strictly on public VS Code Extension APIs.
 * Allows Dev2Share to run from one shared codebase across VS Code,
 * standalone Antigravity IDE, and other VS Code-compatible editors.
 */
export class IdeCompatibilityAdapter {
  public detectCapabilities(context: vscode.ExtensionContext): IdeCapabilities {
    const appName = vscode.env?.appName ?? 'Unknown';
    const uriScheme = vscode.env?.uriScheme ?? 'vscode';
    const appHost = vscode.env?.appHost ?? 'desktop';

    const normalized = `${appName} ${uriScheme}`.toLowerCase();
    let hostKind: HostIdeKind = 'vscode-compatible';
    if (normalized.includes('antigravity')) {
      hostKind = 'antigravity';
    } else if (normalized.includes('visual studio code') || uriScheme === 'vscode') {
      hostKind = 'vscode';
    }

    return {
      hostKind,
      appName,
      uriScheme,
      appHost,
      webview:
        typeof vscode.window?.createWebviewPanel === 'function' &&
        typeof vscode.window?.registerWebviewViewProvider === 'function',
      secretStorage: Boolean(
        context.secrets &&
          typeof context.secrets.get === 'function' &&
          typeof context.secrets.store === 'function' &&
          typeof context.secrets.delete === 'function',
      ),
      globalState: Boolean(
        context.globalState &&
          typeof context.globalState.get === 'function' &&
          typeof context.globalState.update === 'function',
      ),
      openExternal: typeof vscode.env?.openExternal === 'function',
    };
  }

  public async openExternalUrl(url: string): Promise<boolean> {
    if (typeof vscode.env?.openExternal !== 'function') {
      return false;
    }
    return vscode.env.openExternal(vscode.Uri.parse(url));
  }
}
