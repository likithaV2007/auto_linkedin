import { describe, expect, it } from 'vitest';
import { validateWebviewMessage } from '@dev2linkedin/validation';

describe('Webview message validation', () => {
  it('accepts valid webview:ready and webview:refresh messages', () => {
    expect(validateWebviewMessage({ type: 'webview:ready' })).toEqual({
      ok: true,
      value: { type: 'webview:ready' },
    });
    expect(validateWebviewMessage({ type: 'webview:refresh' })).toEqual({
      ok: true,
      value: { type: 'webview:refresh' },
    });
  });

  it('accepts valid navigation sections and rejects invalid ones', () => {
    expect(validateWebviewMessage({ type: 'webview:navigate', section: 'post-studio' })).toEqual({
      ok: true,
      value: { type: 'webview:navigate', section: 'post-studio' },
    });
    const invalid = validateWebviewMessage({ type: 'webview:navigate', section: 'unknown-tab' });
    expect(invalid.ok).toBe(false);
  });

  it('rejects non-object payloads and unsupported message types', () => {
    expect(validateWebviewMessage(null).ok).toBe(false);
    expect(validateWebviewMessage('hello').ok).toBe(false);
    expect(validateWebviewMessage({ type: 'evil:exec' }).ok).toBe(false);
  });

  it('validates AI config, key saving, and key portal messages', () => {
    expect(
      validateWebviewMessage({
        type: 'webview:setAiConfig',
        provider: 'groq',
        model: 'llama-3.3-70b-versatile',
      }).ok,
    ).toBe(true);
    expect(
      validateWebviewMessage({
        type: 'webview:saveAiKey',
        provider: 'gemini',
        apiKey: 'AIzaTest123',
      }).ok,
    ).toBe(true);
    expect(validateWebviewMessage({ type: 'webview:openAiKeyPortal', provider: 'openrouter' }).ok).toBe(
      true,
    );
    expect(validateWebviewMessage({ type: 'webview:openAiKeyPortal', provider: 'unknown' }).ok).toBe(
      false,
    );
  });

  it('validates extended webview:generatePost audience, length, and refinement mode fields', () => {
    const valid = validateWebviewMessage({
      type: 'webview:generatePost',
      style: 'technical-showcase',
      tone: 'technical',
      targetAudience: 'Recruiters',
      length: 'long',
      mode: 'improve-tone',
      currentDraftText: 'Draft body',
    });
    expect(valid.ok).toBe(true);

    expect(
      validateWebviewMessage({
        type: 'webview:generatePost',
        style: 'technical-showcase',
        tone: 'technical',
        length: 'mega',
      }).ok,
    ).toBe(false);

    expect(
      validateWebviewMessage({
        type: 'webview:generatePost',
        style: 'technical-showcase',
        tone: 'technical',
        mode: 'invalid-mode',
      }).ok,
    ).toBe(false);
  });
});
