import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  AI_MODEL_CATALOG,
  type AIProviderId,
  type CompletionEvent,
  type DashboardState,
  type ExtensionToWebviewMessage,
  type GitHubUploadManifest,
  type NavSectionId,
  type ProjectAnalysisResult,
  type ProjectManifest,
  type ProjectMediaItem,
  type SecurityReport,
} from '@dev2linkedin/shared-types';
import {
  createAIProvider,
  ProjectAnalysisService,
  verifyProviderApiKey,
} from '@dev2linkedin/ai-analysis';
import { validateWebviewMessage } from '@dev2linkedin/validation';
import { collectProjectContext, scanWorkspace, validateMediaFile } from '@dev2linkedin/project-detection';
import {
  LoopbackOAuthServer,
  MemberIdentityService,
  TokenExpiryManager,
  type StoredTokenPayload,
} from '@dev2linkedin/linkedin-auth';
import {
  IdempotencyManager,
  LinkedInImagesService,
  LinkedInPostsService,
  LinkedInVideosService,
} from '@dev2linkedin/linkedin-publishing';
import {
  CONFIG_SECTION,
  DEFAULT_OAUTH_BACKEND_URL,
  SUPPORTED_LINKEDIN_API_VERSION,
} from '@dev2linkedin/configuration';
import {
  buildSanitizedProjectManifest,
  RedactionEngine,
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
import { autoCaptureProjectMediaDetailed } from './mediaCapture';
import { IdeCompatibilityAdapter } from './ideAdapter';
import type { ExtensionLogger } from './logger';

export class DashboardPanelManager implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private activeSection: NavSectionId = 'project-analysis';
  private detectedProjects: ProjectManifest[] = [];
  private selectedProjectId: string | null = null;
  private uploadedMedia: ProjectMediaItem[] = [];
  private securityReport: SecurityReport | null = null;
  private githubUploadManifest: GitHubUploadManifest | null = null;
  private cloudAiConsent = false;
  private aiProvider: AIProviderId = 'gemini';
  private aiModel = 'gemini-2.5-flash';
  private aiKeyConfigured = false;
  private aiApiKey = '';
  private hasPromptedForAiKey = false;
  private aiAnalysis: ProjectAnalysisResult | null = null;
  private aiAnalysisError: string | null = null;
  private inaccessibleRoutes: Array<{ route: string; reason: string }> = [];
  private readonly aiAnalysisService = new ProjectAnalysisService();
  private linkedinAccessToken: string | null = null;
  private linkedinMemberName: string | null = null;
  private linkedinMemberUrn: string | null = null;
  private linkedinAvatarUrl: string | null = null;
  private isAnalysing = false;
  private loadingStatusText = 'Scanning project files, logo, and tech stack...';
  private loadingProgress = 0;
  private activeRefreshPromise: Promise<ProjectManifest[]> | null = null;
  private readonly idempotencyManager = new IdempotencyManager();
  private readonly identityService = new MemberIdentityService();
  private readonly tokenExpiry = new TokenExpiryManager();
  private readonly postGen = new PostGenerationService();
  private readonly draftManager = new DraftManager();
  private readonly repoHistory = new RepositoryHistory();
  private readonly approvalRepo = new ApprovalRepository();
  private readonly approvalService = new ApprovalService(this.approvalRepo);
  private readonly publishingHistory = new HistoryManager();
  private readonly ideAdapter = new IdeCompatibilityAdapter();
  private readonly securityScanner = new SecurityScanner();
  private readonly securityCache = new SecurityScanCache();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly logger: ExtensionLogger,
    private readonly completionEngine?: CompletionEngine,
    private readonly onSidebarSync?: (sync: {
      activeSection: NavSectionId;
      linkedinConnected: boolean;
      linkedinMemberName: string | null;
      projectName: string | null;
    }) => void,
  ) {
    const savedHistory = this.context.globalState?.get<unknown>('dev2linkedin.publishingHistory');
    if (savedHistory) {
      this.publishingHistory.restoreSnapshot(savedHistory);
    }
    const savedDrafts = this.context.globalState?.get<unknown>('dev2linkedin.drafts');
    if (savedDrafts) {
      this.draftManager.restoreSnapshot(savedDrafts);
    }
  }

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
    const localRoots: vscode.Uri[] = [
      this.context.extensionUri,
      webviewDistUri,
      vscode.Uri.file(os.homedir()),
      vscode.Uri.file(path.parse(os.homedir()).root),
    ];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      localRoots.push(folder.uri);
    }

    this.panel = vscode.window.createWebviewPanel(
      'dev2linkedin.dashboard',
      'Dev2Share',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: localRoots,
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

  public async refreshProjects(options: { autoCapture?: boolean } = {}): Promise<ProjectManifest[]> {
    if (this.activeRefreshPromise) {
      if (!options.autoCapture) {
        return this.activeRefreshPromise;
      }
      await this.activeRefreshPromise.catch(() => undefined);
    }

    if (options.autoCapture) {
      this.aiAnalysis = null;
      this.aiAnalysisError = null;
      this.inaccessibleRoutes = [];
    }

    const emitProgress = (percent: number, stageText: string) => {
      this.loadingProgress = percent;
      this.loadingStatusText = stageText;
      this.postMessage({
        type: 'extension:loading',
        isLoading: true,
        statusText: stageText,
        progress: percent,
      });
    };

    const run = async (): Promise<ProjectManifest[]> => {
      const workspace = detectWorkspaceInfo();
      if (!workspace.available || !workspace.path) {
        this.detectedProjects = [];
        this.selectedProjectId = null;
        this.isAnalysing = false;
        this.refreshState();
        return [];
      }

      this.isAnalysing = true;
      emitProgress(10, 'Detecting project...');

      try {
        const trusted = vscode.workspace.isTrusted ?? true;
        emitProgress(18, 'Identifying project type...');
        const rawProjects = await scanWorkspace(workspace.path, workspace.name ?? 'workspace', {
          trusted,
        });
        this.detectedProjects = this.aggregateToMainProject(rawProjects, workspace.name);
        if (
          this.detectedProjects.length > 0 &&
          !this.detectedProjects.some((p) => p.projectId === this.selectedProjectId)
        ) {
          this.selectedProjectId = this.detectedProjects[0].projectId;
        }

        const selectedProj = this.getSelectedProject();
        if (selectedProj) {
          emitProgress(26, 'Scanning source files & security boundaries...');
          const aiResult = await this.runAiProjectAnalysis(selectedProj, workspace.path, emitProgress);
          if (!aiResult.ok) {
            this.aiAnalysisError = aiResult.error ?? 'AI analysis failed.';
            if (!this.aiKeyConfigured && options.autoCapture) {
              void this.promptForApiKeyOnce();
            } else if (aiResult.error && options.autoCapture) {
              void vscode.window.showWarningMessage(`Dev2Share AI analysis failed: ${aiResult.error}`);
            }
          } else {
            this.aiAnalysisError = null;
          }
        }

        if (options.autoCapture) {
          emitProgress(58, 'Preparing project media...');
          try {
            const selectedType = this.getSelectedProject()?.projectType;
            const captureRes = await autoCaptureProjectMediaDetailed(workspace.path, {
              onProgress: (percent, stageText) => emitProgress(percent, stageText),
              projectType: selectedType,
              maxPages: 10,
              onRequestInstallDependencies: async (pm) => {
                const choice = await vscode.window.showInformationMessage(
                  `Dev2Share: Dependencies (node_modules) are missing for this website. Run "${pm} install" to start and capture its pages?`,
                  { modal: true },
                  'Install Dependencies',
                );
                return choice === 'Install Dependencies';
              },
            });
            this.inaccessibleRoutes = captureRes.inaccessibleRoutes;
            const nonCaptured = this.uploadedMedia.filter(
              (m) => !m.filePath.includes('dev2share-capture-'),
            );
            this.uploadedMedia = [...captureRes.items, ...nonCaptured];
          } catch (err) {
            this.logger.warn('Auto media capture skipped', err);
          }
        }

        emitProgress(
          100,
          this.aiAnalysisError ? 'Media ready (AI analysis needs attention)' : 'Analysis completed!',
        );
      } finally {
        this.isAnalysing = false;
        this.loadingProgress = 0;
        this.activeRefreshPromise = null;
        this.refreshState();
      }

      return this.detectedProjects;
    };

    this.activeRefreshPromise = run();
    return this.activeRefreshPromise;
  }

  private aggregateToMainProject(
    projects: ProjectManifest[],
    workspaceName: string | null,
  ): ProjectManifest[] {
    if (projects.length === 0) return projects;

    const rootProject = projects.find((p) => p.projectRootReference === '.') ?? projects[0];
    const allLanguages = Array.from(new Set(projects.flatMap((p) => p.languages)));
    const allFrameworks = Array.from(new Set(projects.flatMap((p) => p.frameworks)));
    const allDependencies = Array.from(new Set(projects.flatMap((p) => p.dependencies)));
    const allMedia = projects.flatMap((p) => p.media ?? []);

    const displayName = workspaceName || rootProject.projectName;
    const webTypes = new Set(['react', 'nextjs', 'vue', 'nuxt', 'angular', 'svelte', 'astro', 'website']);
    const backendTypes = new Set(['nodejs', 'express', 'nestjs', 'fastapi', 'django', 'flask', 'python', 'spring-boot', 'java', 'laravel', 'php', 'go', 'csharp', 'rust']);
    const hasWeb = projects.some((p) => webTypes.has(p.projectType.toLowerCase()));
    const hasBackend = projects.some((p) => backendTypes.has(p.projectType.toLowerCase()));
    const resolvedType =
      rootProject.projectType === 'nodejs' && hasWeb && hasBackend
        ? 'fullstack'
        : rootProject.projectType;

    const rawSummary = (rootProject.readmeSummary || rootProject.description || '').trim();
    const isStarter = /^a new (?:flutter|react|node\.js|python) project\.?$/i.test(rawSummary);
    const brainstorm = isStarter ? '' : rawSummary;

    return [
      {
        ...rootProject,
        projectName: displayName,
        projectType: resolvedType,
        languages: allLanguages,
        frameworks: allFrameworks,
        dependencies: allDependencies,
        media: allMedia.length > 0 ? allMedia : rootProject.media,
        brainstorm,
      },
    ];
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
        void this.restoreLinkedInSession();
        void this.syncAiKeyStatus();
        if (this.isAnalysing) {
          this.postMessage({
            type: 'extension:loading',
            isLoading: true,
            statusText: this.loadingStatusText,
            progress: this.loadingProgress,
          });
        } else {
          this.postState();
          if (this.detectedProjects.length === 0) {
            void this.refreshProjects();
          }
        }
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
      case 'webview:updateProjectDetails': {
        const target = this.detectedProjects.find((p) => p.projectId === msg.projectId);
        if (target) {
          if (msg.projectName && msg.projectName.trim().length > 0) {
            target.projectName = msg.projectName.trim();
          }
          target.developedBy = msg.developedBy;
          if (msg.teamCrew !== undefined) {
            target.teamCrew = msg.teamCrew;
          }
          target.brainstorm = msg.brainstorm;
          this.postState();
        }
        break;
      }
      case 'webview:pickMedia':
        void this.pickMediaFromDisk(msg.kind);
        break;
      case 'webview:toggleMedia': {
        const allMedia = this.getMergedMedia();
        const found = allMedia.find((m) => m.id === msg.mediaId);
        if (found) {
          const nextSelected = !found.selected;
          found.selected = nextSelected;
          if (nextSelected) {
            const isVideo = found.kind === 'video';
            for (const item of allMedia) {
              if (item.id !== found.id && (item.kind === 'video') !== isVideo) {
                item.selected = false;
              }
            }
          }
          this.postState();
        }
        break;
      }
      case 'webview:removeMedia':
        this.uploadedMedia = this.uploadedMedia.filter((m) => m.id !== msg.mediaId);
        this.postState();
        break;
      case 'webview:reorderMedia':
        this.reorderMedia(msg.mediaId, msg.direction);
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
      case 'webview:setAiProvider': {
        this.aiProvider = msg.provider;
        const entry = AI_MODEL_CATALOG.find((p) => p.id === msg.provider);
        if (entry && !entry.models.some((m) => m.id === this.aiModel)) {
          this.aiModel = entry.models[0]?.id ?? this.aiModel;
        }
        void this.syncAiKeyStatus().then(() => this.postState());
        break;
      }
      case 'webview:setAiConfig':
        this.aiProvider = msg.provider;
        this.aiModel = msg.model;
        void this.syncAiKeyStatus().then(() => this.postState());
        break;
      case 'webview:saveAiKey':
        void this.saveAiKey(msg.provider, msg.apiKey);
        break;
      case 'webview:openAiKeyPortal': {
        const entry = AI_MODEL_CATALOG.find((p) => p.id === msg.provider);
        if (entry) {
          void vscode.env.openExternal(vscode.Uri.parse(entry.keyPortalUrl));
        }
        break;
      }
      case 'webview:generatePost': {
        void this.handleGeneratePost(msg.style, msg.tone);
        break;
      }
      case 'webview:saveDraft':
        this.draftManager.updateContent(msg.draftId, msg.fullText, msg.hashtags);
        void this.context.globalState?.update('dev2linkedin.drafts', this.draftManager.exportSnapshot());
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
      case 'webview:approveAndPublish':
        void this.approveAndPublishDraft(msg.draftId);
        break;
      case 'webview:revokePost':
        void this.revokePublishedPost(msg.historyId);
        break;
      case 'webview:retakePost':
        this.retakePublishedPost(msg.historyId);
        break;
      case 'webview:signInWithLinkedIn':
        void this.signInWithLinkedIn();
        break;
      case 'webview:disconnectLinkedIn':
        void this.disconnectLinkedIn();
        break;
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

  private async syncAiKeyStatus(): Promise<void> {
    if (this.aiProvider === 'ollama') {
      this.aiKeyConfigured = true;
      this.aiApiKey = '';
      return;
    }
    const stored = await this.context.secrets?.get(`dev2linkedin.aiKey.${this.aiProvider}`);
    this.aiApiKey = stored?.trim() ?? '';
    this.aiKeyConfigured = this.aiApiKey.length > 0;
    if (this.aiKeyConfigured) {
      this.cloudAiConsent = true;
    }
  }

  private async saveAiKey(provider: AIProviderId, apiKey: string): Promise<void> {
    if (!apiKey) {
      await this.context.secrets?.delete(`dev2linkedin.aiKey.${provider}`);
      if (this.aiProvider === provider) {
        this.aiKeyConfigured = provider === 'ollama';
      }
      this.postState();
      return;
    }

    const check = await verifyProviderApiKey(provider, apiKey);
    if (!check.valid) {
      this.aiKeyConfigured = false;
      this.postState();
      const msg = `Dev2Share: Invalid ${provider} API key (${check.reason ?? 'verification failed'}). Please provide a valid key.`;
      this.postMessage({ type: 'extension:error', message: msg });
      void vscode.window.showErrorMessage(msg);
      return;
    }

    await this.context.secrets?.store(`dev2linkedin.aiKey.${provider}`, apiKey);
    this.aiProvider = provider;
    this.aiApiKey = apiKey;
    this.aiKeyConfigured = true;
    this.cloudAiConsent = true;
    this.hasPromptedForAiKey = false;
    this.postState();
    void vscode.window.showInformationMessage(`Dev2Share: ${provider} API key verified and saved!`);
  }

  private async promptForApiKeyOnce(): Promise<void> {
    if (this.hasPromptedForAiKey) return;
    this.hasPromptedForAiKey = true;

    const entry = AI_MODEL_CATALOG.find((p) => p.id === this.aiProvider) ?? AI_MODEL_CATALOG[0];
    const choice = await vscode.window.showWarningMessage(
      `Dev2Share: We cannot run AI generation without a working API key (and local Ollama is not running). Provide a free ${entry.name} API key?`,
      'Enter API Key',
      'Get Free API Key',
    );

    if (choice === 'Get Free API Key') {
      void vscode.env.openExternal(vscode.Uri.parse(entry.keyPortalUrl));
      return;
    }

    if (choice === 'Enter API Key') {
      const entered = await vscode.window.showInputBox({
        prompt: `Paste your ${entry.name} API key (stored securely in SecretStorage)`,
        password: true,
        ignoreFocusOut: true,
      });
      if (entered && entered.trim().length > 0) {
        this.cloudAiConsent = true;
        await this.saveAiKey(entry.id, entered.trim());
      }
    }
  }

  private async collectSafeExcerpts(
    workspacePath: string,
  ): Promise<Array<{ filePath: string; excerpt: string }>> {
    const redactor = new RedactionEngine();
    const ctx = await collectProjectContext(workspacePath, {
      maxFiles: 11,
      maxExcerptChars: 1500,
      maxTotalChars: 16_000,
      redact: (txt) => redactor.redactText(txt),
    });

    const summaryOverview = [
      `Folders: ${ctx.folders.join(', ') || 'root'}`,
      `Entry Points: ${ctx.entryPoints.join(', ') || 'none detected'}`,
      `Routes / UI Pages: ${ctx.routesAndPages.join(', ') || 'none detected'}`,
      `Models / Services: ${ctx.modelsAndServices.join(', ') || 'none detected'}`,
      `Detected Integrations: ${ctx.integrations.join(', ') || 'none detected'}`,
      `Deployment Files: ${ctx.deploymentFiles.join(', ') || 'none'}`,
      `Test Files: ${ctx.testFiles.length}`,
    ].join('\n');

    return [
      { filePath: '__project_structure__', excerpt: summaryOverview },
      ...ctx.excerpts.map((e) => ({ filePath: e.filePath, excerpt: e.excerpt })),
    ];
  }

  private async runAiProjectAnalysis(
    project: ProjectManifest,
    workspacePath: string,
    emitProgress?: (percent: number, stageText: string) => void,
  ): Promise<{ ok: boolean; error?: string }> {
    await this.syncAiKeyStatus();
    emitProgress?.(34, 'Building project context from source code...');
    const excerpts = await this.collectSafeExcerpts(workspacePath);
    if (excerpts.length <= 1 && !project.readmeSummary && project.dependencies.length === 0) {
      return { ok: false, error: 'Project context could not be collected from the workspace.' };
    }

    const candidates: Array<{ providerId: AIProviderId; model: string; apiKey: string }> = [];
    const addCandidate = async (providerId: AIProviderId, model: string) => {
      if (candidates.some((c) => c.providerId === providerId)) return;
      if (providerId === 'ollama') {
        candidates.push({ providerId, model, apiKey: '' });
        return;
      }
      if (!this.cloudAiConsent) return;
      const key = (await this.context.secrets?.get(`dev2linkedin.aiKey.${providerId}`))?.trim();
      if (key) {
        candidates.push({ providerId, model, apiKey: key });
      }
    };

    await addCandidate(this.aiProvider, this.aiModel);
    for (const entry of AI_MODEL_CATALOG) {
      await addCandidate(entry.id, entry.models[0]?.id ?? '');
    }

    if (candidates.length === 0) {
      return {
        ok: false,
        error: this.cloudAiConsent
          ? 'No valid AI provider API key configured (and Ollama is not selected).'
          : 'Cloud AI consent is disabled. Enable consent and save an AI API key to run real analysis.',
      };
    }

    let lastError: string | undefined;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const manifest = buildSanitizedProjectManifest(
        project,
        cand.providerId === 'ollama' ? true : this.cloudAiConsent,
      );
      try {
        emitProgress?.(44, `Analysing architecture & features via ${cand.providerId}...`);
        const provider = createAIProvider(cand.providerId, cand.apiKey, cand.model);
        const result = await this.aiAnalysisService.analyse(provider, manifest, excerpts);
        emitProgress?.(54, 'Validating AI response against source evidence...');
        this.aiAnalysis = result;

        const workflowLines = result.userWorkflow?.length
          ? `How it works:\n${result.userWorkflow.map((w, idx) => `${idx + 1}. ${w}`).join('\n')}`
          : '';
        const featureLines = result.features
          .map((f) => `- ${f.claim} [${f.confidence ?? 'Confirmed'} • ${f.evidenceSource}]`)
          .join('\n');
        const limitationLines = result.limitations?.length
          ? `Limitations / Open Items:\n${result.limitations.map((l) => `- ${l}`).join('\n')}`
          : '';

        const aiSummary = [
          result.executiveSummary || result.description,
          result.problemSolved ? `Problem it solves: ${result.problemSolved}` : '',
          workflowLines,
          result.architecture ? `How it's structured: ${result.architecture}` : '',
          featureLines ? `Verified Features:\n${featureLines}` : '',
          limitationLines,
        ]
          .filter(Boolean)
          .join('\n\n');

        project.brainstorm = aiSummary;
        if (i > 0) {
          this.aiProvider = cand.providerId;
          this.aiModel = cand.model;
          await this.syncAiKeyStatus();
          void vscode.window.showInformationMessage(
            `Dev2Share: Primary AI model failed; automatically switched to ${cand.providerId} (${cand.model}).`,
          );
        }
        return { ok: true };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        this.logger.warn(`AI provider ${cand.providerId} (${cand.model}) failed`, err);
      }
    }

    return { ok: false, error: lastError ?? 'AI analysis failed.' };
  }

  private async handleGeneratePost(
    style: import('@dev2linkedin/shared-types').PostStyle,
    tone: 'professional' | 'storytelling' | 'technical',
  ): Promise<void> {
    const selected = this.getSelectedProject();
    if (!selected) return;

    const workspace = detectWorkspaceInfo();
    let aiSucceeded = Boolean(this.aiAnalysis && this.aiAnalysis.projectId === selected.projectId);
    let aiError: string | undefined;
    if (!aiSucceeded && workspace.available && workspace.path) {
      const aiRes = await this.runAiProjectAnalysis(selected, workspace.path);
      aiSucceeded = aiRes.ok;
      aiError = aiRes.error;
    }

    if (!aiSucceeded) {
      if (!this.aiKeyConfigured) {
        void this.promptForApiKeyOnce();
      } else if (aiError) {
        void vscode.window.showWarningMessage(`Dev2Share AI generation failed: ${aiError}`);
      }
    }

    const customDesc =
      aiSucceeded && (this.aiAnalysis?.executiveSummary || this.aiAnalysis?.description)
        ? this.aiAnalysis.executiveSummary || this.aiAnalysis.description
        : selected.brainstorm || selected.readmeSummary || selected.description || '';
    const selectedMedia = this.getMergedMedia().filter((m) => m.selected);
    const hasImages = selectedMedia.some((m) => m.kind === 'image' || m.kind === 'logo');
    const hasVideo = selectedMedia.some((m) => m.kind === 'video');
    const mediaParts: string[] = [];
    if (hasImages) mediaParts.push('project visuals');
    if (hasVideo) mediaParts.push('a full-process walkthrough demo video');
    const attachedMediaSummary =
      mediaParts.length > 0
        ? `Attached ${mediaParts.join(' and ')} showcasing ${selected.projectName} in action.`
        : undefined;

    const genOptions: import('@dev2linkedin/shared-types').PostGenerationOptions = {
      style,
      tone,
      length: 'medium',
      language: 'en',
      includeHashtags: true,
      includeEmojis: true,
      technicalDetail: tone === 'technical' ? 'high' : 'medium',
      customDescription: customDesc,
      problemStatement: aiSucceeded ? this.aiAnalysis?.problemSolved : undefined,
      developedBy: selected.developedBy,
      teamCrew: selected.teamCrew,
      attachedMediaSummary,
    };

    let draft: import('@dev2linkedin/shared-types').LinkedInPostDraft | null = null;
    const canUseAiWriter =
      this.aiProvider === 'ollama' || (this.cloudAiConsent && Boolean(this.aiApiKey));

    if (canUseAiWriter) {
      try {
        const provider = createAIProvider(this.aiProvider, this.aiApiKey, this.aiModel);
        draft = await this.postGen.generateWithAiProvider(
          provider,
          selected,
          genOptions,
          this.aiAnalysis,
        );
      } catch (err) {
        this.logger.warn('AI post writer failed, falling back to structured narrative composer', err);
      }
    }

    if (!draft) {
      draft = this.postGen.generateFromProject(selected, genOptions, this.aiAnalysis);
    }
    this.draftManager.save(draft);
    void this.context.globalState?.update('dev2linkedin.drafts', this.draftManager.exportSnapshot());
    this.activeSection = 'post-studio';
    this.postState();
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

    const extensionLogoUri = this.panel
      ? this.panel.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'logo.png')).toString()
      : undefined;

    return {
      productName: 'Dev2Share',
      extensionVersion: version,
      extensionLogoUri,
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
      aiModel: this.aiModel,
      aiKeyConfigured: this.aiKeyConfigured,
      aiAnalysis: this.aiAnalysis,
      aiAnalysisError: this.aiAnalysisError,
      inaccessibleRoutes: this.inaccessibleRoutes,
      postDrafts: drafts,
      githubHistory: this.repoHistory.list(),
      approvalRecords: this.approvalService.list(),
      publishingHistory: this.publishingHistory.list(),
      linkedinConnected: Boolean(this.linkedinAccessToken),
      linkedinMemberName: this.linkedinMemberName,
      linkedinMemberUrn: this.linkedinMemberUrn,
      linkedinAvatarUrl: this.linkedinAvatarUrl,
      projectMedia: this.getResolvedMediaForWebview(),
      integrations: [
        {
          id: 'linkedin',
          name: 'LinkedIn',
          status: this.linkedinAccessToken ? 'connected' : 'disconnected',
          detail: this.linkedinAccessToken
            ? `Connected as ${this.linkedinMemberName ?? 'LinkedIn Member'}`
            : 'Not connected. Add your LinkedIn access token in LinkedIn Account.',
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
        publishedPosts: this.publishingHistory.list().filter((r) => r.status === 'success').length,
      },
      lastUpdated: new Date().toISOString(),
    };
  }

  private getMergedMedia(): ProjectMediaItem[] {
    const selected = this.getSelectedProject();
    const isMobile =
      selected &&
      ['flutter', 'dart', 'mobile-app', 'react-native', 'android', 'ios'].includes(
        selected.projectType.toLowerCase(),
      );
    let detected = (selected?.media ?? []).filter((m) => (!isMobile ? true : m.kind === 'logo'));
    if (isMobile && detected.length > 1) {
      detected = [detected[0]];
    }
    return [...this.uploadedMedia, ...detected];
  }

  private getResolvedMediaForWebview(): ProjectMediaItem[] {
    const merged = this.getMergedMedia();
    if (!this.panel) return merged;
    return merged.map((item) => ({
      ...item,
      previewUri: this.panel!.webview.asWebviewUri(vscode.Uri.file(item.filePath)).toString(),
    }));
  }

  private reorderMedia(mediaId: string, direction: 'up' | 'down'): void {
    const uploadedIdx = this.uploadedMedia.findIndex((m) => m.id === mediaId);
    if (uploadedIdx !== -1) {
      const targetIdx = direction === 'up' ? uploadedIdx - 1 : uploadedIdx + 1;
      if (targetIdx >= 0 && targetIdx < this.uploadedMedia.length) {
        const [item] = this.uploadedMedia.splice(uploadedIdx, 1);
        this.uploadedMedia.splice(targetIdx, 0, item);
        this.postState();
      }
      return;
    }

    const selected = this.getSelectedProject();
    if (!selected?.media) return;
    const idx = selected.media.findIndex((m) => m.id === mediaId);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx >= 0 && targetIdx < selected.media.length) {
      const [item] = selected.media.splice(idx, 1);
      selected.media.splice(targetIdx, 0, item);
      this.postState();
    }
  }

  private async pickMediaFromDisk(kind: 'image' | 'video'): Promise<void> {
    const filters: Record<string, string[]> =
      kind === 'image'
        ? { Images: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }
        : { Videos: ['mp4', 'webm', 'mov', 'm4v'] };

    const uris = await vscode.window.showOpenDialog({
      canSelectMany: true,
      openLabel: kind === 'image' ? 'Attach Project Image(s)' : 'Attach Project Video(s)',
      filters,
    });

    if (!uris || uris.length === 0) return;

    const existingPaths = new Set(this.getMergedMedia().map((m) => path.resolve(m.filePath)));
    for (const uri of uris) {
      const filePath = uri.fsPath;
      if (existingPaths.has(path.resolve(filePath))) {
        continue;
      }

      const validation = await validateMediaFile(filePath, kind);
      if (!validation.valid) {
        this.postMessage({
          type: 'extension:error',
          message: validation.error ?? `Invalid ${kind} file selected.`,
        });
        continue;
      }

      const id = crypto.createHash('sha1').update(`uploaded:${filePath}`).digest('hex').slice(0, 12);
      const isVideo = kind === 'video';
      for (const item of this.getMergedMedia()) {
        if ((item.kind === 'video') !== isVideo) {
          item.selected = false;
        }
      }
      this.uploadedMedia.unshift({
        id,
        name: path.basename(filePath),
        kind,
        source: 'uploaded',
        filePath,
        previewUri: '',
        selected: true,
      });
    }
    this.postState();
  }

  private getLinkedInApiVersion(): string {
    const version = vscode.workspace
      .getConfiguration(CONFIG_SECTION)
      .get<string>('linkedinApiVersion', SUPPORTED_LINKEDIN_API_VERSION);
    return /^\d{6}$/.test(version) && version >= SUPPORTED_LINKEDIN_API_VERSION
      ? version
      : SUPPORTED_LINKEDIN_API_VERSION;
  }

  private async restoreLinkedInSession(): Promise<void> {
    try {
      const raw = await this.context.secrets?.get('dev2linkedin.linkedin.credentials');
      if (!raw) return;

      const parsed = JSON.parse(raw) as StoredTokenPayload;
      if (!parsed.accessToken || this.tokenExpiry.isExpired(parsed)) {
        await this.disconnectLinkedIn();
        return;
      }

      const identity = await this.identityService.fetchIdentity(parsed.accessToken);
      this.linkedinAccessToken = parsed.accessToken;
      this.linkedinMemberUrn = identity.urn;
      this.linkedinMemberName = identity.name ?? 'LinkedIn Member';
      this.linkedinAvatarUrl = identity.picture ?? null;
      await this.context.globalState?.update('dev2linkedin.linkedin.accountMetadata', {
        sub: identity.sub,
        urn: identity.urn,
        name: this.linkedinMemberName,
        picture: this.linkedinAvatarUrl,
      });
      this.postState();
    } catch {
      await this.disconnectLinkedIn();
    }
  }

  private async disconnectLinkedIn(): Promise<void> {
    this.linkedinAccessToken = null;
    this.linkedinMemberName = null;
    this.linkedinMemberUrn = null;
    this.linkedinAvatarUrl = null;
    try {
      await this.context.secrets?.delete('dev2linkedin.linkedin.credentials');
      await this.context.secrets?.delete('dev2linkedin.linkedinToken');
      await this.context.globalState?.update('dev2linkedin.linkedin.accountMetadata', undefined);
    } catch {
      // ignore
    }
    this.postState();
  }

  private async signInWithLinkedIn(): Promise<void> {
    const configuredBackend = vscode.workspace
      .getConfiguration(CONFIG_SECTION)
      .get<string>('oauthBackendUrl', DEFAULT_OAUTH_BACKEND_URL)
      .trim();
    const backendUrl = (
      process.env.DEV2SHARE_BACKEND_URL ??
      (configuredBackend || DEFAULT_OAUTH_BACKEND_URL)
    ).replace(/\/$/, '');
    const loopback = new LoopbackOAuthServer();

    try {
      const healthRes = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Dev2Share: Connecting to LinkedIn sign-in service (may take ~30s if waking up)...',
          cancellable: false,
        },
        () => fetch(`${backendUrl}/health`),
      );
      if (!healthRes.ok) {
        throw new Error(`OAuth backend health check failed (HTTP ${healthRes.status}).`);
      }
      const health = (await healthRes.json()) as { oauthConfigured?: boolean };
      if (!health.oauthConfigured) {
        throw new Error(
          'OAuth backend is running, but LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET are not configured on the backend.',
        );
      }

      const { redirectUri } = await loopback.start();
      const ideState = crypto.randomBytes(24).toString('base64url');
      const startUrl = new URL(`${backendUrl}/auth/linkedin/start`);
      startUrl.searchParams.set('ideRedirect', redirectUri);
      startUrl.searchParams.set('ideState', ideState);

      const callbackPromise = loopback.waitForCallback(ideState, 120_000);
      const launched = await this.ideAdapter.openExternalUrl(startUrl.toString());
      if (!launched) {
        throw new Error('IDE failed to open external browser for LinkedIn sign-in.');
      }
      const callback = await callbackPromise;

      if (!callback.sessionCode) {
        throw new Error('OAuth backend callback did not return a sessionCode.');
      }

      const exchangeRes = await fetch(`${backendUrl}/auth/linkedin/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionCode: callback.sessionCode }),
      });
      if (!exchangeRes.ok) {
        throw new Error(`Failed to exchange OAuth session (HTTP ${exchangeRes.status}).`);
      }

      const data = (await exchangeRes.json()) as {
        token: StoredTokenPayload;
        identity: { sub: string; urn: string; name: string | null; picture?: string | null };
      };

      this.linkedinAccessToken = data.token.accessToken;
      this.linkedinMemberUrn = data.identity.urn;
      this.linkedinMemberName = data.identity.name ?? 'LinkedIn Member';
      this.linkedinAvatarUrl = data.identity.picture ?? null;

      await this.context.secrets?.store(
        'dev2linkedin.linkedin.credentials',
        JSON.stringify(data.token),
      );
      await this.context.globalState?.update('dev2linkedin.linkedin.accountMetadata', {
        sub: data.identity.sub,
        urn: data.identity.urn,
        name: this.linkedinMemberName,
        picture: this.linkedinAvatarUrl,
      });

      this.postState();
      this.postMessage({
        type: 'extension:success',
        title: 'Successfully Logged In!',
        message: `Connected to LinkedIn as ${this.linkedinMemberName}. You are ready to publish posts.`,
      });
      void vscode.window.showInformationMessage(
        `Dev2Share: Successfully logged in to LinkedIn as ${this.linkedinMemberName}.`,
      );
    } catch (err) {
      loopback.close();
      const rawMsg = err instanceof Error ? err.message : String(err);
      const message = /ECONNREFUSED|fetch failed/i.test(rawMsg)
        ? `Cannot reach OAuth backend at ${backendUrl}. Start the backend service (pnpm --filter @dev2linkedin/backend start) and try again.`
        : rawMsg;
      this.logger.warn('LinkedIn sign-in failed', message);
      this.postMessage({ type: 'extension:error', message });
      void vscode.window.showErrorMessage(`Dev2Share: ${message}`);
    }
  }

  private async approveAndPublishDraft(draftId: string): Promise<void> {
    const draft = this.draftManager.get(draftId);
    const selectedProject = this.getSelectedProject();
    if (!draft) {
      this.postMessage({ type: 'extension:error', message: 'Post draft not found.' });
      return;
    }
    if (!this.linkedinAccessToken || !this.linkedinMemberUrn) {
      this.activeSection = 'linkedin-settings';
      this.postMessage({
        type: 'extension:error',
        message: 'Connect your LinkedIn account before publishing.',
      });
      this.postState();
      return;
    }

    const apiVersion = this.getLinkedInApiVersion();
    const selectedMedia = this.getMergedMedia().filter((m) => m.selected);
    const selectedVideos = selectedMedia.filter((m) => m.kind === 'video');
    const selectedImages = selectedMedia.filter((m) => m.kind === 'logo' || m.kind === 'image');

    try {
      const approval = this.approvalService.createRequest({
        userId: 'local-user',
        projectId: draft.projectId,
        actionType: 'linkedin-text-publish',
        destination: 'linkedin:main-feed',
        payload: {
          authorUrn: this.linkedinMemberUrn,
          fullText: draft.fullText,
          mediaPaths: selectedMedia.map((m) => m.filePath),
        },
      });
      this.approvalService.decide(approval.approvalId, 'local-user', 'approved');

      const uploadedUrns: string[] = [];
      if (selectedVideos.length > 0) {
        const videoFile = selectedVideos[0];
        const validation = await validateMediaFile(videoFile.filePath, 'video');
        if (!validation.valid) {
          throw new Error(validation.error ?? 'Selected video failed validation.');
        }
        const bytes = await fs.readFile(videoFile.filePath);
        const videoService = new LinkedInVideosService(apiVersion);
        const videoUrn = await videoService.uploadApprovedVideo({
          accessToken: this.linkedinAccessToken,
          ownerUrn: this.linkedinMemberUrn,
          bytes,
          approved: true,
        });
        uploadedUrns.push(videoUrn);
      } else if (selectedImages.length > 0) {
        const imageService = new LinkedInImagesService(apiVersion);
        for (const img of selectedImages.slice(0, 9)) {
          const validation = await validateMediaFile(img.filePath, 'image');
          if (!validation.valid) {
            throw new Error(validation.error ?? `Selected image "${img.name}" failed validation.`);
          }
          const bytes = await fs.readFile(img.filePath);
          const imageUrn = await imageService.uploadApprovedImage({
            accessToken: this.linkedinAccessToken,
            ownerUrn: this.linkedinMemberUrn,
            bytes,
            contentType: validation.mimeType,
            approved: true,
          });
          uploadedUrns.push(imageUrn);
        }
      }

      const contentHash = this.idempotencyManager.hashContent(
        this.linkedinMemberUrn,
        draft.fullText,
        uploadedUrns,
      );

      const postsService = new LinkedInPostsService(apiVersion, fetch, this.idempotencyManager);
      const { postId } = await postsService.publishPost({
        projectId: draft.projectId,
        accessToken: this.linkedinAccessToken,
        authorUrn: this.linkedinMemberUrn,
        commentary: draft.fullText,
        visibility: 'PUBLIC',
        mediaUrn: uploadedUrns.length === 1 ? uploadedUrns[0] : undefined,
        mediaUrns: uploadedUrns.length > 1 ? uploadedUrns : undefined,
        mediaTitle: selectedProject?.projectName ?? 'Project Showcase',
        approval: {
          approved: true,
          authorUrn: this.linkedinMemberUrn,
          contentHash,
          mediaAssetUrns: uploadedUrns,
        },
      });

      this.publishingHistory.add({
        id: crypto.randomUUID(),
        projectId: draft.projectId,
        projectName: selectedProject?.projectName,
        accountIdentity: this.linkedinMemberName ?? this.linkedinMemberUrn,
        caption: draft.fullText,
        selectedMedia: selectedMedia.map((m) => m.name),
        destination: 'linkedin',
        status: 'success',
        lifecycleStatus: 'Published',
        publicationId: postId,
        timestamp: new Date().toISOString(),
      });
      await this.context.globalState?.update(
        'dev2linkedin.publishingHistory',
        this.publishingHistory.exportSnapshot(),
      );
      this.activeSection = 'linkedin-settings';
      this.postState();
      this.postMessage({
        type: 'extension:success',
        title: 'Successfully Published!',
        message: 'Your post has been published to LinkedIn.',
      });
      void vscode.window.showInformationMessage(`Dev2Share: Successfully published to LinkedIn (${postId}).`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error('LinkedIn publish failed', message);
      this.publishingHistory.add({
        id: crypto.randomUUID(),
        projectId: draft.projectId,
        projectName: selectedProject?.projectName,
        accountIdentity: this.linkedinMemberName ?? this.linkedinMemberUrn ?? 'Not connected',
        caption: draft.fullText,
        selectedMedia: selectedMedia.map((m) => m.name),
        destination: 'linkedin',
        status: 'failed',
        lifecycleStatus: 'Failed',
        errorMessage: message,
        timestamp: new Date().toISOString(),
      });
      await this.context.globalState?.update(
        'dev2linkedin.publishingHistory',
        this.publishingHistory.exportSnapshot(),
      );
      this.postMessage({ type: 'extension:error', message });
      this.postState();
      void vscode.window.showErrorMessage(`Dev2LinkedIn: ${message}`);
    }
  }

  private async revokePublishedPost(historyId: string): Promise<void> {
    const rec = this.publishingHistory.get(historyId);
    if (!rec || !rec.publicationId) {
      this.postMessage({ type: 'extension:error', message: 'Published post record not found.' });
      return;
    }
    if (!this.linkedinAccessToken) {
      this.postMessage({ type: 'extension:error', message: 'Connect LinkedIn first to revoke a post.' });
      return;
    }

    const confirm = await vscode.window.showWarningMessage(
      `Revoke and delete "${rec.projectName ?? rec.projectId}" from LinkedIn?`,
      { modal: true },
      'Revoke Post',
    );
    if (confirm !== 'Revoke Post') return;

    try {
      const postsService = new LinkedInPostsService(this.getLinkedInApiVersion());
      await postsService.deletePost({
        accessToken: this.linkedinAccessToken,
        postId: rec.publicationId,
      });
      this.publishingHistory.markRevoked(historyId);
      await this.context.globalState?.update(
        'dev2linkedin.publishingHistory',
        this.publishingHistory.exportSnapshot(),
      );
      this.postState();
      void vscode.window.showInformationMessage('Dev2Share: Post revoked and deleted from LinkedIn.');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.postMessage({ type: 'extension:error', message });
      void vscode.window.showErrorMessage(`Dev2Share: ${message}`);
    }
  }

  private retakePublishedPost(historyId: string): void {
    const rec = this.publishingHistory.get(historyId);
    if (!rec) {
      this.postMessage({ type: 'extension:error', message: 'History record not found.' });
      return;
    }

    const now = new Date().toISOString();
    const caption = rec.caption ?? '';
    const newDraftId = crypto.randomUUID();
    this.draftManager.save({
      draftId: newDraftId,
      projectId: rec.projectId,
      style: 'professional-announcement',
      hook: caption.split('\n')[0] ?? 'Project Showcase',
      body: caption,
      hashtags: [],
      githubUrl: null,
      fullText: caption,
      characterCount: caption.length,
      status: 'draft',
      versions: [
        {
          versionId: crypto.randomUUID(),
          content: caption,
          hashtags: [],
          createdAt: now,
          note: 'Retake from publishing history',
        },
      ],
      updatedAt: now,
    });
    void this.context.globalState?.update('dev2linkedin.drafts', this.draftManager.exportSnapshot());
    this.activeSection = 'post-studio';
    this.postState();
  }

  private postState(): void {
    const state = this.buildState();
    const projectName =
      this.getSelectedProject()?.projectName ?? state.workspace.name ?? null;
    this.onSidebarSync?.({
      activeSection: state.activeSection,
      linkedinConnected: state.linkedinConnected,
      linkedinMemberName: state.linkedinMemberName,
      projectName,
    });
    this.postMessage({
      type: 'extension:state',
      payload: state,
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
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data: https:; media-src ${webview.cspSource} data: blob:; font-src ${webview.cspSource}; connect-src 'none'; frame-src 'none';" />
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
