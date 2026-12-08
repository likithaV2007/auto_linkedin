import * as vscode from 'vscode';
import type { WorkspaceInfo } from '@dev2linkedin/shared-types';

export function detectWorkspaceInfo(): WorkspaceInfo {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    return {
      available: false,
      name: null,
      path: null,
      folderCount: 0,
      detectedProject: null,
    };
  }

  const primary = folders[0];
  return {
    available: true,
    name: vscode.workspace.name ?? primary.name,
    path: primary.uri.fsPath,
    folderCount: folders.length,
    detectedProject: {
      name: primary.name,
      type: 'Workspace Project (Placeholder)',
      status: 'placeholder',
    },
  };
}
