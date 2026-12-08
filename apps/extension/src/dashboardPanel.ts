import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import type {
  DashboardState,
  ExtensionToWebviewMessage,
  NavSectionId,
} from '@dev2linkedin/shared-types';
import { validateWebviewMessage } from '@dev2linkedin/validation';
import { detectWorkspaceInfo } from './workspace';
import type { ExtensionLogger } from './logger';

export class DashboardPanelManager implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private activeSection: NavSectionId = 'dashboard';
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly logger: ExtensionLogger,
  ) {}

  public open(section?: NavSectionId): void {
    if (section) {
      this.activeSection = section;
    }

    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.One);
      this.postState();
      return;
    }

    const webviewDistUri = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview');

    this.panel = vscode.window.createWebviewPanel(
      'dev2linkedin.dashboard',
      'Dev2LinkedIn',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [webviewDistUri],
      },
    );

    this.panel.webview.html = this.getHtmlForWebview(this.panel.webview, webviewDistUri);

    this.panel.onDidDispose(
      () => {
        this.panel = undefined;
        this.logger.debug('Dashboard Webview panel disposed.');
      },
      null,
      this.disposables,
    );

    this.panel.webview.onDidReceiveMessage(
      (raw: unknown) => {
        this.handleWebviewMessage(raw);
      },
      null,
      this.disposables,
    );
  }

  public refreshState(): void {
    if (this.panel) {
      this.postState();
    }
  }

  private handleWebviewMessage(raw: unknown): void {
    const result = validateWebviewMessage(raw);
    if (!result.ok || !result.value) {
      this.logger.warn('Rejected invalid Webview message', result.error);
      this.postMessage({
        type: 'extension:error',
        message: result.error ?? 'Invalid message received from Webview.',
      });
      return;
    }

    const msg = result.value;
    switch (msg.type) {
      case 'webview:ready':
      case 'webview:refresh':
        this.postState();
        break;
      case 'webview:navigate':
        this.activeSection = msg.section;
        this.postState();
        break;
      case 'webview:runCommand':
        if (msg.command === 'analyseProject') {
          void vscode.commands.executeCommand('dev2linkedin.analyseProject');
        } else if (msg.command === 'generatePost') {
          void vscode.commands.executeCommand('dev2linkedin.generatePost');
        } else if (msg.command === 'openSettings') {
          void vscode.commands.executeCommand('dev2linkedin.openSettings');
        }
        break;
    }
  }

  private buildState(): DashboardState {
    const version =
      typeof this.context.extension.packageJSON?.version === 'string'
        ? this.context.extension.packageJSON.version
        : '0.1.0';

    return {
      productName: 'Dev2LinkedIn',
      extensionVersion: version,
      extensionStatus: 'active',
      activeSection: this.activeSection,
      workspace: detectWorkspaceInfo(),
      integrations: [
        {
          id: 'linkedin',
          name: 'LinkedIn',
          status: 'disconnected',
          detail: 'Not connected. Configure in LinkedIn Settings (Milestone 02+).',
        },
        {
          id: 'github',
          name: 'GitHub',
          status: 'disconnected',
          detail: 'Not connected. Configure in GitHub Studio (Milestone 02+).',
        },
        {
          id: 'ai-provider',
          name: 'AI Provider',
          status: 'disconnected',
          detail: 'Not connected. Configure provider credentials in General Settings.',
        },
      ],
      recentActivity: [
        {
          id: 'init-1',
          title: 'Dev2LinkedIn extension initialized',
          timestamp: new Date().toISOString(),
          category: 'system',
        },
      ],
      pendingApprovals: [],
      stats: {
        analysedProjects: 0,
        draftPosts: 0,
        pendingApprovals: 0,
        publishedPosts: 0,
      },
      lastUpdated: new Date().toISOString(),
    };
  }

  private postState(): void {
    this.postMessage({
      type: 'extension:state',
      payload: this.buildState(),
    });
  }

  private postMessage(message: ExtensionToWebviewMessage): void {
    if (this.panel) {
      void this.panel.webview.postMessage(message);
    }
  }

  private getHtmlForWebview(webview: vscode.Webview, webviewDistUri: vscode.Uri): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDistUri, 'index.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDistUri, 'index.css'));
    const nonce = crypto.randomBytes(16).toString('base64');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource}; connect-src 'none'; frame-src 'none';" />
  <link rel="stylesheet" href="${styleUri.toString()}" />
  <title>Dev2LinkedIn</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
  }

  public dispose(): void {
    this.panel?.dispose();
    while (this.disposables.length > 0) {
      this.disposables.pop()?.dispose();
    }
  }
}
