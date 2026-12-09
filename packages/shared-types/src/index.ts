export type NavSectionId =
  | 'project-analysis'
  | 'post-studio'
  | 'linkedin-settings';

export interface NavSection {
  id: NavSectionId;
  label: string;
  description: string;
}

export const NAV_SECTIONS: NavSection[] = [
  { id: 'project-analysis', label: 'Project Analysis', description: 'Analyse project details, brainstorm, and media' },
  { id: 'post-studio', label: 'Preview & Publish', description: 'Edit preview, attach media, and publish to LinkedIn' },
  { id: 'linkedin-settings', label: 'LinkedIn Account', description: 'Connect LinkedIn and view publishing history' },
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

export interface ProjectMediaItem {
  id: string;
  name: string;
  kind: 'logo' | 'image' | 'video';
  source: 'detected' | 'uploaded';
  filePath: string;
  previewUri: string;
  selected: boolean;
  pageUrl?: string;
  pageTitle?: string;
  captureStatus?: 'captured' | 'inaccessible' | 'code-visual' | 'app-logo';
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
  developedBy?: string;
  teamCrew?: string;
  brainstorm?: string;
  media?: ProjectMediaItem[];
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

export type AIProviderId =
  | 'gemini'
  | 'groq'
  | 'openrouter'
  | 'huggingface'
  | 'ollama'
  | 'openai';

export interface AIModelOption {
  id: string;
  label: string;
  isFree: boolean;
}

export interface AIProviderCatalogEntry {
  id: AIProviderId;
  name: string;
  badge: string;
  requiresApiKey: boolean;
  keyPortalUrl: string;
  keyPlaceholder: string;
  models: AIModelOption[];
}

export const AI_MODEL_CATALOG: AIProviderCatalogEntry[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    badge: 'Free Tier',
    requiresApiKey: true,
    keyPortalUrl: 'https://aistudio.google.com/app/apikey',
    keyPlaceholder: 'AIza...',
    models: [
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Free, Recommended)', isFree: true },
      { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (Free, Fast)', isFree: true },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Free Tier)', isFree: true },
    ],
  },
  {
    id: 'groq',
    name: 'Groq',
    badge: 'Free Tier · Ultra-Fast',
    requiresApiKey: true,
    keyPortalUrl: 'https://console.groq.com/keys',
    keyPlaceholder: 'gsk_...',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile (Free)', isFree: true },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant (Free, Fast)', isFree: true },
      { id: 'mixtral-8x7b-32768', label: 'Mixtral 8x7B (Free)', isFree: true },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    badge: 'Free Models',
    requiresApiKey: true,
    keyPortalUrl: 'https://openrouter.ai/keys',
    keyPlaceholder: 'sk-or-...',
    models: [
      { id: 'meta-llama/llama-3.3-70b-instruct:free', label: 'Llama 3.3 70B Instruct (:free)', isFree: true },
      { id: 'qwen/qwen-2.5-coder-32b-instruct:free', label: 'Qwen 2.5 Coder 32B (:free)', isFree: true },
      { id: 'google/gemma-3-27b-it:free', label: 'Gemma 3 27B (:free)', isFree: true },
    ],
  },
  {
    id: 'huggingface',
    name: 'Hugging Face',
    badge: 'Free Tier',
    requiresApiKey: true,
    keyPortalUrl: 'https://huggingface.co/settings/tokens',
    keyPlaceholder: 'hf_...',
    models: [
      { id: 'Qwen/Qwen2.5-Coder-32B-Instruct', label: 'Qwen 2.5 Coder 32B (Free)', isFree: true },
      { id: 'meta-llama/Llama-3.3-70B-Instruct', label: 'Llama 3.3 70B (Free)', isFree: true },
    ],
  },
  {
    id: 'ollama',
    name: 'Ollama (Local / Private)',
    badge: '100% Free · No Key',
    requiresApiKey: false,
    keyPortalUrl: 'https://ollama.com/download',
    keyPlaceholder: 'No API key required',
    models: [
      { id: 'llama3.2', label: 'Llama 3.2 (Local Free)', isFree: true },
      { id: 'qwen2.5-coder', label: 'Qwen 2.5 Coder (Local Free)', isFree: true },
      { id: 'mistral', label: 'Mistral (Local Free)', isFree: true },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    badge: 'Paid / Credits',
    requiresApiKey: true,
    keyPortalUrl: 'https://platform.openai.com/api-keys',
    keyPlaceholder: 'sk-...',
    models: [
      { id: 'gpt-4o-mini', label: 'GPT-4o Mini', isFree: false },
      { id: 'gpt-4o', label: 'GPT-4o', isFree: false },
    ],
  },
];

export interface EvidenceClaim {
  claim: string;
  evidenceSource: string;
}

export interface AnalysisEvidenceClaim {
  claim: string;
  evidenceSource: string;
  confidence?: 'Confirmed' | 'Inferred' | 'Unknown';
}

