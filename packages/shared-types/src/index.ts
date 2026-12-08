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

export type SecuritySeverity = 'Critical' | 'High' | 'Medium' | 'Low' | 'Informational';

export type SecurityFindingCategory =
  | 'secret'
  | 'sensitive-file'
  | 'entropy'
  | 'gitignore'
  | 'pii';

export interface SecurityFinding {
  id: string;
  ruleId: string;
  title: string;
  severity: SecuritySeverity;
  category: SecurityFindingCategory;
  filePath: string;
  line?: number;
  maskedSnippet: string;
  remediation: string;
  confidence: 'high' | 'medium' | 'low';
  resolved: boolean;
}

export interface SecurityAuditRecord {
  scanId: string;
  timestamp: string;
  workspaceRoot: string;
  filesScanned: number;
  filesExcluded: number;
  findingCounts: Record<SecuritySeverity, number>;
  blocked: boolean;
  durationMs: number;
  timedOut: boolean;
}

export interface SecurityReport {
  scanId: string;
  timestamp: string;
  blocked: boolean;
  blockReason?: string;
  findings: SecurityFinding[];
  audit: SecurityAuditRecord;
}

export interface SanitizedProjectManifest {
  projectId: string;
  projectName: string;
  projectType: string;
  languages: string[];
  frameworks: string[];
  readmeSummary: string;
  gitBranch: string | null;
  cloudConsentGranted: boolean;
  fieldsIncluded: string[];
}

export interface GitHubUploadManifest {
  includedFiles: string[];
  excludedFiles: string[];
  stagedFilesVerified: boolean;
  blockedBySecurity: boolean;
}

export type AIProviderId = 'openai' | 'gemini';

export interface EvidenceClaim {
  claim: string;
  evidenceSource: string;
}

export interface ProjectAnalysisResult {
  analysisId: string;
  projectId: string;
  provider: AIProviderId;
  projectName: string;
  projectCategory: string;
  description: string;
  mainTechnologies: string[];
  frameworks: string[];
  architecture: string;
  features: EvidenceClaim[];
  backendComponents: string[];
  frontendComponents: string[];
  integrations: string[];
  deploymentInfo: string | null;
  evidenceSources: string[];
  missingInformation: string[];
  securityWarnings: string[];
  showcaseReadiness: 'ready' | 'needs-info' | 'blocked';
  createdAt: string;
}

export type PostStyle =
  | 'professional-announcement'
  | 'technical-showcase'
  | 'development-journey'
  | 'new-project-launch'
  | 'portfolio-showcase'
  | 'learning-achievement';

export interface PostGenerationOptions {
  style: PostStyle;
  tone: 'professional' | 'storytelling' | 'technical';
  length: 'short' | 'medium' | 'long';
  language: string;
  includeHashtags: boolean;
  includeEmojis: boolean;
  technicalDetail: 'low' | 'medium' | 'high';
  githubUrl?: string;
  customDescription?: string;
  targetAudience?: string;
}

export interface PostVersion {
  versionId: string;
  content: string;
  hashtags: string[];
  createdAt: string;
  note: string;
}

export interface LinkedInPostDraft {
  draftId: string;
  projectId: string;
  style: PostStyle;
  hook: string;
  body: string;
  hashtags: string[];
  githubUrl: string | null;
  fullText: string;
  characterCount: number;
  status: 'draft' | 'pending-approval';
  versions: PostVersion[];
  updatedAt: string;
}

export type GitHubVisibility = 'public' | 'private';

export type ApprovalActionType =
  | 'cloud-ai-analysis'
  | 'github-repo-create'
  | 'github-source-push'
  | 'linkedin-image-upload'
  | 'linkedin-text-publish';

export interface ApprovalRecord {
  approvalId: string;
  userId: string;
  projectId: string;
  actionType: ApprovalActionType;
  destination: string;
  payloadHash: string;
  expiresAt: string;
  used: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'used';
  createdAt: string;
}

export interface PublishingHistoryRecord {
  id: string;
  projectId: string;
  destination: 'github' | 'linkedin';
  status: 'success' | 'failed';
  publicationId?: string;
  errorMessage?: string;
  timestamp: string;
}

export interface GitHubRepositoryRecord {
  name: string;
  owner: string;
  url: string;
  visibility: GitHubVisibility;
  branch: string;
  pushedAt: string;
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
  securityReport: SecurityReport | null;
  sanitizedManifest: SanitizedProjectManifest | null;
  githubUploadManifest: GitHubUploadManifest | null;
  cloudAiConsent: boolean;
  aiProvider: AIProviderId;
  aiAnalysis: ProjectAnalysisResult | null;
  postDrafts: LinkedInPostDraft[];
  githubHistory: GitHubRepositoryRecord[];
  approvalRecords: ApprovalRecord[];
  publishingHistory: PublishingHistoryRecord[];
  linkedinMemberName: string | null;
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
  | { type: 'webview:runSecurityScan' }
  | { type: 'webview:setCloudConsent'; granted: boolean }
  | { type: 'webview:setAiProvider'; provider: AIProviderId }
  | { type: 'webview:generatePost'; style: PostStyle; tone: 'professional' | 'storytelling' | 'technical' }
  | { type: 'webview:saveDraft'; draftId: string; fullText: string; hashtags: string[] }
  | { type: 'webview:requestPostApproval'; draftId: string }
  | { type: 'webview:decideApproval'; approvalId: string; decision: 'approved' | 'rejected' }
  | { type: 'webview:runCommand'; command: 'analyseProject' | 'generatePost' | 'openSettings' };

export type ExtensionToWebviewMessage =
  | { type: 'extension:state'; payload: DashboardState }
  | { type: 'extension:loading'; isLoading: boolean }
  | { type: 'extension:error'; message: string };
