import { NAV_SECTIONS, type NavSectionId, type WebviewToExtensionMessage } from '@dev2linkedin/shared-types';

const VALID_NAV_SECTIONS = new Set<string>(NAV_SECTIONS.map((s) => s.id));
const VALID_COMMANDS = new Set<string>(['analyseProject', 'generatePost', 'openSettings']);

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
