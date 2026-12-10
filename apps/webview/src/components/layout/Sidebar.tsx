import React from 'react';
import { FolderSearch, LifeBuoy, Rocket, Send, Zap } from 'lucide-react';
import { LinkedInIcon } from '../icons/LinkedInIcon';
import { NAV_SECTIONS, type NavSectionId } from '@dev2linkedin/shared-types';

interface SidebarProps {
  productName: string;
  version: string;
  logoUri?: string;
  activeSection: NavSectionId;
  linkedinConnected: boolean;
  linkedinMemberName: string | null;
  onNavigate: (section: NavSectionId) => void;
}

const SECTION_ICONS: Record<NavSectionId, React.ComponentType<{ className?: string }>> = {
  'project-analysis': FolderSearch,
  'post-studio': Send,
  'linkedin-settings': LinkedInIcon,
  'help-support': LifeBuoy,
};

export function Sidebar({
  productName,
  version,
  logoUri,
  activeSection,
  linkedinConnected,
  linkedinMemberName,
  onNavigate,
}: SidebarProps): React.ReactElement {
  return (
    <aside className="relative hidden xl:flex w-64 border-r border-border bg-sidebar p-4 flex-shrink-0 flex-col justify-between overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none hidden md:block absolute -bottom-16 -left-16 h-56 w-56 rounded-full bg-purple/20 blur-3xl"
      />

      <div className="relative z-10 space-y-5">
        <div className="flex items-center gap-3">
          <div
            className={`h-14 w-14 rounded-xl flex items-center justify-center shrink-0 overflow-hidden ${
              logoUri ? 'bg-transparent' : 'bg-gradient-to-br from-purple to-indigo-600 shadow-lg shadow-purple/30'
            }`}
          >
            {logoUri ? (
              <img src={logoUri} alt="Dev2Share logo" className="h-full w-full object-contain" />
            ) : (
              <Zap className="h-5 w-5 text-white fill-white/20" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-fg truncate">{productName}</h1>
              <span className="rounded-full bg-success/15 border border-success/30 px-1.5 py-0.5 text-[10px] font-medium text-success">
                v{version}
              </span>
            </div>
            <p className="text-[11px] text-muted truncate">Developer Publishing Studio</p>
          </div>
        </div>

        <nav aria-label="Dev2Share navigation" className="space-y-1.5">
          {NAV_SECTIONS.map((section) => {
            const isActive = section.id === activeSection;
            const Icon = SECTION_ICONS[section.id];
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => onNavigate(section.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-purple/25 via-purple/15 to-transparent text-fg border border-purple/40 shadow-sm shadow-purple/10'
                    : 'text-muted hover:text-fg hover:bg-elevated/60 border border-transparent'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-purple"
                  />
                )}
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-purpleSoft' : 'text-muted'}`} />
                <span className="truncate">{section.label}</span>
                {section.id === 'linkedin-settings' && linkedinConnected && (
                  <span className="ml-auto h-2 w-2 rounded-full bg-success shrink-0" />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="relative z-10 hidden md:block pt-4">
        <div className="rounded-xl border border-border bg-panel/80 p-3 space-y-2">
          <div className="flex items-center gap-2 text-[11px]">
            <Rocket className="h-3.5 w-3.5 text-purpleSoft shrink-0" />
            <span className="font-medium text-fg">Developed by Likitha</span>
          </div>
          <p className="text-[11px] text-muted truncate">
            {linkedinConnected
              ? `Signed in as ${linkedinMemberName ?? 'LinkedIn Member'}`
              : 'Share your projects on LinkedIn directly from your IDE.'}
          </p>
        </div>
      </div>
    </aside>
  );
}
