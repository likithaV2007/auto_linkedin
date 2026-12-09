import React from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { LinkedInIcon } from '../icons/LinkedInIcon';
import type { NavSection } from '@dev2linkedin/shared-types';

interface TopHeaderProps {
  activeNav: NavSection;
  hasProject: boolean;
  linkedinConnected: boolean;
  linkedinMemberName: string | null;
  linkedinAvatarUrl?: string | null;
  onAnalyseProject: () => void;
  onOpenAccount: () => void;
}

export function TopHeader({
  activeNav,
  hasProject,
  linkedinConnected,
  linkedinMemberName,
  linkedinAvatarUrl,
  onAnalyseProject,
  onOpenAccount,
}: TopHeaderProps): React.ReactElement {
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
      <div className="space-y-0.5">
        <h2 className="text-xl font-bold tracking-tight text-fg">{activeNav.label}</h2>
        <p className="text-xs text-muted">{activeNav.description}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium border ${
            hasProject
              ? 'bg-success/10 border-success/30 text-success'
              : 'bg-elevated border-border text-muted'
          }`}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          {hasProject ? 'Project Analyzed' : 'Not Analyzed'}
        </span>

        <button
          type="button"
          onClick={onOpenAccount}
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-panel hover:bg-elevated px-3 py-1.5 text-xs transition-colors"
        >
          {linkedinConnected && linkedinAvatarUrl ? (
            <img
              src={linkedinAvatarUrl}
              alt={linkedinMemberName ?? 'LinkedIn profile'}
              className="h-6 w-6 rounded-full object-cover border border-linkedin/40 shrink-0"
            />
          ) : (
            <span className="h-5 w-5 rounded-md bg-linkedin flex items-center justify-center shrink-0">
              <LinkedInIcon className="h-3.5 w-3.5 text-white" />
            </span>
          )}
          <span className="text-left">
            <span className="block text-[11px] font-medium text-fg leading-tight">
              {linkedinConnected ? (linkedinMemberName ?? 'LinkedIn Member') : 'LinkedIn'}
            </span>
            <span className="flex items-center gap-1 text-[10px] text-muted leading-tight">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  linkedinConnected ? 'bg-success' : 'bg-muted'
                }`}
              />
              {linkedinConnected ? 'Connected' : 'Disconnected'}
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={onAnalyseProject}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple hover:bg-accentHover text-white text-xs font-medium shadow-sm shadow-purple/25 transition-colors"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Analyse Project
        </button>
      </div>
    </header>
  );
}
