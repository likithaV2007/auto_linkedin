import React, { useState } from 'react';
import { Check, ExternalLink, Eye, EyeOff, KeyRound, Sparkles } from 'lucide-react';
import { AI_MODEL_CATALOG, type AIProviderId } from '@dev2linkedin/shared-types';

interface AIModelSelectorProps {
  aiProvider: AIProviderId;
  aiModel: string;
  aiKeyConfigured: boolean;
  cloudAiConsent: boolean;
  onChangeAiConfig: (provider: AIProviderId, model: string) => void;
  onSaveAiKey: (provider: AIProviderId, apiKey: string) => void;
  onOpenKeyPortal: (provider: AIProviderId) => void;
  onToggleCloudConsent: (granted: boolean) => void;
}

export function AIModelSelector({
  aiProvider,
  aiModel,
  aiKeyConfigured,
  cloudAiConsent,
  onChangeAiConfig,
  onSaveAiKey,
  onOpenKeyPortal,
  onToggleCloudConsent,
}: AIModelSelectorProps): React.ReactElement {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const activeProvider =
    AI_MODEL_CATALOG.find((p) => p.id === aiProvider) ?? AI_MODEL_CATALOG[0];
  const models = activeProvider.models;
  const activeModelId = models.some((m) => m.id === aiModel) ? aiModel : models[0].id;

  return (
    <section className="rounded-xl border border-border bg-panel p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-purpleSoft" />
          <h3 className="text-sm font-semibold text-fg">AI Model &amp; Free Providers</h3>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${
            aiKeyConfigured
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-white/5 border-border text-muted'
          }`}
        >
          {activeProvider.requiresApiKey
            ? aiKeyConfigured
              ? 'API Key Saved'
              : 'Local Fallback (No Key)'
            : 'Local Ollama (No Key)'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-[11px] text-muted">Provider</span>
          <select
            aria-label="Select AI Provider"
            value={activeProvider.id}
            onChange={(e) => {
              const nextProvider = e.target.value as AIProviderId;
              const entry = AI_MODEL_CATALOG.find((p) => p.id === nextProvider);
              onChangeAiConfig(nextProvider, entry?.models[0]?.id ?? '');
            }}
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs text-fg"
          >
            {AI_MODEL_CATALOG.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.badge})
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-[11px] text-muted">Model</span>
          <select
            aria-label="Select AI Model"
            value={activeModelId}
            onChange={(e) => onChangeAiConfig(activeProvider.id, e.target.value)}
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs text-fg"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {activeProvider.requiresApiKey && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-muted flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5" />
              {activeProvider.name} API Key
            </span>
            <button
              type="button"
              onClick={() => onOpenKeyPortal(activeProvider.id)}
              className="inline-flex items-center gap-1 rounded-md border border-purple/40 bg-purple/10 hover:bg-purple/20 px-2 py-0.5 text-[11px] font-medium text-purpleSoft"
            >
              Get Key
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  aiKeyConfigured ? '•••••••• (saved in SecretStorage)' : activeProvider.keyPlaceholder
                }
                aria-label="API Key"
                className="w-full rounded-lg border border-border bg-surface pl-3 pr-9 py-1.5 text-xs text-fg"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                aria-label="Toggle API Key visibility"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-fg"
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <button
              type="button"
              disabled={!apiKeyInput.trim()}
              onClick={() => {
                onSaveAiKey(activeProvider.id, apiKeyInput.trim());
                setApiKeyInput('');
                setJustSaved(true);
                setTimeout(() => setJustSaved(false), 2500);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-purple hover:bg-purple/90 disabled:opacity-40 px-3 py-1.5 text-xs font-medium text-white"
            >
              <Check className="h-3.5 w-3.5" />
              {justSaved ? 'Saved!' : 'Save Key'}
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-[11px] text-muted cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={cloudAiConsent}
              onChange={(e) => onToggleCloudConsent(e.target.checked)}
            />
            <span>Allow sanitized cloud AI analysis with {activeProvider.name}</span>
          </label>
        </div>
      )}
    </section>
  );
}
