import * as vscode from 'vscode';
import { CONFIG_SECTION, DEFAULT_CONFIG, type LogLevel } from '@dev2linkedin/configuration';
import type { NavSectionId } from '@dev2linkedin/shared-types';
import { ExtensionLogger } from './logger';
import { Dev2LinkedInSidebarProvider } from './sidebar';
import { DashboardPanelManager } from './dashboardPanel';
import { detectWorkspaceInfo } from './workspace';

let logger: ExtensionLogger | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const logLevel = config.get<LogLevel>('logLevel', DEFAULT_CONFIG.logLevel);

  logger = new ExtensionLogger('Dev2LinkedIn', logLevel);
  context.subscriptions.push(logger);

  try {
    logger.info('Activating Dev2LinkedIn extension...');

    const sidebarProvider = new Dev2LinkedInSidebarProvider();
    const treeView = vscode.window.createTreeView('dev2linkedin.navigationView', {
      treeDataProvider: sidebarProvider,
      showCollapseAll: false,
    });
    context.subscriptions.push(treeView);

    const dashboardManager = new DashboardPanelManager(context, logger);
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
      dashboardManager.open('dashboard');
    });

    register('dev2linkedin.analyseProject', () => {
      const workspace = detectWorkspaceInfo();
      logger?.info('Project analysis requested', workspace);
      dashboardManager.open('project-analysis');
      void vscode.window.showInformationMessage(
        workspace.available
          ? `Dev2LinkedIn: Workspace "${workspace.name}" detected. Deep project analysis will be available in Milestone 02.`
          : 'Dev2LinkedIn: No active workspace folder detected.',
      );
    });

    register('dev2linkedin.generatePost', () => {
      logger?.info('Post generation requested');
      dashboardManager.open('post-studio');
      void vscode.window.showInformationMessage(
        'Dev2LinkedIn: Post Studio opened. AI post generation will be enabled once an AI provider is connected.',
      );
    });

    register('dev2linkedin.openHistory', () => {
      logger?.info('Opening Publishing History');
      dashboardManager.open('publishing-history');
    });

    register('dev2linkedin.openSettings', () => {
      logger?.info('Opening General Settings');
      dashboardManager.open('general-settings');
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
