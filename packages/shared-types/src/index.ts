export type NavSectionId =
  | 'dashboard'
  | 'current-project'
  | 'project-analysis'
  | 'github-studio'
  | 'media-studio'
  | 'post-studio'
  | 'approval-center'
  | 'linkedin-settings'
  | 'publishing-history'
  | 'general-settings';

export interface NavSection {
  id: NavSectionId;
  label: string;
  description: string;
}

export const NAV_SECTIONS: NavSection[] = [
  { id: 'dashboard', label: 'Dashboard', description: 'Overview, status, and quick actions' },
  { id: 'current-project', label: 'Current Project', description: 'Active workspace and detected project' },
  { id: 'project-analysis', label: 'Project Analysis', description: 'Repository insights and milestones' },
  { id: 'github-studio', label: 'GitHub Studio', description: 'Commits, PRs, and release highlights' },
  { id: 'media-studio', label: 'Media Studio', description: 'Visuals, screenshots, and attachments' },
  { id: 'post-studio', label: 'Post Studio', description: 'Draft and refine LinkedIn posts' },
  { id: 'approval-center', label: 'Approval Center', description: 'Review and approve queued posts' },
  { id: 'linkedin-settings', label: 'LinkedIn Settings', description: 'LinkedIn account and publishing rules' },
  { id: 'publishing-history', label: 'Publishing History', description: 'Past posts and delivery logs' },
  { id: 'general-settings', label: 'General Settings', description: 'Extension preferences and logging' },
];

export type IntegrationStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface IntegrationState {
  id: 'linkedin' | 'github' | 'ai-provider';
  name: string;
  status: IntegrationStatus;
  detail: string;
}

export interface WorkspaceInfo {
  available: boolean;
  name: string | null;
  path: string | null;
  folderCount: number;
  detectedProject: {
    name: string;
    type: string;
    status: 'placeholder' | 'analysed';
  } | null;
}

export interface ActivityItem {
  id: string;
  title: string;
  timestamp: string;
  category: 'system' | 'analysis' | 'post' | 'approval';
}

export interface ApprovalItem {
  id: string;
  title: string;
  createdAt: string;
  status: 'pending' | 'approved' | 'rejected';
}

export interface DashboardStats {
  analysedProjects: number;
  draftPosts: number;
  pendingApprovals: number;
  publishedPosts: number;
}

export interface ProjectManifest {
  projectId: string;
  workspaceId: string;
  projectName: string;
  projectType: string;
  languages: string[];
  frameworks: string[];
  dependencies: string[];
  description: string;
  readmeSummary: string;
  gitBranch: string | null;
  gitRemote: string | null;
  projectRootReference: string;
  detectedFiles: string[];
  confidence: number;
  warnings: string[];
  isMonorepo?: boolean;
}

export type CompletionSignalStrength = 'strong' | 'medium' | 'weak';

export type CompletionSignalSource =
  | 'manual'
  | 'git-commit'
  | 'build-task'
  | 'test-task'
  | 'workspace-change'
  | 'agent-adapter'
  | 'ide-inactivity';

export interface CompletionSignal {
  id: string;
  projectId: string;
  source: CompletionSignalSource;
  strength: CompletionSignalStrength;
  summary: string;
  timestamp: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface CompletionEvent {
  id: string;
  projectId: string;
  projectName: string;
  confidence: number;
  signals: CompletionSignal[];
  status: 'notified' | 'accepted' | 'dismissed' | 'cooldown-skipped' | 'duplicate-skipped';
  createdAt: string;
}

export interface DashboardState {
  productName: string;
  extensionVersion: string;
  extensionStatus: 'active' | 'initializing' | 'error';
  activeSection: NavSectionId;
  workspace: WorkspaceInfo;
  detectedProjects: ProjectManifest[];
  selectedProjectId: string | null;
  completionEvents: CompletionEvent[];
  integrations: IntegrationState[];
  recentActivity: ActivityItem[];
  pendingApprovals: ApprovalItem[];
  stats: DashboardStats;
  lastUpdated: string;
  errorMessage?: string;
}

export type WebviewToExtensionMessage =
  | { type: 'webview:ready' }
  | { type: 'webview:navigate'; section: NavSectionId }
  | { type: 'webview:refresh' }
  | { type: 'webview:selectProject'; projectId: string }
  | { type: 'webview:markComplete'; projectId?: string }
  | { type: 'webview:runCommand'; command: 'analyseProject' | 'generatePost' | 'openSettings' };

export type ExtensionToWebviewMessage =
  | { type: 'extension:state'; payload: DashboardState }
  | { type: 'extension:loading'; isLoading: boolean }
  | { type: 'extension:error'; message: string };
