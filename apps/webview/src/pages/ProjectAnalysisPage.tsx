import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Code2,
  Edit3,
  Folder,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Sparkles,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  ProjectAnalysisResult,
  ProjectManifest,
  ProjectMediaItem,
  WorkspaceInfo,
} from '@dev2linkedin/shared-types';

interface ProjectAnalysisPageProps {
  workspace: WorkspaceInfo;
  projects: ProjectManifest[];
  selectedProject: ProjectManifest | null;
  aiAnalysis?: ProjectAnalysisResult | null;
  aiAnalysisError?: string | null;
  inaccessibleRoutes?: Array<{ route: string; reason: string }>;
  media: ProjectMediaItem[];
  projectName: string;
  developedBy: string;
  teamCrew: string;
  appLink: string;
  brainstorm: string;
  isGeneratingPost?: boolean;
  onChangeProjectName: (value: string) => void;
  onChangeDevelopedBy: (value: string) => void;
  onChangeTeamCrew: (value: string) => void;
  onChangeAppLink: (value: string) => void;
  onChangeBrainstorm: (value: string) => void;
  onSelectProject: (projectId: string) => void;
  onSaveDetails: () => void;
  onGeneratePost: () => void;
  onPickMedia: (kind: 'image' | 'video') => void;
  onToggleMedia: (mediaId: string) => void;
  onReorderMedia: (mediaId: string, direction: 'up' | 'down') => void;
  onRemoveMedia: (mediaId: string) => void;
  onAnalyseProject: () => void;
}