export interface ProjectAnalysisResult {
  analysisId: string;
  projectId: string;
  provider: AIProviderId;
  projectIdentity?: {
    name: string;
    type: string;
    purpose: string;
    platform: string[];
  };
  projectName: string;
  projectCategory: string;
  description: string;
  executiveSummary?: string;
  problemSolved?: string;
  targetUsers?: string[];
  userWorkflow?: string[];
  mainTechnologies: string[];
  frameworks: string[];
  technologyStack?: string[];
  architecture: string;
  modules?: string[];
  features: AnalysisEvidenceClaim[];
  backendComponents: string[];
  frontendComponents: string[];
  integrations: string[];
  implementationHighlights?: string[];
  completedCapabilities?: string[];
  limitations?: string[];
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
  problemStatement?: string;
  developedBy?: string;
  teamCrew?: string;
  attachedMediaSummary?: string;
  targetAudience?: string;
}

export interface PostVersion {
  versionId: string;
  content: string;
  hashtags: string[];
  createdAt: string;
  note: string;
}

export interface StructuredLinkedInPost {
  hook: string;
  problem: string;
  projectIntroduction: string;
  keyFeatures: string[];
  technologyStack: string[];
  developmentJourney: string;
  projectStatus: string;
  callToAction: string;
  hashtags: string[];
  fullPost: string;
  wordCount: number;
  qualityChecks: {
    projectAccuracy: boolean;
    evidenceBased: boolean;
    readability: boolean;
    professionalTone: boolean;
    noFabricatedClaims: boolean;
  };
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
  structuredPost?: StructuredLinkedInPost;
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

export type PublishingStatus =
  | 'Draft'
  | 'Review Pending'
  | 'Approved'
  | 'Uploading Media'
  | 'Processing Media'
  | 'Publishing'
  | 'Published'
  | 'Revoked'
  | 'Failed'
  | 'Cancelled';

export interface PublishingHistoryRecord {
  id: string;
  projectId: string;
  projectName?: string;
  accountIdentity?: string;
  caption?: string;
  selectedMedia?: string[];
  destination: 'github' | 'linkedin';
  status: 'success' | 'failed';
  lifecycleStatus?: PublishingStatus;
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
  extensionLogoUri?: string;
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
  aiModel: string;
  aiKeyConfigured: boolean;
  aiApiKey?: string;
  aiAnalysis: ProjectAnalysisResult | null;
  aiAnalysisError?: string | null;
  inaccessibleRoutes?: Array<{ route: string; reason: string }>;
  postDrafts: LinkedInPostDraft[];
  githubHistory: GitHubRepositoryRecord[];
  approvalRecords: ApprovalRecord[];
  publishingHistory: PublishingHistoryRecord[];
  linkedinConnected: boolean;
  linkedinMemberName: string | null;
  linkedinMemberUrn: string | null;
  linkedinAvatarUrl?: string | null;
  projectMedia: ProjectMediaItem[];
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
  | { type: 'webview:updateProjectDetails'; projectId: string; projectName?: string; developedBy: string; teamCrew?: string; brainstorm: string }
  | { type: 'webview:pickMedia'; kind: 'image' | 'video' }
  | { type: 'webview:toggleMedia'; mediaId: string }
  | { type: 'webview:reorderMedia'; mediaId: string; direction: 'up' | 'down' }
  | { type: 'webview:removeMedia'; mediaId: string }
  | { type: 'webview:markComplete'; projectId?: string }
  | { type: 'webview:runSecurityScan' }
  | { type: 'webview:setCloudConsent'; granted: boolean }
  | { type: 'webview:setAiProvider'; provider: AIProviderId }
  | { type: 'webview:setAiConfig'; provider: AIProviderId; model: string }
  | { type: 'webview:saveAiKey'; provider: AIProviderId; apiKey: string }
  | { type: 'webview:openAiKeyPortal'; provider: AIProviderId }
  | { type: 'webview:generatePost'; style: PostStyle; tone: 'professional' | 'storytelling' | 'technical' }
  | { type: 'webview:saveDraft'; draftId: string; fullText: string; hashtags: string[] }
  | { type: 'webview:requestPostApproval'; draftId: string }
  | { type: 'webview:approveAndPublish'; draftId: string }
  | { type: 'webview:revokePost'; historyId: string }
  | { type: 'webview:retakePost'; historyId: string }
  | { type: 'webview:signInWithLinkedIn' }
  | { type: 'webview:disconnectLinkedIn' }
  | { type: 'webview:decideApproval'; approvalId: string; decision: 'approved' | 'rejected' }
  | { type: 'webview:runCommand'; command: 'analyseProject' | 'generatePost' | 'openSettings' };

export type ExtensionToWebviewMessage =
  | { type: 'extension:state'; payload: DashboardState }
  | { type: 'extension:loading'; isLoading: boolean; statusText?: string; progress?: number }
  | { type: 'extension:success'; title: string; message: string }
  | { type: 'extension:error'; message: string };
