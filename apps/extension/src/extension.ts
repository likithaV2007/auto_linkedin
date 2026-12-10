import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import { CONFIG_SECTION, DEFAULT_CONFIG, type LogLevel } from '@dev2linkedin/configuration';
import { CompletionEngine, NullAntigravityAgentAdapter } from '@dev2linkedin/completion-engine';
import type { NavSectionId } from '@dev2linkedin/shared-types';
import { ExtensionLogger } from './logger';
import { Dev2LinkedInSidebarProvider } from './sidebar';
import { DashboardPanelManager } from './dashboardPanel';
import { detectWorkspaceInfo } from './workspace';
import { IdeCompatibilityAdapter } from './ideAdapter';

let logger: ExtensionLogger | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const logLevel = config.get<LogLevel>('logLevel', DEFAULT_CONFIG.logLevel);

  logger = new ExtensionLogger('Dev2LinkedIn', logLevel);
  context.subscriptions.push(logger);

  try {
    const ideAdapter = new IdeCompatibilityAdapter();
    const capabilities = ideAdapter.detectCapabilities(context);
    logger.info('Activating Dev2Share extension...', capabilities);

    const version =
      typeof context.extension.packageJSON?.version === 'string'
        ? context.extension.packageJSON.version
        : '0.1.0';

    const sidebarProvider = new Dev2LinkedInSidebarProvider(version, context.extensionUri);
    sidebarProvider.updateState({ projectName: detectWorkspaceInfo().name });
    const sidebarRegistration = vscode.window.registerWebviewViewProvider(
      Dev2LinkedInSidebarProvider.viewType,
      sidebarProvider,
    );
    context.subscriptions.push(sidebarRegistration);

    const completionEngine = new CompletionEngine({
      enabled: config.get<boolean>('completion.enabled', true),
      cooldownMs: config.get<number>('completion.cooldownMinutes', 5) * 60 * 1000,
      excludedProjects: config.get<string[]>('completion.excludedProjects', []),
    });

    const agentAdapter = new NullAntigravityAgentAdapter();
    logger.info(agentAdapter.getStatusMessage());

    const dashboardManager = new DashboardPanelManager(
      context,
      logger,
      completionEngine,
      (sync) => sidebarProvider.updateState(sync),
    );
    context.subscriptions.push(dashboardManager);

    const register = (command: string, handler: (...args: unknown[]) => unknown) => {
      context.subscriptions.push(
        vscode.commands.registerCommand(command, async (...args: unknown[]) => {
          try {
            return await handler(...args);
          } catch (err) {
            logger?.error(`Command "${command}" failed`, err);
            void vscode.window.showErrorMessage(
              `Dev2LinkedIn: Command failed (${err instanceof Error ? err.message : String(err)})`,
            );
          }
        }),
      );
    };

    register('dev2linkedin.openDashboard', () => {
      logger?.info('Opening Dev2LinkedIn Dashboard');
      dashboardManager.open('project-analysis');
    });

    register('dev2linkedin.analyseProject', async () => {
      const workspace = detectWorkspaceInfo();
      logger?.info('Project analysis requested', workspace);
      dashboardManager.open('project-analysis');
      const projects = await dashboardManager.refreshProjects({ autoCapture: true });
      if (dashboardManager.wasAnalyseBlockedByMissingKey() || dashboardManager.wasLastAnalyseFailed()) {
        return;
      }
      void vscode.window.showInformationMessage(
        workspace.available
          ? `Dev2Share: Analysed ${projects.length} project(s) in "${workspace.name}".`
          : 'Dev2Share: No active workspace folder detected.',
      );
    });

    register('dev2linkedin.markProjectComplete', () => {
      const selected = dashboardManager.getSelectedProject();
      const projectId = selected?.projectId ?? 'workspace-default';
      const projectName = selected?.projectName ?? detectWorkspaceInfo().name ?? 'Current Project';
      const event = completionEngine.processSignal(
        {
          id: crypto.randomUUID(),
          projectId,
          source: 'manual',
          strength: 'strong',
          summary: 'Manual completion triggered by user',
          timestamp: new Date().toISOString(),
        },
        projectName,
      );
      dashboardManager.refreshState();
      if (event) {
        void vscode.window.showInformationMessage(
          `Dev2LinkedIn: "${projectName}" marked complete. Ready for post analysis.`,
        );
      }
    });

    register('dev2linkedin.generatePost', () => {
      logger?.info('Post generation requested');
      dashboardManager.open('post-studio');
      void vscode.window.showInformationMessage(
        'Dev2LinkedIn: Post & Publish opened.',
      );
    });

    register('dev2linkedin.openHistory', () => {
      logger?.info('Opening Publishing History');
      dashboardManager.open('linkedin-settings');
    });

    register('dev2linkedin.openSettings', () => {
      logger?.info('Opening LinkedIn Account Settings');
      dashboardManager.open('linkedin-settings');
    });

    register('dev2linkedin.navigateToSection', (sectionId: unknown) => {
      if (typeof sectionId === 'string') {
        dashboardManager.open(sectionId as NavSectionId);
      }
    });

    context.subscriptions.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        logger?.info('Workspace folders changed; refreshing dashboard state.');
        dashboardManager.refreshState();
      }),
    );

    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(CONFIG_SECTION)) {
          const updatedLevel = vscode.workspace
            .getConfiguration(CONFIG_SECTION)
            .get<LogLevel>('logLevel', DEFAULT_CONFIG.logLevel);
          logger?.setLevel(updatedLevel);
          logger?.info('Configuration updated', { logLevel: updatedLevel });
        }
      }),
    );

    logger.info('Dev2LinkedIn extension activated successfully.');
  } catch (err) {
    logger.error('Failed to activate Dev2LinkedIn extension', err);
    void vscode.window.showErrorMessage(
      `Dev2LinkedIn failed to activate: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function deactivate(): void {
  logger?.info('Deactivating Dev2LinkedIn extension.');
}