export function ProjectAnalysisPage({
  workspace,
  projects,
  selectedProject,
  aiAnalysis,
  aiAnalysisError,
  inaccessibleRoutes = [],
  media,
  projectName,
  developedBy,
  teamCrew,
  appLink,
  brainstorm,
  isGeneratingPost = false,
  onChangeProjectName,
  onChangeDevelopedBy,
  onChangeTeamCrew,
  onChangeAppLink,
  onChangeBrainstorm,
  onSelectProject,
  onSaveDetails,
  onGeneratePost,
  onPickMedia,
  onToggleMedia,
  onReorderMedia,
  onRemoveMedia,
  onAnalyseProject,
}: ProjectAnalysisPageProps): React.ReactElement {
  const [isEditingOverview, setIsEditingOverview] = useState(false);
  const [fullscreenMedia, setFullscreenMedia] = useState<ProjectMediaItem | null>(null);

  useEffect(() => {
    if (!fullscreenMedia) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreenMedia(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenMedia]);

  const detectedLogo = media.find((m) => m.kind === 'logo');
  const techStack = selectedProject
    ? Array.from(new Set([...selectedProject.frameworks, ...selectedProject.languages]))
    : [];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Project Overview + Tech Stack */}
        <section className="lg:col-span-5 rounded-xl border border-border bg-panel p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Folder className="h-4 w-4 text-purpleSoft" />
              <h3 className="text-sm font-semibold text-fg">Project Overview</h3>
            </div>
            <div className="flex items-center gap-2">
              {selectedProject && (
                <button
                  type="button"
                  onClick={() => setIsEditingOverview((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-elevated hover:bg-white/5 px-2.5 py-1 text-[11px] text-fg transition-colors"
                >
                  <Edit3 className="h-3 w-3" />
                  {isEditingOverview ? 'Done' : 'Edit'}
                </button>
              )}
              {projects.length > 1 && (
                <select
                  aria-label="Select detected project"
                  value={selectedProject?.projectId ?? ''}
                  onChange={(e) => onSelectProject(e.target.value)}
                  className="rounded-lg border border-border bg-surface px-2 py-1 text-[11px] text-fg"
                >
                  {projects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.projectName}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {selectedProject ? (
            <div className="space-y-4 text-xs">
              <div className="flex items-center gap-3 rounded-xl border border-border bg-elevated/70 p-3.5">
                <div className="h-11 w-11 rounded-xl bg-linkedin/20 border border-linkedin/40 flex items-center justify-center overflow-hidden shrink-0">
                  {detectedLogo?.previewUri ? (
                    <img
                      src={detectedLogo.previewUri}
                      alt={detectedLogo.name}
                      className="h-full w-full object-contain p-1"
                    />
                  ) : (
                    <Folder className="h-5 w-5 text-linkedin" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  {isEditingOverview ? (
                    <input
                      type="text"
                      aria-label="Project Name"
                      value={projectName}
                      onChange={(e) => onChangeProjectName(e.target.value)}
                      onBlur={onSaveDetails}
                      placeholder="Project name"
                      className="w-full rounded-lg border border-purple/50 bg-surface px-2.5 py-1 text-sm font-semibold text-fg focus:outline-none"
                    />
                  ) : (
                    <p className="text-sm font-semibold text-fg truncate">
                      {projectName || selectedProject.projectName}
                    </p>
                  )}
                  <p className="text-[11px] text-muted truncate mt-0.5">
                    {workspace.path ?? selectedProject.projectRootReference}
                  </p>
                </div>
                <span className="rounded-full bg-success/15 border border-success/30 px-2 py-0.5 text-[10px] font-medium text-success shrink-0">
                  Analyzed
                </span>
              </div>

              <div className="space-y-2.5">
                <MetadataRow label="Project Type" value={selectedProject.projectType} />
                <MetadataRow
                  label="Main Framework"
                  value={selectedProject.frameworks.join(', ') || 'None detected'}
                />
                <MetadataRow
                  label="Languages"
                  value={selectedProject.languages.join(', ') || 'None detected'}
                />
                <div className="flex items-center justify-between gap-3 py-1 border-b border-border/50">
                  <span className="text-[11px] text-muted">Developed By</span>
                  {isEditingOverview ? (
                    <input
                      type="text"
                      value={developedBy}
                      onChange={(e) => onChangeDevelopedBy(e.target.value)}
                      onBlur={onSaveDetails}
                      placeholder="Your name or team"
                      className="w-44 rounded-lg border border-purple/50 bg-surface px-2.5 py-1 text-xs text-fg text-right focus:outline-none"
                    />
                  ) : (
                    <span className="text-xs font-medium text-fg text-right">
                      {developedBy || 'Suggested author not set'}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-3 py-1 border-b border-border/50">
                  <span className="text-[11px] text-muted">Team / Crew</span>
                  {isEditingOverview ? (
                    <input
                      type="text"
                      value={teamCrew}
                      onChange={(e) => onChangeTeamCrew(e.target.value)}
                      onBlur={onSaveDetails}
                      placeholder="e.g. Alice, Bob, Charlie"
                      className="w-44 rounded-lg border border-purple/50 bg-surface px-2.5 py-1 text-xs text-fg text-right focus:outline-none"
                    />
                  ) : (
                    <span className="text-xs font-medium text-fg text-right">
                      {teamCrew || 'Optional — click Edit to add'}
                    </span>
                  )}
                </div>
                {['flutter', 'dart', 'mobile-app', 'react-native', 'android', 'ios'].includes(
                  selectedProject.projectType.toLowerCase(),
                ) && (
                  <div className="py-1.5 border-b border-border/50 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted">App Store / Play Store Link</span>
                      <button
                        type="button"
                        onClick={onSaveDetails}
                        className="text-[10px] font-medium text-purpleSoft hover:underline"
                      >
                        Save Link
                      </button>
                    </div>
                    <input
                      type="url"
                      value={appLink}
                      onChange={(e) => onChangeAppLink(e.target.value)}
                      onBlur={onSaveDetails}
                      placeholder="https://play.google.com/store/apps/details?id=... or App Store URL"
                      className="w-full rounded-lg border border-border focus:border-purple/60 bg-surface px-2.5 py-1.5 text-xs text-fg placeholder:text-muted/70 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-1">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                  <Code2 className="h-3.5 w-3.5 text-purpleSoft" />
                  <span>Technology Stack</span>
                </div>
                {techStack.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {techStack.map((tech) => (
                      <span
                        key={tech}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-2.5 py-1 text-[11px] font-medium text-fg"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-purpleSoft" />
                        {tech}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted">No frameworks or languages detected.</p>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border bg-surface/50 p-6 text-center space-y-3">
              <p className="text-xs text-muted">
                {workspace.available
                  ? `Workspace "${workspace.name}" is open. Run analysis to inspect its stack and media.`
                  : 'Open a project folder in Antigravity IDE to begin.'}
              </p>
              <button
                type="button"
                onClick={onAnalyseProject}
                className="px-3.5 py-1.5 rounded-xl bg-purple hover:bg-accentHover text-white text-xs font-medium"
              >
                Analyse Project
              </button>
            </div>
          )}
        </section>

        {/* Right Column: Project Highlights & Brainstorm */}
        <section className="lg:col-span-7 rounded-xl border border-border bg-panel p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-purpleSoft" />
                <h3 className="text-sm font-semibold text-fg">Project Highlights &amp; Brainstorm</h3>
              </div>
              {selectedProject && (
                <button
                  type="button"
                  onClick={onSaveDetails}
                  className="rounded-lg border border-border bg-elevated hover:bg-white/5 px-2.5 py-1 text-[11px] text-fg transition-colors"
                >
                  Save Highlights
                </button>
              )}
            </div>

            {aiAnalysisError && (
              <div
                role="alert"
                className="rounded-xl border border-danger/40 bg-danger/10 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-red-200"
              >
                <div>
                  <p className="font-semibold text-red-300">AI Project Analysis Failed</p>
                  <p className="text-[11px] text-red-200/90 mt-0.5">{aiAnalysisError}</p>
                </div>
                <button
                  type="button"
                  onClick={onAnalyseProject}
                  className="rounded-lg border border-red-400/40 bg-red-500/20 hover:bg-red-500/30 px-3 py-1.5 text-[11px] font-medium text-white"
                >
                  Retry Analysis
                </button>
              </div>
            )}

            {selectedProject ? (
              <div className="space-y-4">
                {aiAnalysis && (aiAnalysis.executiveSummary || aiAnalysis.problemSolved) ? (
                  <div className="rounded-xl border border-purple/30 bg-purple/5 p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold text-purpleSoft">
                        Plain-Language AI Explanation ({aiAnalysis.provider})
                      </p>
                      <span className="rounded-full bg-elevated px-2 py-0.5 text-[10px] text-muted">
                        Readiness: {aiAnalysis.showcaseReadiness}
                      </span>
                    </div>
                    <p className="text-fg leading-relaxed">
                      {aiAnalysis.executiveSummary || aiAnalysis.description}
                    </p>
                    {aiAnalysis.problemSolved && (
                      <p className="text-[11px] text-muted">
                        <strong className="text-fg">Problem it solves:</strong> {aiAnalysis.problemSolved}
                      </p>
                    )}
                    {aiAnalysis.userWorkflow && aiAnalysis.userWorkflow.length > 0 && (
                      <div className="text-[11px] text-muted space-y-0.5">
                        <p className="font-medium text-fg">How it works:</p>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {aiAnalysis.userWorkflow.slice(0, 4).map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  selectedProject.readmeSummary && (
                    <div className="rounded-xl border border-border/70 bg-elevated/50 p-3.5 space-y-1">
                      <p className="text-[11px] font-medium text-purpleSoft">Detected Project Summary</p>
                      <p className="text-xs text-muted leading-relaxed">{selectedProject.readmeSummary}</p>
                    </div>
                  )
                )}

                <div className="space-y-1.5">
                  <label htmlFor="brainstorm-editor" className="block text-[11px] font-medium text-muted">
                    Brainstorm &amp; Technical Highlights (editable)
                  </label>
                  <textarea
                    id="brainstorm-editor"
                    rows={6}
                    value={brainstorm}
                    onChange={(e) => onChangeBrainstorm(e.target.value)}
                    placeholder="Describe what your project solves, architecture highlights, and key achievements..."
                    className="w-full rounded-xl border border-border bg-surface p-3.5 text-xs text-fg leading-relaxed focus:border-purple focus:outline-none"
                  />
                </div>

                {selectedProject.dependencies.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-muted">
                      <Layers className="h-3.5 w-3.5 text-purpleSoft" />
                      <span>Key Packages ({selectedProject.dependencies.length})</span>
                    </div>
                    <p className="text-[11px] text-muted line-clamp-2">
                      {selectedProject.dependencies.slice(0, 14).join(' • ')}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted">
                Analyze a project first to review detected highlights and brainstorm your LinkedIn showcase.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-border/60">
            <button
              type="button"
              disabled={!selectedProject || isGeneratingPost}
              onClick={() => {
                onSaveDetails();
                onGeneratePost();
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-purple to-indigo-600 hover:from-accentHover hover:to-indigo-500 disabled:opacity-50 text-white text-xs font-semibold shadow-md shadow-purple/25 transition-all"
            >
              {isGeneratingPost ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Preparing LinkedIn Post...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Generate LinkedIn Post
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* Media Gallery */}
      <section className="rounded-xl border border-border bg-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-fg">Media Gallery</h3>
            <p className="text-[11px] text-muted">
              Detected project logos, screenshots, images, and videos. Select and reorder assets to include in your post.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onPickMedia('image')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-elevated hover:bg-white/5 text-xs font-medium text-fg transition-colors"
            >
              <Upload className="h-3.5 w-3.5 text-purpleSoft" />+ Upload Image
            </button>
            <button
              type="button"
              onClick={() => onPickMedia('video')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-elevated hover:bg-white/5 text-xs font-medium text-fg transition-colors"
            >
              <Video className="h-3.5 w-3.5 text-purpleSoft" />+ Upload Video
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-border/70 bg-surface/60 px-3 py-2 text-[11px] text-muted">
          <span className="font-medium text-fg">Screenshot Tip:</span> On{' '}
          <span className="text-fg">macOS</span>, allow your IDE under{' '}
          <span className="text-fg">System Settings → Privacy &amp; Security → Screen &amp; System Audio Recording</span>{' '}
          (the top list, not Audio Only) to capture real IDE screenshots. On{' '}
          <span className="text-fg">Windows / Linux / Android</span>, browser and IDE captures work directly (enable USB debugging if capturing from an Android device).
        </div>

        {media.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-surface/40 p-8 text-center space-y-2">
            <ImageIcon className="h-6 w-6 text-muted mx-auto" />
            <p className="text-xs text-muted">
              No project logo, images, or videos detected. Upload an image or video above to attach to your post.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {media.map((item, idx) => (
              <div
                key={item.id}
                className={`rounded-xl border p-2.5 space-y-2.5 transition-all ${
                  item.selected
                    ? 'border-purple bg-purple/10 shadow-sm shadow-purple/15'
                    : 'border-border bg-elevated/60 hover:border-border/90'
                }`}
              >
                <div className="relative h-28 w-full rounded-lg bg-surface overflow-hidden flex items-center justify-center group">
                  <button
                    type="button"
                    onClick={() => setFullscreenMedia(item)}
                    className="h-full w-full flex items-center justify-center cursor-zoom-in"
                    aria-label={`View ${item.name} fullscreen`}
                  >
                    {item.kind === 'video' ? (
                      <video src={item.previewUri} className="h-full w-full object-contain" />
                    ) : (
                      <img src={item.previewUri} alt={item.name} className="h-full w-full object-contain" />
                    )}
                    <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <Maximize2 className="h-5 w-5 text-white" />
                    </span>
                  </button>
                  <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium uppercase text-fg">
                    {item.kind}
                  </span>
                </div>

                <div className="space-y-0.5 text-[11px]">
                  <span className="block truncate font-medium text-fg">
                    {item.pageTitle || item.name}
                  </span>
                  {item.pageUrl && (
                    <span className="block truncate text-[10px] text-muted font-mono">
                      {item.pageUrl}
                    </span>
                  )}
                  {item.captureStatus && (
                    <span className="inline-block rounded bg-elevated px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-purpleSoft">
                      {item.captureStatus}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50 text-[10px]">
                  <button
                    type="button"
                    onClick={() => onToggleMedia(item.id)}
                    className={`inline-flex items-center gap-1 font-medium ${
                      item.selected ? 'text-purpleSoft' : 'text-muted hover:text-fg'
                    }`}
                  >
                    <span
                      className={`h-3.5 w-3.5 rounded flex items-center justify-center border ${
                        item.selected ? 'bg-purple border-purple text-white' : 'border-border bg-surface'
                      }`}
                    >
                      {item.selected && <Check className="h-2.5 w-2.5" />}
                    </span>
                    {item.selected ? 'Selected' : 'Select'}
                  </button>

                  <div className="flex items-center gap-1.5">
                    {idx > 0 && (
                      <button
                        type="button"
                        aria-label={`Move ${item.name} up`}
                        onClick={() => onReorderMedia(item.id, 'up')}
                        className="p-0.5 text-muted hover:text-fg"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                    )}
                    {idx < media.length - 1 && (
                      <button
                        type="button"
                        aria-label={`Move ${item.name} down`}
                        onClick={() => onReorderMedia(item.id, 'down')}
                        className="p-0.5 text-muted hover:text-fg"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    )}
                    {item.source === 'uploaded' && (
                      <button
                        type="button"
                        aria-label={`Remove ${item.name}`}
                        onClick={() => onRemoveMedia(item.id)}
                        className="p-0.5 text-danger hover:text-red-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {inaccessibleRoutes.length > 0 && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 space-y-1">
            <p className="font-semibold">Skipped or Inaccessible Routes ({inaccessibleRoutes.length})</p>
            <ul className="list-disc pl-4 space-y-0.5">
              {inaccessibleRoutes.slice(0, 6).map((r, i) => (
                <li key={i}>
                  <span className="font-mono">{r.route}</span> — {r.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {fullscreenMedia && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Fullscreen preview: ${fullscreenMedia.name}`}
          onClick={() => setFullscreenMedia(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center p-4 md:p-8"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-5xl w-full max-h-[90vh] flex flex-col rounded-2xl border border-border bg-panel overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border">
              <div className="flex items-center gap-2 min-w-0">
                <span className="rounded-md bg-elevated px-2 py-0.5 text-[10px] font-semibold uppercase text-purpleSoft">
                  {fullscreenMedia.kind}
                </span>
                <span className="text-xs font-medium text-fg truncate">{fullscreenMedia.name}</span>
              </div>
              <button
                type="button"
                aria-label="Close fullscreen preview"
                onClick={() => setFullscreenMedia(null)}
                className="p-1.5 rounded-lg text-muted hover:text-fg hover:bg-white/5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 bg-black flex items-center justify-center p-3 overflow-hidden">
              {fullscreenMedia.kind === 'video' ? (
                <video
                  src={fullscreenMedia.previewUri}
                  controls
                  autoPlay
                  className="max-h-[78vh] max-w-full object-contain"
                />
              ) : (
                <img
                  src={fullscreenMedia.previewUri}
                  alt={fullscreenMedia.name}
                  className="max-h-[78vh] max-w-full object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MetadataRow({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <div className="flex items-center justify-between gap-3 py-1 border-b border-border/50">
      <span className="text-[11px] text-muted">{label}</span>
      <span className="text-xs font-medium text-fg text-right">{value}</span>
    </div>
  );
}
