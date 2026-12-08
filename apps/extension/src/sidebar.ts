import * as vscode from 'vscode';
import { NAV_SECTIONS, type NavSection, type NavSectionId } from '@dev2linkedin/shared-types';

export class SidebarNavItem extends vscode.TreeItem {
  public readonly sectionId: NavSectionId;

  constructor(section: NavSection) {
    super(section.label, vscode.TreeItemCollapsibleState.None);
    this.sectionId = section.id;
    this.tooltip = section.description;
    this.description = '';
    this.contextValue = `dev2linkedin.nav.${section.id}`;
    this.command = {
      command: 'dev2linkedin.navigateToSection',
      title: `Open ${section.label}`,
      arguments: [section.id],
    };
  }
}

export class Dev2LinkedInSidebarProvider implements vscode.TreeDataProvider<SidebarNavItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<SidebarNavItem | undefined | void>();
  public readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  public refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  public getTreeItem(element: SidebarNavItem): vscode.TreeItem {
    return element;
  }

  public getChildren(): SidebarNavItem[] {
    return NAV_SECTIONS.map((section) => new SidebarNavItem(section));
  }
}
