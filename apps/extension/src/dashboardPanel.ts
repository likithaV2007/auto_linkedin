import * as vscode from 'vscode';
import * as childProcess from 'node:child_process';
import * as crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  AI_MODEL_CATALOG,
  type AIModelOption,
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
  type SupportTicketRecord,
} from '@dev2linkedin/shared-types';
import {
  createAIProvider,
  fetchAvailableGeminiModels,
  fetchAvailableOllamaModels,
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
  ActionAuthorizationService,
  ApprovalRepository,
  ApprovalService,
  HistoryManager,
} from '@dev2linkedin/approval-orchestrator';
import type { CompletionEngine } from '@dev2linkedin/completion-engine';
import { detectWorkspaceInfo } from './workspace';
import { autoCaptureProjectMediaDetailed, type BackendCodeSnippet } from './mediaCapture';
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
  private aiModel = 'gemini-3.6-flash';
  private dynamicModels: Partial<Record<AIProviderId, AIModelOption[]>> = {};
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
  private activeGeneratePromise: Promise<void> | null = null;
  private readonly idempotencyManager = new IdempotencyManager();
  private readonly identityService = new MemberIdentityService();
  private readonly tokenExpiry = new TokenExpiryManager();
  private readonly postGen = new PostGenerationService();
  private readonly draftManager = new DraftManager();
  private readonly repoHistory = new RepositoryHistory();
  private readonly approvalRepo = new ApprovalRepository();
  private readonly approvalService = new ApprovalService(this.approvalRepo);
  private readonly actionAuthService = new ActionAuthorizationService(this.approvalRepo);
  private readonly publishingHistory = new HistoryManager();
  private readonly ideAdapter = new IdeCompatibilityAdapter();
  private readonly securityScanner = new SecurityScanner();
  private readonly securityCache = new SecurityScanCache();
  private supportTickets: SupportTicketRecord[] = [];
  private readonly modelCooldownUntil = new Map<string, number>();
  private screenPermissionPrompted = false;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly logger: ExtensionLogger,
    private readonly completionEngine?: CompletionEngine,
    private readonly onSidebarSync?: (sync: {
      activeSection: NavSectionId | null;
      linkedinConnected: boolean;
      linkedinMemberName: string | null;
      projectName: string | null;
    }) => void,
  ) {
    const savedHistory = this.context.globalState?.get<unknown>('dev2linkedin.publishingHistory');
    if (savedHistory) {
      this.publishingHistory.restoreSnapshot(savedHistory);
    }
    const savedTickets = this.context.globalState?.get<SupportTicketRecord[]>('dev2linkedin.supportTickets');
    if (Array.isArray(savedTickets)) {
      this.supportTickets = savedTickets;
    }
    const savedDrafts = this.context.globalState?.get<unknown>('dev2linkedin.drafts');
    if (savedDrafts) {
      this.draftManager.restoreSnapshot(savedDrafts);
    }
    const savedProvider = this.context.globalState?.get<AIProviderId>('dev2linkedin.aiProvider');
    const savedModel = this.context.globalState?.get<string>('dev2linkedin.aiModel');
    if (savedProvider && AI_MODEL_CATALOG.some((p) => p.id === savedProvider)) {
      this.aiProvider = savedProvider;
      const entry = AI_MODEL_CATALOG.find((p) => p.id === savedProvider);
      if (savedModel && !/^gemini-(?:1\.|2\.0|2\.5-(?:flash|pro)$)/i.test(savedModel)) {
        this.aiModel = savedModel;
      } else if (entry?.models[0]?.id) {
        this.aiModel = entry.models[0].id;
        void this.context.globalState?.update('dev2linkedin.aiModel', this.aiModel);
      }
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

  private lastAnalyseBlockedByKey = false;
  private lastAnalyseFailed = false;

  public wasAnalyseBlockedByMissingKey(): boolean {
    return this.lastAnalyseBlockedByKey;
  }

  public wasLastAnalyseFailed(): boolean {
    return this.lastAnalyseFailed;
  }

  public async refreshProjects(options: { autoCapture?: boolean } = {}): Promise<ProjectManifest[]> {
    this.lastAnalyseBlockedByKey = false;
    this.lastAnalyseFailed = false;
    if (this.activeRefreshPromise) {
      if (!options.autoCapture) {
        return this.activeRefreshPromise;
      }
      await this.activeRefreshPromise.catch(() => undefined);
    }

    if (options.autoCapture) {
      await this.syncAiKeyStatus();
      const chosenEntry = AI_MODEL_CATALOG.find((p) => p.id === this.aiProvider) ?? AI_MODEL_CATALOG[0];
      let hasUsableKey = this.aiKeyConfigured;
      if (this.aiProvider === 'ollama' && !hasUsableKey) {
        const ollamaCheck = await verifyProviderApiKey('ollama', '');
        hasUsableKey = ollamaCheck.valid;
      }
      if (!hasUsableKey) {
        this.lastAnalyseBlockedByKey = true;
        const msg =
          this.aiProvider === 'ollama'
            ? `Please provide your Ollama Cloud API key (ollama.com) or start local Ollama on http://localhost:11434 before running Analyse Project (${this.aiModel}).`
            : `Please provide an API key for ${chosenEntry.name} (${this.aiModel}) before running Analyse Project.`;
        this.aiAnalysisError = msg;
        this.postState();
        this.postMessage({
          type: 'extension:apiKeyRequired',
          provider: this.aiProvider,
          message: msg,
        });
        void this.promptForApiKeyModal(msg);
        return [];
      }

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
        title: 'Analysing Project',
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
        const candidateProjects = this.aggregateToMainProject(rawProjects, workspace.name);
        const candidateSelected =
          candidateProjects.find((p) => p.projectId === this.selectedProjectId) ?? candidateProjects[0];

        if (candidateSelected && options.autoCapture) {
          emitProgress(26, 'Scanning source files & security boundaries...');
          const aiResult = await this.runAiProjectAnalysis(candidateSelected, workspace.path, emitProgress);
          if (!aiResult.ok) {
            const errMsg = `AI analysis failed (${aiResult.error ?? 'Unknown error'}).`;
            this.lastAnalyseFailed = true;
            this.aiAnalysis = null;
            this.aiAnalysisError = errMsg;
            this.detectedProjects = candidateProjects;
            if (
              this.detectedProjects.length > 0 &&
              !this.detectedProjects.some((p) => p.projectId === this.selectedProjectId)
            ) {
              this.selectedProjectId = this.detectedProjects[0].projectId;
            }
            this.postMessage({ type: 'extension:loading', isLoading: false, statusText: '', progress: 0 });
            this.postMessage({ type: 'extension:error', message: errMsg });
            void vscode.window.showErrorMessage(`Dev2Share: ${errMsg}`);
            return this.detectedProjects;
          }
          this.aiAnalysisError = null;
        }

        this.detectedProjects = candidateProjects;
        if (
          this.detectedProjects.length > 0 &&
          !this.detectedProjects.some((p) => p.projectId === this.selectedProjectId)
        ) {
          this.selectedProjectId = this.detectedProjects[0].projectId;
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
              captureBackendIdeScreenshots: (snippets, outDir) =>
                this.captureRealBackendIdeScreenshots(workspace.path!, snippets, outDir),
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
        this.postMessage({ type: 'extension:loading', isLoading: false, statusText: '', progress: 0 });
      }

      return this.detectedProjects;
    };

    this.activeRefreshPromise = run();
    return this.activeRefreshPromise;
  }

  private async captureRealBackendIdeScreenshots(
    workspacePath: string,
    snippets: BackendCodeSnippet[],
    outDir: string,
  ): Promise<ProjectMediaItem[]> {
    const backendDir = path.join(outDir, 'project-media', 'backend');
    await fs.mkdir(backendDir, { recursive: true });
    const workspaceName = path.basename(workspacePath);
    const items: ProjectMediaItem[] = [];

    if (process.platform === 'linux') {
      if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
        return [];
      }
      const captureTool = (
        [
          { bin: '/usr/bin/gnome-screenshot', args: (p: string) => ['-w', '-f', p] },
          { bin: '/usr/bin/scrot', args: (p: string) => ['-u', p] },
          { bin: '/usr/bin/import', args: (p: string) => ['-window', 'root', p] },
          { bin: '/usr/bin/grim', args: (p: string) => [p] },
        ] as const
      ).find((t) => existsSync(t.bin));
      if (!captureTool) return [];

      try {
        for (let i = 0; i < Math.min(3, snippets.length); i += 1) {
          const snip = snippets[i];
          const absFile = path.resolve(workspacePath, snip.filePath);
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absFile));
          await vscode.window.showTextDocument(doc, {
            viewColumn: vscode.ViewColumn.One,
            preserveFocus: false,
            preview: true,
          });
          await new Promise((r) => setTimeout(r, 450));
          const cleanName = snip.filePath.replace(/[\\/]+/g, '_').replace(/[^a-zA-Z0-9_.-]/g, '');
          const outPath = path.join(backendDir, `ide-${i + 1}-${cleanName}.png`);
          const ok = await new Promise<boolean>((resolve) => {
            const cap = childProcess.spawn(captureTool.bin, captureTool.args(outPath), { stdio: 'ignore' });
            cap.once('exit', (code) => resolve(code === 0));
            cap.once('error', () => resolve(false));
          });
          if (!ok) continue;
          const stat = await fs.stat(outPath).catch(() => null);
          if (!stat || stat.size < 5000) continue;
          items.push({
            id: crypto.createHash('sha1').update(`ide:${outPath}`).digest('hex').slice(0, 12),
            name: `${snip.label}: ${path.basename(snip.filePath)}`,
            kind: 'image',
            source: 'uploaded',
            filePath: outPath,
            previewUri: '',
            selected: true,
            pageTitle: `${snip.label} — ${snip.filePath}`,
            captureStatus: 'code-visual',
          });
        }
      } finally {
        this.panel?.reveal(vscode.ViewColumn.One, false);
      }
      return items;
    }

    if (process.platform === 'win32') {
      try {
        for (let i = 0; i < Math.min(3, snippets.length); i += 1) {
          const snip = snippets[i];
          const absFile = path.resolve(workspacePath, snip.filePath);
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absFile));
          await vscode.window.showTextDocument(doc, {
            viewColumn: vscode.ViewColumn.One,
            preserveFocus: false,
            preview: true,
          });
          await new Promise((r) => setTimeout(r, 450));
          const cleanName = snip.filePath.replace(/[\\/]+/g, '_').replace(/[^a-zA-Z0-9_.-]/g, '');
          const outPath = path.join(backendDir, `ide-${i + 1}-${cleanName}.png`);
          const psScript = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save('${outPath.replace(/'/g, "''")}',[System.Drawing.Imaging.ImageFormat]::Png)`;
          const ok = await new Promise<boolean>((resolve) => {
            const cap = childProcess.spawn('powershell', ['-NoProfile', '-Command', psScript], {
              stdio: 'ignore',
            });
            cap.once('exit', (code) => resolve(code === 0));
            cap.once('error', () => resolve(false));
          });
          if (!ok) continue;
          const stat = await fs.stat(outPath).catch(() => null);
          if (!stat || stat.size < 5000) continue;
          items.push({
            id: crypto.createHash('sha1').update(`ide:${outPath}`).digest('hex').slice(0, 12),
            name: `${snip.label}: ${path.basename(snip.filePath)}`,
            kind: 'image',
            source: 'uploaded',
            filePath: outPath,
            previewUri: '',
            selected: true,
            pageTitle: `${snip.label} — ${snip.filePath}`,
            captureStatus: 'code-visual',
          });
        }
      } finally {
        this.panel?.reveal(vscode.ViewColumn.One, false);
      }
      return items;
    }

    if (process.platform !== 'darwin') {
      return [];
    }

    const findIdeWindowId = async (): Promise<number | null> => {
      const swiftCode = `
import CoreGraphics
import Foundation
let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
if let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] {
  var frontIdeId: Int? = nil
  for w in list {
    let owner = (w[kCGWindowOwnerName as String] as? String) ?? ""
    let title = (w[kCGWindowName as String] as? String) ?? ""
    let layer = (w[kCGWindowLayer as String] as? Int) ?? 1
    let num = w[kCGWindowNumber as String] as? Int
    if layer == 0 && (owner.contains("Antigravity") || owner.contains("Electron") || owner.contains("Code")) {
      if title.contains(${JSON.stringify(workspaceName)}) {
        if let n = num { print(n); exit(0) }
      }
      if frontIdeId == nil && title.isEmpty {
        frontIdeId = num
      }
    }
  }
  if let f = frontIdeId { print(f) }
}`;
      return new Promise<number | null>((resolve) => {
        const proc = childProcess.spawn('/usr/bin/swift', ['-e', swiftCode], {
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        let out = '';
        proc.stdout?.on('data', (c) => {
          out += String(c);
        });
        const timer = setTimeout(() => {
          try {
            proc.kill();
          } catch {
            // ignore
          }
          resolve(null);
        }, 4000);
        proc.once('exit', () => {
          clearTimeout(timer);
          const id = Number(out.trim());
          resolve(Number.isInteger(id) && id > 0 ? id : null);
        });
        proc.once('error', () => {
          clearTimeout(timer);
          resolve(null);
        });
      });
    };

    const hasPermission = await (async (): Promise<boolean> => {
      const swiftCheck = `import CoreGraphics; if CGPreflightScreenCaptureAccess() { print("1") } else { _ = CGRequestScreenCaptureAccess(); print("0") }`;
      return new Promise<boolean>((resolve) => {
        const proc = childProcess.spawn('/usr/bin/swift', ['-e', swiftCheck], {
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        let out = '';
        proc.stdout?.on('data', (c) => {
          out += String(c);
        });
        const timer = setTimeout(() => {
          try {
            proc.kill();
          } catch {
            // ignore
          }
          resolve(true);
        }, 3000);
        proc.once('exit', () => {
          clearTimeout(timer);
          resolve(out.trim() === '1');
        });
        proc.once('error', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
    })();
    try {
      if (!hasPermission) {
        if (!this.screenPermissionPrompted) {
          this.screenPermissionPrompted = true;
          void vscode.window
            .showInformationMessage(
              'Dev2Share: To capture real IDE screenshots on macOS, add Antigravity IDE to System Settings → Privacy & Security → Screen & System Audio Recording (top list) and toggle it ON.',
              'Open Screen Recording Settings',
            )
            .then((choice) => {
              if (choice === 'Open Screen Recording Settings') {
                void vscode.env.openExternal(
                  vscode.Uri.parse('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'),
                );
              }
            });
        }
        return [];
      }

      let windowId: number | null = null;
      for (let i = 0; i < Math.min(3, snippets.length); i += 1) {
        const snip = snippets[i];
        const absFile = path.resolve(workspacePath, snip.filePath);
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absFile));
        await vscode.window.showTextDocument(doc, {
          viewColumn: vscode.ViewColumn.One,
          preserveFocus: false,
          preview: true,
        });
        await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
        await new Promise((r) => setTimeout(r, 650));

        if (!windowId) {
          windowId = await findIdeWindowId();
          if (!windowId) break;
        }

        const cleanName = snip.filePath.replace(/[\\/]+/g, '_').replace(/[^a-zA-Z0-9_.-]/g, '');
        const outPath = path.join(backendDir, `ide-${i + 1}-${cleanName}.png`);
        const ok = await new Promise<boolean>((resolve) => {
          const cap = childProcess.spawn(
            '/usr/sbin/screencapture',
            ['-x', '-o', '-l', String(windowId), outPath],
            { stdio: 'ignore' },
          );
          cap.once('exit', (code) => resolve(code === 0));
          cap.once('error', () => resolve(false));
        });
        if (!ok) continue;
        const stat = await fs.stat(outPath).catch(() => null);
        if (!stat || stat.size < 5000) continue;

        items.push({
          id: crypto.createHash('sha1').update(`ide:${outPath}`).digest('hex').slice(0, 12),
          name: `${snip.label}: ${path.basename(snip.filePath)}`,
          kind: 'image',
          source: 'uploaded',
          filePath: outPath,
          previewUri: '',
          selected: true,
          pageTitle: `${snip.label} — ${snip.filePath}`,
          captureStatus: 'code-visual',
        });
      }
    } catch (err) {
      this.logger.warn('Real IDE backend screenshot capture skipped', err);
    } finally {
      this.panel?.reveal(vscode.ViewColumn.One, false);
    }

    return items;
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
    const mobileTypes = new Set(['flutter', 'dart', 'react-native', 'android', 'ios', 'mobile-app']);
    const isMobileRoot = mobileTypes.has(rootProject.projectType.toLowerCase());
    const webTypes = new Set(['react', 'nextjs', 'vue', 'nuxt', 'angular', 'svelte', 'astro', 'website', 'vite']);
    const backendTypes = new Set(['nodejs', 'express', 'nestjs', 'fastapi', 'django', 'flask', 'python', 'spring-boot', 'java', 'laravel', 'php', 'go', 'csharp', 'dotnet', 'rust']);
    const hasWeb =
      projects.some((p) => webTypes.has(p.projectType.toLowerCase())) ||
      allFrameworks.some((f) => /^(?:react|next\.?js|vue|nuxt|angular|svelte|astro|vite)$/i.test(f));
    const hasBackend =
      projects.some((p) => backendTypes.has(p.projectType.toLowerCase())) ||
      allFrameworks.some((f) => /^(?:fastapi|django|flask|express|nestjs|spring boot|laravel)$/i.test(f));
    const resolvedType =
      !isMobileRoot && hasWeb && hasBackend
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
        void (async () => {
          await Promise.all([this.restoreLinkedInSession(), this.syncAiKeyStatus()]);
          if (this.isAnalysing) {
            this.postMessage({
              type: 'extension:loading',
              isLoading: true,
              statusText: this.loadingStatusText,
              progress: this.loadingProgress,
            });
          } else {
            this.postState();
          }
        })();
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
          if (msg.appLink !== undefined) {
            target.appLink = msg.appLink.trim() || undefined;
          }
          target.brainstorm = msg.brainstorm;
          const selectedProject = this.getSelectedProject();
          if (selectedProject) {
            this.approvalService.invalidateForModifiedPayload(
              selectedProject.projectId,
              'linkedin-text-publish',
            );
          }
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
          const selectedProject = this.getSelectedProject();
          if (selectedProject) {
            this.approvalService.invalidateForModifiedPayload(
              selectedProject.projectId,
              'linkedin-text-publish',
            );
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
        void this.context.globalState?.update('dev2linkedin.aiProvider', this.aiProvider);
        void this.context.globalState?.update('dev2linkedin.aiModel', this.aiModel);
        void this.syncAiKeyStatus().then(() => this.postState());
        break;
      }
      case 'webview:setAiConfig':
        this.aiProvider = msg.provider;
        this.aiModel = msg.model;
        void this.context.globalState?.update('dev2linkedin.aiProvider', this.aiProvider);
        void this.context.globalState?.update('dev2linkedin.aiModel', this.aiModel);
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
        void this.handleGeneratePost(msg.style, msg.tone, {
          targetAudience: msg.targetAudience,
          length: msg.length,
          mode: msg.mode,
          currentDraftText: msg.currentDraftText,
        });
        break;
      }
      case 'webview:saveDraft': {
        const saved = this.draftManager.updateContent(msg.draftId, msg.fullText, msg.hashtags);
        if (saved) {
          this.approvalService.invalidateForModifiedPayload(
            saved.projectId,
            'linkedin-text-publish',
          );
        }
        void this.context.globalState?.update('dev2linkedin.drafts', this.draftManager.exportSnapshot());
        this.postState();
        break;
      }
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
      case 'webview:deleteHistoryItem':
        if (this.publishingHistory.remove(msg.historyId)) {
          void this.context.globalState?.update(
            'dev2linkedin.publishingHistory',
            this.publishingHistory.exportSnapshot(),
          );
        }
        this.postState();
        break;
      case 'webview:clearHistory':
        this.publishingHistory.clear();
        void this.context.globalState?.update(
          'dev2linkedin.publishingHistory',
          this.publishingHistory.exportSnapshot(),
        );
        this.postState();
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
      case 'webview:submitSupportComplaint':
        void this.submitSupportComplaint(msg);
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

  private async refreshDynamicModelsForProvider(provider: AIProviderId, apiKey: string): Promise<void> {
    if (provider === 'gemini') {
      const liveModels = await fetchAvailableGeminiModels(apiKey);
      if (liveModels.length > 0) {
        this.dynamicModels.gemini = liveModels;
        if (!liveModels.some((m) => m.id === this.aiModel)) {
          this.aiModel = liveModels[0].id;
          void this.context.globalState?.update('dev2linkedin.aiModel', this.aiModel);
        }
      }
    } else if (provider === 'ollama') {
      const liveModels = await fetchAvailableOllamaModels(apiKey);
      if (liveModels.length > 0) {
        this.dynamicModels.ollama = liveModels;
        if (!liveModels.some((m) => m.id === this.aiModel)) {
          this.aiModel = liveModels[0].id;
          void this.context.globalState?.update('dev2linkedin.aiModel', this.aiModel);
        }
      }
    }
  }

  private async syncAiKeyStatus(): Promise<void> {
    const stored = await this.context.secrets?.get(`dev2linkedin.aiKey.${this.aiProvider}`);
    this.aiApiKey = stored?.trim() ?? '';
    this.aiKeyConfigured = this.aiApiKey.length > 0;
    if (this.aiKeyConfigured) {
      this.cloudAiConsent = true;
      if (!this.dynamicModels[this.aiProvider] || this.dynamicModels[this.aiProvider]!.length === 0) {
        await this.refreshDynamicModelsForProvider(this.aiProvider, this.aiApiKey);
      }
    }
  }

  private async saveAiKey(provider: AIProviderId, apiKey: string): Promise<void> {
    if (!apiKey) {
      await this.context.secrets?.delete(`dev2linkedin.aiKey.${provider}`);
      if (this.aiProvider === provider) {
        this.aiKeyConfigured = false;
        this.aiApiKey = '';
      }
      if (provider === 'ollama') {
        delete this.dynamicModels.ollama;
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
    this.aiAnalysisError = null;
    await this.refreshDynamicModelsForProvider(provider, apiKey);
    void this.context.globalState?.update('dev2linkedin.aiProvider', this.aiProvider);
    this.postState();
    void vscode.window.showInformationMessage(`Dev2Share: ${provider} API key verified and saved!`);
  }

  private async promptForApiKeyModal(customMessage?: string): Promise<void> {
    const entry = AI_MODEL_CATALOG.find((p) => p.id === this.aiProvider) ?? AI_MODEL_CATALOG[0];
    const choice = await vscode.window.showWarningMessage(
      customMessage ??
        `Please provide an API key for your use (${entry.name}) to run Analyse Project.`,
      { modal: true },
      'Enter API Key',
      'Get API Key',
    );

    if (choice === 'Get API Key') {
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

  private async promptForApiKeyOnce(): Promise<void> {
    if (this.hasPromptedForAiKey) return;
    this.hasPromptedForAiKey = true;
    await this.promptForApiKeyModal();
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

  private async buildAiCandidateChain(): Promise<
    Array<{ providerId: AIProviderId; modelId: string; apiKey: string; label: string }>
  > {
    const candidates: Array<{
      providerId: AIProviderId;
      modelId: string;
      apiKey: string;
      label: string;
    }> = [];
    const seen = new Set<string>();

    const pushCandidate = (providerId: AIProviderId, modelId: string, apiKey: string) => {
      const key = `${providerId}:${modelId}`;
      if (seen.has(key)) return;
      seen.add(key);
      const entry = AI_MODEL_CATALOG.find((p) => p.id === providerId);
      candidates.push({
        providerId,
        modelId,
        apiKey,
        label: `${entry?.name ?? providerId} (${modelId})`,
      });
    };

    // 1. User's currently selected provider & model first
    if (this.aiApiKey || this.aiProvider === 'ollama') {
      pushCandidate(this.aiProvider, this.aiModel, this.aiApiKey);
    }

    // 2. Other models on the same provider (prioritize proven Flash models first on 503/429)
    if (this.aiApiKey || this.aiProvider === 'ollama') {
      const sameProviderEntry = AI_MODEL_CATALOG.find((p) => p.id === this.aiProvider);
      const dynamicList = this.dynamicModels[this.aiProvider] ?? [];
      const priorityFallbacks =
        this.aiProvider === 'gemini'
          ? [
              'gemini-2.5-flash',
              'gemini-2.5-flash-lite',
              'gemini-2.0-flash',
              'gemini-3-flash-preview',
              'gemini-3.5-flash-lite',
            ]
          : [];
      const fallbackModels = [
        ...priorityFallbacks,
        ...(sameProviderEntry?.models.map((m) => m.id) ?? []),
        ...dynamicList.map((m) => m.id),
      ];
      let addedSameProvider = 0;
      for (const mId of fallbackModels) {
        if (mId === this.aiModel) continue;
        pushCandidate(this.aiProvider, mId, this.aiApiKey);
        addedSameProvider += 1;
        if (addedSameProvider >= 10) break;
      }
    }

    // 3. Other providers that already have a saved API key in SecretStorage
    for (const entry of AI_MODEL_CATALOG) {
      if (entry.id === this.aiProvider) continue;
      const stored = (await this.context.secrets?.get(`dev2linkedin.aiKey.${entry.id}`))?.trim() ?? '';
      if (stored) {
        const modelId = this.dynamicModels[entry.id]?.[0]?.id ?? entry.models[0]?.id;
        if (modelId) {
          pushCandidate(entry.id, modelId, stored);
        }
      } else if (entry.id === 'ollama') {
        const ollamaCheck = await verifyProviderApiKey('ollama', '');
        if (ollamaCheck.valid) {
          const modelId = this.dynamicModels.ollama?.[0]?.id ?? entry.models[0]?.id ?? 'llama3.2';
          pushCandidate('ollama', modelId, '');
        }
      }
    }

    return candidates.slice(0, 14);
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

    const chosenEntry = AI_MODEL_CATALOG.find((p) => p.id === this.aiProvider) ?? AI_MODEL_CATALOG[0];
    const usingLocalOllama = this.aiProvider === 'ollama' && this.aiApiKey.trim().length === 0;
    if (!usingLocalOllama) {
      if (!this.aiApiKey) {
        return {
          ok: false,
          error: `Please provide an API key for ${chosenEntry.name} (${this.aiModel}).`,
        };
      }
      if (!this.cloudAiConsent) {
        return {
          ok: false,
          error: `Please allow cloud AI analysis for ${chosenEntry.name} or provide your API key.`,
        };
      }
    }

    const candidates = await this.buildAiCandidateChain();
    const manifest = buildSanitizedProjectManifest(
      project,
      usingLocalOllama ? true : this.cloudAiConsent,
    );

    let lastError = 'AI analysis failed.';
    const now = Date.now();
    const healthyCandidates = candidates.filter(
      (c) => (this.modelCooldownUntil.get(`${c.providerId}:${c.modelId}`) ?? 0) <= now,
    );
    const orderedCandidates =
      healthyCandidates.length > 0
        ? [
            ...healthyCandidates,
            ...candidates.filter((c) => !healthyCandidates.includes(c)),
          ]
        : candidates;

    for (let pass = 0; pass < 2; pass += 1) {
      let sawTransient = false;
      if (pass === 1) {
        emitProgress?.(44, 'Waiting briefly for AI capacity and retrying...');
        await new Promise((resolve) => setTimeout(resolve, 1200 + Math.floor(Math.random() * 400)));
      }

      for (let i = 0; i < orderedCandidates.length; i += 1) {
        const candidate = orderedCandidates[i];
        try {
          emitProgress?.(
            44,
            i === 0 && pass === 0
              ? `Analysing architecture & features via ${candidate.label}...`
              : `Switching to fallback AI model: ${candidate.label}...`,
          );
          const provider = createAIProvider(candidate.providerId, candidate.apiKey, candidate.modelId);
          const result = await this.aiAnalysisService.analyse(provider, manifest, excerpts);
          emitProgress?.(54, 'Validating AI response against source evidence...');
          this.aiAnalysis = result;

          if (candidate.providerId !== this.aiProvider || candidate.modelId !== this.aiModel) {
            this.aiProvider = candidate.providerId;
            this.aiModel = candidate.modelId;
            this.aiApiKey = candidate.apiKey;
            this.aiKeyConfigured = candidate.apiKey.length > 0;
          }

          const workflowLines = result.userWorkflow?.length
            ? `How it works:\n${result.userWorkflow.map((w, idx) => `${idx + 1}. ${w}`).join('\n')}`
            : '';
          const featureLines = result.features
            .map((f) => `- ${f.claim} [${f.confidence ?? 'Confirmed'} • ${f.evidenceSource}]`)
            .join('\n');

          const aiSummary = [
            result.executiveSummary || result.description,
            result.problemSolved ? `Problem it solves: ${result.problemSolved}` : '',
            workflowLines,
            result.architecture ? `How it's structured: ${result.architecture}` : '',
            featureLines ? `Verified Features:\n${featureLines}` : '',
          ]
            .filter(Boolean)
            .join('\n\n');

          project.brainstorm = aiSummary;
          return { ok: true };
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          const isTransient = /429|503|rate limit|high demand|timeout|network/i.test(lastError);
          if (isTransient) {
            sawTransient = true;
            this.modelCooldownUntil.set(`${candidate.providerId}:${candidate.modelId}`, Date.now() + 30_000);
          }
          this.logger.warn(`AI model ${candidate.label} failed, trying next fallback if available`, err);
        }
      }

      if (!sawTransient) break;
    }

    return { ok: false, error: lastError };
  }

  private async handleGeneratePost(
    style: import('@dev2linkedin/shared-types').PostStyle,
    tone: 'professional' | 'storytelling' | 'technical',
    extra: {
      targetAudience?: string;
      length?: 'short' | 'medium' | 'long';
      mode?: import('@dev2linkedin/shared-types').PostRefinementMode;
      currentDraftText?: string;
    } = {},
  ): Promise<void> {
    if (this.activeGeneratePromise) {
      return this.activeGeneratePromise;
    }

    const mode = extra.mode ?? 'generate';
    const emitPostProgress = (progress: number, statusText: string) => {
      this.loadingProgress = progress;
      this.loadingStatusText = statusText;
      this.postMessage({
        type: 'extension:loading',
        isLoading: true,
        title: 'Preparing LinkedIn Post',
        statusText,
        progress,
      });
    };

    const run = async (): Promise<void> => {
      const selected = this.getSelectedProject();
      if (!selected) {
        this.postMessage({ type: 'extension:loading', isLoading: false });
        this.postMessage({
          type: 'extension:error',
          message: 'Please analyse a project first before generating a LinkedIn post.',
        });
        return;
      }

      try {
        const modeStatus =
          mode === 'regenerate-hook'
            ? `Generating fresh opening hooks for ${selected.projectName}...`
            : mode === 'improve-tone'
              ? `Polishing professional tone for ${selected.projectName}...`
              : mode === 'simplify-tech'
                ? `Simplifying technical explanations for ${selected.projectName}...`
                : `Preparing highlights and selected media for ${selected.projectName}...`;
        emitPostProgress(12, modeStatus);

        const workspace = detectWorkspaceInfo();
        let aiSucceeded = Boolean(this.aiAnalysis && this.aiAnalysis.projectId === selected.projectId);
        let aiError: string | undefined;
        if (!aiSucceeded && workspace.available && workspace.path) {
          emitPostProgress(24, `Analysing ${selected.projectName} with ${this.aiModel}...`);
          const aiRes = await this.runAiProjectAnalysis(selected, workspace.path, (pct, stageText) => {
            emitPostProgress(Math.min(55, Math.max(24, pct)), stageText);
          });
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

        const plainExplanation = [
          this.aiAnalysis?.executiveSummary || this.aiAnalysis?.description || '',
          this.aiAnalysis?.problemSolved ? `Problem it solves: ${this.aiAnalysis.problemSolved}` : '',
          this.aiAnalysis?.userWorkflow?.length
            ? `How it works:\n${this.aiAnalysis.userWorkflow.map((w) => `- ${w}`).join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n');

        const customDesc =
          selected.brainstorm?.trim() ||
          (aiSucceeded && plainExplanation ? plainExplanation : '') ||
          selected.readmeSummary ||
          selected.description ||
          '';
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

        const existingDraftText =
          extra.currentDraftText ?? this.draftManager.list()[0]?.fullText ?? '';

        const genOptions: import('@dev2linkedin/shared-types').PostGenerationOptions = {
          style,
          tone,
          length: extra.length ?? 'medium',
          language: 'en',
          includeHashtags: true,
          includeEmojis: true,
          technicalDetail: tone === 'technical' ? 'high' : 'medium',
          customDescription: customDesc,
          problemStatement: aiSucceeded ? this.aiAnalysis?.problemSolved : undefined,
          developedBy: selected.developedBy,
          teamCrew: selected.teamCrew,
          appLink: selected.appLink,
          attachedMediaSummary,
          targetAudience: extra.targetAudience,
          mode,
          currentDraftText: existingDraftText,
        };

        let draft: import('@dev2linkedin/shared-types').LinkedInPostDraft | null = null;
        const canUseAiWriter =
          (this.aiProvider === 'ollama' && !this.aiApiKey) ||
          (this.cloudAiConsent && Boolean(this.aiApiKey));

        if (canUseAiWriter) {
          const candidates = await this.buildAiCandidateChain();
          for (let i = 0; i < candidates.length; i += 1) {
            const candidate = candidates[i];
            emitPostProgress(
              65,
              i === 0
                ? `Preparing your LinkedIn post via ${candidate.label}...`
                : `Switching to fallback AI model: ${candidate.label}...`,
            );
            try {
              const provider = createAIProvider(candidate.providerId, candidate.apiKey, candidate.modelId);
              draft = await this.postGen.generateWithAiProvider(
                provider,
                selected,
                genOptions,
                this.aiAnalysis,
              );
              if (candidate.providerId !== this.aiProvider || candidate.modelId !== this.aiModel) {
                this.aiProvider = candidate.providerId;
                this.aiModel = candidate.modelId;
                this.aiApiKey = candidate.apiKey;
                this.aiKeyConfigured = candidate.apiKey.length > 0;
              }
              break;
            } catch (err) {
              this.logger.warn(`AI post writer ${candidate.label} failed, trying fallback`, err);
            }
          }
          if (!draft) {
            emitPostProgress(82, 'AI writer unavailable — composing structured LinkedIn draft...');
          }
        } else {
          emitPostProgress(75, 'Composing structured LinkedIn post from project highlights...');
        }

        if (!draft) {
          draft = this.postGen.generateFromProject(selected, genOptions, this.aiAnalysis);
        }

        emitPostProgress(94, 'Validating post format, quality checks, and hashtags...');
        this.draftManager.save(draft);
        void this.context.globalState?.update('dev2linkedin.drafts', this.draftManager.exportSnapshot());
        this.activeSection = 'post-studio';
        emitPostProgress(100, 'LinkedIn post prepared! Opening Preview & Publish...');
        this.postState();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error('LinkedIn post preparation failed', err);
        this.postMessage({ type: 'extension:error', message });
        void vscode.window.showErrorMessage(`Dev2Share: Failed to generate post (${message}).`);
      } finally {
        this.activeGeneratePromise = null;
        this.loadingProgress = 0;
        this.postMessage({ type: 'extension:loading', isLoading: false });
      }
    };

    this.activeGeneratePromise = run();
    return this.activeGeneratePromise;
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
      dynamicModels: this.dynamicModels,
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
      supportEmail:
        vscode.workspace.getConfiguration('dev2linkedin').get<string>('supportEmail')?.trim() ||
        'likitha.arjava@gmail.com',
      supportTickets: [...this.supportTickets],
      lastUpdated: new Date().toISOString(),
    };
  }

  private async submitSupportComplaint(msg: {
    category: string;
    subject: string;
    message: string;
    userEmail?: string;
    includeDiagnostics?: boolean;
  }): Promise<void> {
    const supportEmail =
      vscode.workspace.getConfiguration('dev2linkedin').get<string>('supportEmail')?.trim() ||
      'likitha.arjava@gmail.com';
    const backendUrl = (
      vscode.workspace.getConfiguration('dev2linkedin').get<string>('oauthBackendUrl') ||
      'https://dev2share-oauth-backend.onrender.com'
    ).replace(/\/+$/, '');
    const selected = this.getSelectedProject();
    const version =
      typeof this.context.extension.packageJSON?.version === 'string'
        ? this.context.extension.packageJSON.version
        : '0.1.0';

    let deliveredByBackend = false;
    try {
      const res = await fetch(`${backendUrl}/api/support/complaint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: msg.category,
          subject: msg.subject,
          message: msg.message,
          userEmail: msg.userEmail,
          projectName: msg.includeDiagnostics ? selected?.projectName : undefined,
          projectType: msg.includeDiagnostics ? selected?.projectType : undefined,
          extensionVersion: msg.includeDiagnostics ? version : undefined,
          platform: msg.includeDiagnostics ? `${process.platform} (${process.arch})` : undefined,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as { emailSent?: boolean };
        deliveredByBackend = Boolean(data.emailSent);
      }
    } catch {
      deliveredByBackend = false;
    }

    if (!deliveredByBackend) {
      try {
        const fsRes = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(supportEmail)}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            name: msg.userEmail || 'Dev2Share User',
            email: msg.userEmail || supportEmail,
            _subject: `[Dev2Share ${msg.category}] ${msg.subject}`,
            category: msg.category,
            message: `${msg.message}${
              msg.includeDiagnostics
                ? `\n\nProject: ${selected?.projectName ?? 'N/A'} (${selected?.projectType ?? 'N/A'}) | Dev2Share v${version} | ${process.platform} (${process.arch})`
                : ''
            }`,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (fsRes.ok) {
          const fsData = (await fsRes.json()) as { success?: string | boolean };
          deliveredByBackend = fsData.success === true || fsData.success === 'true';
        }
      } catch {
        deliveredByBackend = false;
      }
    }

    if (!deliveredByBackend) {
      const diagBlock = msg.includeDiagnostics
        ? `\n\n---\nProject: ${selected?.projectName ?? 'N/A'} (${selected?.projectType ?? 'N/A'})\nDev2Share: v${version}\nOS: ${process.platform} (${process.arch})`
        : '';
      const fromLine = msg.userEmail ? `Reply-To: ${msg.userEmail}\n\n` : '';
      const gmailComposeUrl =
        `https://mail.google.com/mail/?view=cm&fs=1` +
        `&to=${encodeURIComponent(supportEmail)}` +
        `&su=${encodeURIComponent(`[Dev2Share ${msg.category}] ${msg.subject}`)}` +
        `&body=${encodeURIComponent(`${fromLine}${msg.message}${diagBlock}`)}`;
      await vscode.env.openExternal(vscode.Uri.parse(gmailComposeUrl));
    }

    const ticket: SupportTicketRecord = {
      id: crypto.randomUUID(),
      category: msg.category,
      subject: msg.subject,
      message: msg.message,
      userEmail: msg.userEmail,
      projectName: selected?.projectName,
      deliveryMethod: deliveredByBackend ? 'backend-email' : 'mailto',
      createdAt: new Date().toISOString(),
    };
    this.supportTickets = [ticket, ...this.supportTickets].slice(0, 50);
    await this.context.globalState?.update('dev2linkedin.supportTickets', this.supportTickets);
    this.postState();
    this.postMessage({
      type: 'extension:success',
      title: deliveredByBackend ? 'Complaint Sent!' : 'Support Email Ready',
      message: deliveredByBackend
        ? `Your complaint has been sent directly to ${supportEmail}.`
        : `Your complaint has been opened in your mail app to send to ${supportEmail}.`,
    });
  }

  private getMergedMedia(): ProjectMediaItem[] {
    const selected = this.getSelectedProject();
    const isMobile =
      selected &&
      ['flutter', 'dart', 'mobile-app', 'react-native', 'android', 'ios'].includes(
        selected.projectType.toLowerCase(),
      );
    const hasCapturedWebsite = this.uploadedMedia.some(
      (m) => m.kind === 'image' && m.captureStatus === 'captured',
    );
    let detected = (selected?.media ?? []).filter((m) =>
      isMobile || hasCapturedWebsite ? m.kind === 'logo' : true,
    );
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
      this.postMessage({
        type: 'extension:loading',
        isLoading: true,
        title: 'Publishing to LinkedIn',
        statusText: 'Authorizing publication...',
        progress: 15,
      });
      const approvalPayload = {
        authorUrn: this.linkedinMemberUrn,
        fullText: draft.fullText,
        mediaPaths: selectedMedia.map((m) => m.filePath),
      };
      const approval = this.approvalService.createRequest({
        userId: 'local-user',
        projectId: draft.projectId,
        actionType: 'linkedin-text-publish',
        destination: 'linkedin:main-feed',
        payload: approvalPayload,
      });
      this.approvalService.decide(approval.approvalId, 'local-user', 'approved');
      this.actionAuthService.authorizeAndConsume({
        approvalId: approval.approvalId,
        userId: 'local-user',
        actionType: 'linkedin-text-publish',
        destination: 'linkedin:main-feed',
        payload: approvalPayload,
      });

      const uploadedUrns: string[] = [];
      if (selectedVideos.length > 0) {
        const videoFile = selectedVideos[0];
        this.postMessage({
          type: 'extension:loading',
          isLoading: true,
          title: 'Publishing to LinkedIn',
          statusText: `Uploading video "${videoFile.name}" to LinkedIn...`,
          progress: 35,
        });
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
          onProgress: (percent, stage) => {
            const mapped = Math.min(80, 35 + Math.round((percent / 100) * 45));
            this.postMessage({
              type: 'extension:loading',
              isLoading: true,
              title: 'Publishing to LinkedIn',
              statusText:
                stage === 'processing'
                  ? 'LinkedIn is processing your video...'
                  : 'Uploading video to LinkedIn...',
              progress: mapped,
            });
          },
        });
        uploadedUrns.push(videoUrn);
      } else if (selectedImages.length > 0) {
        const imageService = new LinkedInImagesService(apiVersion);
        const imagesToUpload = selectedImages.slice(0, 9);
        for (let i = 0; i < imagesToUpload.length; i += 1) {
          const img = imagesToUpload[i];
          this.postMessage({
            type: 'extension:loading',
            isLoading: true,
            title: 'Publishing to LinkedIn',
            statusText: `Uploading image ${i + 1} of ${imagesToUpload.length} (${img.name})...`,
            progress: 25 + Math.round(((i + 1) / imagesToUpload.length) * 50),
          });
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

      this.postMessage({
        type: 'extension:loading',
        isLoading: true,
        title: 'Publishing to LinkedIn',
        statusText: 'Submitting post to LinkedIn...',
        progress: 88,
      });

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
      activeSection: this.panel ? state.activeSection : null,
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
