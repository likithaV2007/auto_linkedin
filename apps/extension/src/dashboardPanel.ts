import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import type {
  AIProviderId,
  CompletionEvent,
  DashboardState,
  ExtensionToWebviewMessage,
  GitHubUploadManifest,
  NavSectionId,
  ProjectAnalysisResult,
  ProjectManifest,
  SecurityReport,
} from '@dev2linkedin/shared-types';
import { validateWebviewMessage } from '@dev2linkedin/validation';
import { scanWorkspace } from '@dev2linkedin/project-detection';
import {
  buildSanitizedProjectManifest,
  SecurityScanCache,
  SecurityScanner,
} from '@dev2linkedin/security-scanner';
import { DraftManager, PostGenerationService } from '@dev2linkedin/content-generator';
import { RepositoryHistory } from '@dev2linkedin/github-integration';
import {
  ApprovalRepository,
  ApprovalService,
  HistoryManager,
} from '@dev2linkedin/approval-orchestrator';
import type { CompletionEngine } from '@dev2linkedin/completion-engine';
import { detectWorkspaceInfo } from './workspace';
import type { ExtensionLogger } from './logger';

export class DashboardPanelManager implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private activeSection: NavSectionId = 'dashboard';
  private detectedProjects: ProjectManifest[] = [];
  private selectedProjectId: string | null = null;
  private securityReport: SecurityReport | null = null;
  private githubUploadManifest: GitHubUploadManifest | null = null;
  private cloudAiConsent = false;
  private aiProvider: AIProviderId = 'gemini';
  private aiAnalysis: ProjectAnalysisResult | null = null;
  private readonly postGen = new PostGenerationService();
  private readonly draftManager = new DraftManager();
  private readonly repoHistory = new RepositoryHistory();
  private readonly approvalRepo = new ApprovalRepository();
  private readonly approvalService = new ApprovalService(this.approvalRepo);
  private readonly publishingHistory = new HistoryManager();
  private readonly securityScanner = new SecurityScanner();
  private readonly securityCache = new SecurityScanCache();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly logger: ExtensionLogger,
    private readonly completionEngine?: CompletionEngine,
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

    this.panel.webview.html = this.getHtmlForWebview(this.panel.webview, webviewDistUri);
  }

  public async refreshProjects(): Promise<ProjectManifest[]> {
    const workspace = detectWorkspaceInfo();
    if (!workspace.available || !workspace.path) {
      this.detectedProjects = [];
      this.selectedProjectId = null;
      this.refreshState();
      return [];
    }

    const trusted = vscode.workspace.isTrusted ?? true;
    this.detectedProjects = await scanWorkspace(workspace.path, workspace.name ?? 'workspace', {
      trusted,
    });
    if (
      this.detectedProjects.length > 0 &&
      !this.detectedProjects.some((p) => p.projectId === this.selectedProjectId)
    ) {
      this.selectedProjectId = this.detectedProjects[0].projectId;
    }
    this.refreshState();
    return this.detectedProjects;
  }

  public async runSecurityScan(force = false): Promise<SecurityReport | null> {
    const workspace = detectWorkspaceInfo();
    if (!workspace.available || !workspace.path) {
      this.securityReport = null;
      this.githubUploadManifest = null;
      this.refreshState();
      return null;
    }

    const fingerprint = `${workspace.path}:${this.detectedProjects.length}`;
    if (!force) {
      const cached = this.securityCache.get(workspace.path, fingerprint);
      if (cached) {
        this.securityReport = cached.report;
        this.githubUploadManifest = cached.githubManifest;
        this.refreshState();
        return cached.report;
      }
    } else {
      this.securityCache.invalidate(workspace.path);
    }

    const result = await this.securityScanner.scanWorkspace(workspace.path);
    this.securityCache.set(workspace.path, fingerprint, result);
    this.securityReport = result.report;
    this.githubUploadManifest = result.githubManifest;
    this.logger.info('Security scan completed', {
      scanId: result.report.scanId,
      blocked: result.report.blocked,
      findingsCount: result.report.findings.length,
    });
    this.refreshState();
    return result.report;
  }

  public getSelectedProject(): ProjectManifest | undefined {
    return (
      this.detectedProjects.find((p) => p.projectId === this.selectedProjectId) ??
      this.detectedProjects[0]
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
        this.postState();
        void this.refreshProjects();
        break;
      case 'webview:refresh':
        void this.refreshProjects();
        break;
      case 'webview:navigate':
        this.activeSection = msg.section;
        this.postState();
        break;
      case 'webview:selectProject':
        this.selectedProjectId = msg.projectId;
        this.postState();
        break;
      case 'webview:markComplete':
        void vscode.commands.executeCommand('dev2linkedin.markProjectComplete', msg.projectId);
        break;
      case 'webview:runSecurityScan':
        void this.runSecurityScan(true);
        break;
      case 'webview:setCloudConsent':
        this.cloudAiConsent = msg.granted;
        this.postState();
        break;
      case 'webview:setAiProvider':
        this.aiProvider = msg.provider;
        this.postState();
        break;
      case 'webview:generatePost': {
        const selected = this.getSelectedProject();
        if (selected) {
          const draft = this.postGen.generateFromProject(
            selected,
            {
              style: msg.style,
              tone: msg.tone,
              length: 'medium',
              language: 'en',
              includeHashtags: true,
              includeEmojis: true,
              technicalDetail: 'medium',
            },
            this.aiAnalysis,
          );
          this.draftManager.save(draft);
          this.activeSection = 'post-studio';
          this.postState();
        }
        break;
      }
      case 'webview:saveDraft':
        this.draftManager.updateContent(msg.draftId, msg.fullText, msg.hashtags);
        this.postState();
        break;
      case 'webview:requestPostApproval': {
        const updated = this.draftManager.requestApproval(msg.draftId);
        if (updated) {
          this.approvalService.createRequest({
            userId: 'local-user',
            projectId: updated.projectId,
            actionType: 'linkedin-text-publish',
            destination: 'linkedin:main-feed',
            payload: { fullText: updated.fullText, hashtags: updated.hashtags },
          });
        }
        this.postState();
        break;
      }
      case 'webview:decideApproval':
        try {
          this.approvalService.decide(msg.approvalId, 'local-user', msg.decision);
        } catch (err) {
          this.logger.warn('Approval decision failed', err);
        }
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

    const completionEvents: CompletionEvent[] = this.completionEngine?.getHistory() ?? [];
    const selected = this.getSelectedProject();
    const sanitizedManifest = selected
      ? buildSanitizedProjectManifest(selected, this.cloudAiConsent)
      : null;

    const drafts = this.draftManager.list();
    const pendingDrafts = drafts.filter((d) => d.status === 'pending-approval');

    return {
      productName: 'Dev2LinkedIn',
      extensionVersion: version,
      extensionStatus: 'active',
      activeSection: this.activeSection,
      workspace: detectWorkspaceInfo(),
      detectedProjects: this.detectedProjects,
      selectedProjectId: this.selectedProjectId,
      completionEvents,
      securityReport: this.securityReport,
      sanitizedManifest,
      githubUploadManifest: this.githubUploadManifest,
      cloudAiConsent: this.cloudAiConsent,
      aiProvider: this.aiProvider,
      aiAnalysis: this.aiAnalysis,
      postDrafts: drafts,
      githubHistory: this.repoHistory.list(),
      approvalRecords: this.approvalService.list(),
      publishingHistory: this.publishingHistory.list(),
      linkedinMemberName: null,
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
      pendingApprovals: pendingDrafts.map((d) => ({
        id: d.draftId,
        title: d.hook,
        createdAt: d.updatedAt,
        status: 'pending' as const,
      })),
      stats: {
        analysedProjects: this.detectedProjects.length,
        draftPosts: drafts.length,
        pendingApprovals: pendingDrafts.length,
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
