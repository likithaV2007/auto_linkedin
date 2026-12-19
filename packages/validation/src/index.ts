import {
  AI_MODEL_CATALOG,
  NAV_SECTIONS,
  type AIProviderId,
  type NavSectionId,
  type PostRefinementMode,
  type PostStyle,
  type WebviewToExtensionMessage,
} from '@dev2linkedin/shared-types';

const VALID_NAV_SECTIONS = new Set<string>(NAV_SECTIONS.map((s) => s.id));
const VALID_AI_PROVIDERS = new Set<string>(AI_MODEL_CATALOG.map((p) => p.id));
const VALID_COMMANDS = new Set<string>(['analyseProject', 'generatePost', 'openSettings']);
const VALID_POST_LENGTHS = new Set<string>(['short', 'medium', 'long']);
const VALID_REFINEMENT_MODES = new Set<string>([
  'generate',
  'regenerate-hook',
  'regenerate-content',
  'improve-tone',
  'simplify-tech',
]);

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export function isNavSectionId(value: unknown): value is NavSectionId {
  return typeof value === 'string' && VALID_NAV_SECTIONS.has(value);
}

/**
 * Validates incoming messages from the Webview before the extension host acts on them.
 */
export function validateWebviewMessage(raw: unknown): ValidationResult<WebviewToExtensionMessage> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'Message must be a non-null object.' };
  }

  const record = raw as Record<string, unknown>;
  const type = record.type;

  if (typeof type !== 'string') {
    return { ok: false, error: 'Message must include a string "type" field.' };
  }

  switch (type) {
    case 'webview:ready':
      return { ok: true, value: { type: 'webview:ready' } };

    case 'webview:refresh':
      return { ok: true, value: { type: 'webview:refresh' } };

    case 'webview:navigate': {
      if (!isNavSectionId(record.section)) {
        return { ok: false, error: `Invalid navigation section: ${String(record.section)}` };
      }
      return { ok: true, value: { type: 'webview:navigate', section: record.section } };
    }

    case 'webview:selectProject': {
      if (typeof record.projectId !== 'string' || record.projectId.trim().length === 0) {
        return { ok: false, error: 'Invalid projectId for webview:selectProject.' };
      }
      return { ok: true, value: { type: 'webview:selectProject', projectId: record.projectId } };
    }

    case 'webview:markComplete': {
      if (record.projectId !== undefined && typeof record.projectId !== 'string') {
        return { ok: false, error: 'Invalid projectId for webview:markComplete.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:markComplete',
          projectId: record.projectId as string | undefined,
        },
      };
    }

    case 'webview:runSecurityScan':
      return { ok: true, value: { type: 'webview:runSecurityScan' } };

    case 'webview:setCloudConsent': {
      if (typeof record.granted !== 'boolean') {
        return { ok: false, error: 'Invalid granted boolean for webview:setCloudConsent.' };
      }
      return { ok: true, value: { type: 'webview:setCloudConsent', granted: record.granted } };
    }

    case 'webview:setAiProvider': {
      if (typeof record.provider !== 'string' || !VALID_AI_PROVIDERS.has(record.provider)) {
        return { ok: false, error: 'Invalid AI provider.' };
      }
      return {
        ok: true,
        value: { type: 'webview:setAiProvider', provider: record.provider as AIProviderId },
      };
    }

    case 'webview:setAiConfig': {
      if (
        typeof record.provider !== 'string' ||
        !VALID_AI_PROVIDERS.has(record.provider) ||
        typeof record.model !== 'string' ||
        record.model.trim().length === 0
      ) {
        return { ok: false, error: 'Invalid AI provider or model.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:setAiConfig',
          provider: record.provider as AIProviderId,
          model: record.model.trim(),
        },
      };
    }

    case 'webview:saveAiKey': {
      if (
        typeof record.provider !== 'string' ||
        !VALID_AI_PROVIDERS.has(record.provider) ||
        typeof record.apiKey !== 'string'
      ) {
        return { ok: false, error: 'Invalid AI key payload.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:saveAiKey',
          provider: record.provider as AIProviderId,
          apiKey: record.apiKey.trim(),
        },
      };
    }

    case 'webview:openAiKeyPortal': {
      if (typeof record.provider !== 'string' || !VALID_AI_PROVIDERS.has(record.provider)) {
        return { ok: false, error: 'Invalid AI provider for key portal.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:openAiKeyPortal',
          provider: record.provider as AIProviderId,
        },
      };
    }

    case 'webview:generatePost': {
      if (typeof record.style !== 'string' || typeof record.tone !== 'string') {
        return { ok: false, error: 'Invalid style or tone for webview:generatePost.' };
      }
      if (record.length !== undefined && (typeof record.length !== 'string' || !VALID_POST_LENGTHS.has(record.length))) {
        return { ok: false, error: 'Invalid length for webview:generatePost.' };
      }
      if (record.mode !== undefined && (typeof record.mode !== 'string' || !VALID_REFINEMENT_MODES.has(record.mode))) {
        return { ok: false, error: 'Invalid mode for webview:generatePost.' };
      }
      if (record.targetAudience !== undefined && typeof record.targetAudience !== 'string') {
        return { ok: false, error: 'Invalid targetAudience for webview:generatePost.' };
      }
      if (record.currentDraftText !== undefined && typeof record.currentDraftText !== 'string') {
        return { ok: false, error: 'Invalid currentDraftText for webview:generatePost.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:generatePost',
          style: record.style as PostStyle,
          tone: record.tone as 'professional' | 'storytelling' | 'technical',
          targetAudience: typeof record.targetAudience === 'string' ? record.targetAudience.trim() : undefined,
          length: record.length as 'short' | 'medium' | 'long' | undefined,
          mode: record.mode as PostRefinementMode | undefined,
          currentDraftText: typeof record.currentDraftText === 'string' ? record.currentDraftText : undefined,
        },
      };
    }

    case 'webview:saveDraft': {
      if (
        typeof record.draftId !== 'string' ||
        typeof record.fullText !== 'string' ||
        !Array.isArray(record.hashtags)
      ) {
        return { ok: false, error: 'Invalid payload for webview:saveDraft.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:saveDraft',
          draftId: record.draftId,
          fullText: record.fullText,
          hashtags: record.hashtags.filter((h): h is string => typeof h === 'string'),
        },
      };
    }

    case 'webview:requestPostApproval': {
      if (typeof record.draftId !== 'string') {
        return { ok: false, error: 'Invalid draftId for webview:requestPostApproval.' };
      }
      return { ok: true, value: { type: 'webview:requestPostApproval', draftId: record.draftId } };
    }

    case 'webview:updateProjectDetails': {
      if (
        typeof record.projectId !== 'string' ||
        typeof record.developedBy !== 'string' ||
        typeof record.brainstorm !== 'string'
      ) {
        return { ok: false, error: 'Invalid payload for webview:updateProjectDetails.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:updateProjectDetails',
          projectId: record.projectId,
          projectName: typeof record.projectName === 'string' ? record.projectName : undefined,
          developedBy: record.developedBy,
          teamCrew: typeof record.teamCrew === 'string' ? record.teamCrew : undefined,
          appLink: typeof record.appLink === 'string' ? record.appLink : undefined,
          brainstorm: record.brainstorm,
        },
      };
    }

    case 'webview:pickMedia': {
      if (record.kind !== 'image' && record.kind !== 'video') {
        return { ok: false, error: 'Invalid kind for webview:pickMedia.' };
      }
      return { ok: true, value: { type: 'webview:pickMedia', kind: record.kind } };
    }

    case 'webview:toggleMedia': {
      if (typeof record.mediaId !== 'string' || record.mediaId.trim().length === 0) {
        return { ok: false, error: 'Invalid mediaId for webview:toggleMedia.' };
      }
      return { ok: true, value: { type: 'webview:toggleMedia', mediaId: record.mediaId } };
    }

    case 'webview:removeMedia': {
      if (typeof record.mediaId !== 'string' || record.mediaId.trim().length === 0) {
        return { ok: false, error: 'Invalid mediaId for webview:removeMedia.' };
      }
      return { ok: true, value: { type: 'webview:removeMedia', mediaId: record.mediaId } };
    }

    case 'webview:reorderMedia': {
      if (
        typeof record.mediaId !== 'string' ||
        record.mediaId.trim().length === 0 ||
        (record.direction !== 'up' && record.direction !== 'down')
      ) {
        return { ok: false, error: 'Invalid payload for webview:reorderMedia.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:reorderMedia',
          mediaId: record.mediaId,
          direction: record.direction,
        },
      };
    }

    case 'webview:approveAndPublish': {
      if (typeof record.draftId !== 'string' || record.draftId.trim().length === 0) {
        return { ok: false, error: 'Invalid draftId for webview:approveAndPublish.' };
      }
      return { ok: true, value: { type: 'webview:approveAndPublish', draftId: record.draftId } };
    }

    case 'webview:revokePost': {
      if (typeof record.historyId !== 'string' || record.historyId.trim().length === 0) {
        return { ok: false, error: 'Invalid historyId for webview:revokePost.' };
      }
      return { ok: true, value: { type: 'webview:revokePost', historyId: record.historyId } };
    }

    case 'webview:retakePost': {
      if (typeof record.historyId !== 'string' || record.historyId.trim().length === 0) {
        return { ok: false, error: 'Invalid historyId for webview:retakePost.' };
      }
      return { ok: true, value: { type: 'webview:retakePost', historyId: record.historyId } };
    }

    case 'webview:deleteHistoryItem': {
      if (typeof record.historyId !== 'string' || record.historyId.trim().length === 0) {
        return { ok: false, error: 'Invalid historyId for webview:deleteHistoryItem.' };
      }
      return { ok: true, value: { type: 'webview:deleteHistoryItem', historyId: record.historyId } };
    }

    case 'webview:clearHistory':
      return { ok: true, value: { type: 'webview:clearHistory' } };

    case 'webview:signInWithLinkedIn':
      return { ok: true, value: { type: 'webview:signInWithLinkedIn' } };

    case 'webview:disconnectLinkedIn':
      return { ok: true, value: { type: 'webview:disconnectLinkedIn' } };

    case 'webview:decideApproval': {
      if (
        typeof record.approvalId !== 'string' ||
        (record.decision !== 'approved' && record.decision !== 'rejected')
      ) {
        return { ok: false, error: 'Invalid payload for webview:decideApproval.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:decideApproval',
          approvalId: record.approvalId,
          decision: record.decision,
        },
      };
    }

    case 'webview:submitSupportComplaint': {
      if (
        typeof record.category !== 'string' ||
        record.category.trim().length === 0 ||
        typeof record.subject !== 'string' ||
        record.subject.trim().length === 0 ||
        typeof record.message !== 'string' ||
        record.message.trim().length === 0
      ) {
        return { ok: false, error: 'Category, subject, and message are required for support complaints.' };
      }
      return {
        ok: true,
        value: {
          type: 'webview:submitSupportComplaint',
          category: record.category.trim().slice(0, 80),
          subject: record.subject.trim().slice(0, 200),
          message: record.message.trim().slice(0, 4000),
          userEmail:
            typeof record.userEmail === 'string' && record.userEmail.trim().length > 0
              ? record.userEmail.trim().slice(0, 160)
              : undefined,
          includeDiagnostics: Boolean(record.includeDiagnostics),
        },
      };
    }

    case 'webview:runCommand': {
      if (typeof record.command !== 'string' || !VALID_COMMANDS.has(record.command)) {
        return { ok: false, error: `Invalid command: ${String(record.command)}` };
      }
      return {
        ok: true,
        value: {
          type: 'webview:runCommand',
          command: record.command as 'analyseProject' | 'generatePost' | 'openSettings',
        },
      };
    }

    default:
      return { ok: false, error: `Unsupported message type: ${type}` };
  }
}
