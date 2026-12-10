import React, { useEffect, useState } from 'react';
import { Check, ExternalLink, Eye, EyeOff, KeyRound, Sparkles } from 'lucide-react';
import { AI_MODEL_CATALOG, type AIModelOption, type AIProviderId } from '@dev2linkedin/shared-types';

interface AIModelSelectorProps {
  aiProvider: AIProviderId;
  aiModel: string;
  dynamicModels?: Partial<Record<AIProviderId, AIModelOption[]>>;
  aiKeyConfigured: boolean;
  aiApiKey?: string;
  cloudAiConsent: boolean;
  onChangeAiConfig: (provider: AIProviderId, model: string) => void;
  onSaveAiKey: (provider: AIProviderId, apiKey: string) => void;
  onOpenKeyPortal: (provider: AIProviderId) => void;
  onToggleCloudConsent: (granted: boolean) => void;
}

export function AIModelSelector({
  aiProvider,
  aiModel,
  dynamicModels,
  aiKeyConfigured,
  aiApiKey = '',
  cloudAiConsent,
  onChangeAiConfig,
  onSaveAiKey,
  onOpenKeyPortal,
  onToggleCloudConsent,
}: AIModelSelectorProps): React.ReactElement {
  const [apiKeyInput, setApiKeyInput] = useState(aiApiKey);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    setApiKeyInput(aiApiKey);
  }, [aiProvider, aiApiKey]);

  const activeProvider =
    AI_MODEL_CATALOG.find((p) => p.id === aiProvider) ?? AI_MODEL_CATALOG[0];
  const liveList = dynamicModels?.[activeProvider.id];
  const models = liveList && liveList.length > 0 ? liveList : activeProvider.models;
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
          {activeProvider.id === 'ollama'
            ? aiKeyConfigured
              ? 'Ollama Cloud Key Saved'
              : 'Cloud Key Optional · Local Free'
            : aiKeyConfigured
              ? 'API Key Saved'
              : 'API Key Not Set'}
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
              const liveNext = dynamicModels?.[nextProvider];
              const entry = AI_MODEL_CATALOG.find((p) => p.id === nextProvider);
              const nextModel = (liveNext && liveNext.length > 0 ? liveNext[0]?.id : entry?.models[0]?.id) ?? '';
              onChangeAiConfig(nextProvider, nextModel);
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

      {(activeProvider.requiresApiKey || activeProvider.supportsApiKey) && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-muted flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5" />
              {activeProvider.id === 'ollama' ? 'Ollama Cloud API Key' : `${activeProvider.name} API Key`}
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
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-purple hover:bg-purple/90 disabled:opacity-40 px-3 py-1.5 text-xs font-medium text-white"
            >
              <Check className="h-3.5 w-3.5" />
              Save Key
            </button>
            {activeProvider.id === 'ollama' && aiKeyConfigured && (
              <button
                type="button"
                onClick={() => {
                  setApiKeyInput('');
                  onSaveAiKey('ollama', '');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface hover:bg-white/5 px-2.5 py-1.5 text-xs font-medium text-muted hover:text-fg"
              >
                Clear
              </button>
            )}
          </div>

          {activeProvider.id === 'ollama' && (
            <p className="text-[11px] text-muted">
              Save an Ollama Cloud API key from ollama.com, or leave blank to use a local Ollama server at http://localhost:11434.
            </p>
          )}

          <label className="inline-flex items-center gap-2 text-[11px] text-muted cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={cloudAiConsent}
              onChange={(e) => onToggleCloudConsent(e.target.checked)}
            />
            <span>
              {activeProvider.id === 'ollama'
                ? 'Allow sanitized cloud AI analysis with Ollama Cloud (when an API key is saved)'
                : `Allow sanitized cloud AI analysis with ${activeProvider.name}`}
            </span>
          </label>
        </div>
      )}
    </section>
  );
}
