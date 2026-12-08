import React, { useEffect, useState } from 'react';
import {
  NAV_SECTIONS,
  type DashboardState,
  type ExtensionToWebviewMessage,
  type NavSectionId,
  type PostStyle,
} from '@dev2linkedin/shared-types';
import { getVsCodeApi } from './vscode';

const vscode = getVsCodeApi();

export function App(): React.ReactElement {
  const [state, setState] = useState<DashboardState | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [postStyle, setPostStyle] = useState<PostStyle>('professional-announcement');
  const [draftText, setDraftText] = useState<string>('');

  useEffect(() => {
    const handleMessage = (event: MessageEvent<ExtensionToWebviewMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') {
        return;
      }

      if (msg.type === 'extension:state') {
        setState(msg.payload);
        if (msg.payload.postDrafts.length > 0 && !draftText) {
          setDraftText(msg.payload.postDrafts[0].fullText);
        }
        setIsLoading(false);
        setError(null);
      } else if (msg.type === 'extension:loading') {
        setIsLoading(msg.isLoading);
      } else if (msg.type === 'extension:error') {
        setError(msg.message);
        setIsLoading(false);
      }
    };

    window.addEventListener('message', handleMessage);
    vscode.postMessage({ type: 'webview:ready' });

    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, []);

  const navigate = (section: NavSectionId) => {
    vscode.postMessage({ type: 'webview:navigate', section });
  };

  if (isLoading && !state) {
    return (
      <main className="min-h-screen bg-surface text-fg flex items-center justify-center p-6">
        <div className="text-center space-y-2" role="status" aria-live="polite">
          <div className="h-6 w-6 mx-auto rounded-full border-2 border-accent border-t-transparent animate-spin" />
          <p className="text-sm text-muted">Loading Dev2LinkedIn Dashboard...</p>
        </div>
      </main>
    );
  }

  if (error && !state) {
    return (
      <main className="min-h-screen bg-surface text-fg flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-lg border border-red-500/40 bg-panel p-5 space-y-3" role="alert">
          <h1 className="text-base font-semibold text-red-400">Unable to load dashboard</h1>
          <p className="text-sm text-muted">{error}</p>
          <button
            type="button"
            onClick={() => vscode.postMessage({ type: 'webview:refresh' })}
            className="px-3 py-1.5 rounded bg-accent hover:bg-accentHover text-white text-xs font-medium"
          >
            Retry
          </button>
        </div>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="min-h-screen bg-surface text-fg flex items-center justify-center p-6">
        <p className="text-sm text-muted">No dashboard state available.</p>
      </main>
    );
  }

  const activeNav = NAV_SECTIONS.find((s) => s.id === state.activeSection) ?? NAV_SECTIONS[0];
  const selectedProject =
    state.detectedProjects.find((p) => p.projectId === state.selectedProjectId) ??
    state.detectedProjects[0] ??
    null;

  return (
    <div className="min-h-screen bg-surface text-fg flex flex-col md:flex-row">
      <aside className="w-full md:w-60 border-b md:border-b-0 md:border-r border-border bg-panel p-4 flex-shrink-0">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="text-sm font-semibold tracking-tight">{state.productName}</h1>
            <p className="text-xs text-muted">v{state.extensionVersion}</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            {state.extensionStatus === 'active' ? 'Active' : state.extensionStatus}
          </span>
        </div>

        <nav aria-label="Dev2LinkedIn sections" className="space-y-1">
          {NAV_SECTIONS.map((section) => {
            const isActive = section.id === state.activeSection;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => navigate(section.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors ${
                  isActive
                    ? 'bg-accent/20 text-fg font-medium border border-accent/40'
                    : 'text-muted hover:text-fg hover:bg-white/5'
                }`}
              >
                {section.label}
              </button>
            );
          })}
        </nav>
      </aside>

      <main className="flex-1 p-6 space-y-6 overflow-y-auto">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <h2 className="text-lg font-semibold">{activeNav.label}</h2>
            <p className="text-xs text-muted">{activeNav.description}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => vscode.postMessage({ type: 'webview:runSecurityScan' })}
              className="px-3 py-1.5 rounded bg-panel border border-border hover:bg-white/5 text-xs font-medium"
            >
              Security Scan
            </button>
            <button
              type="button"
              onClick={() => vscode.postMessage({ type: 'webview:runCommand', command: 'analyseProject' })}
              className="px-3 py-1.5 rounded bg-panel border border-border hover:bg-white/5 text-xs font-medium"
            >
              Analyse Project
            </button>
            <button
              type="button"
              onClick={() => vscode.postMessage({ type: 'webview:refresh' })}
              className="px-3 py-1.5 rounded bg-accent hover:bg-accentHover text-white text-xs font-medium"
            >
              Refresh
            </button>
          </div>
        </header>

        {error && (
          <div className="rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300" role="alert">
            {error}
          </div>
        )}

        <section aria-label="Project and publishing statistics" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Analysed Projects" value={state.stats.analysedProjects} />
          <StatCard label="Draft Posts" value={state.stats.draftPosts} />
          <StatCard label="Pending Approvals" value={state.stats.pendingApprovals} />
          <StatCard label="Published Posts" value={state.stats.publishedPosts} />
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-lg border border-border bg-panel p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Detected Project</h3>
              {state.detectedProjects.length > 1 && (
                <select
                  aria-label="Select detected project"
                  value={selectedProject?.projectId ?? ''}
                  onChange={(e) =>
                    vscode.postMessage({ type: 'webview:selectProject', projectId: e.target.value })
                  }
                  className="rounded border border-border bg-surface px-2 py-1 text-xs text-fg"
                >
                  {state.detectedProjects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.projectName} ({p.projectType})
                    </option>
                  ))}
                </select>
              )}
            </div>
            {selectedProject ? (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-sm">{selectedProject.projectName}</span>
                  <span className="rounded-full bg-accent/20 px-2 py-0.5 text-[11px] font-medium text-fg">
                    {selectedProject.confidence}% confidence
                  </span>
                </div>
                <p className="text-muted">
                  Type: <span className="text-fg">{selectedProject.projectType}</span> • Languages:{' '}
                  <span className="text-fg">{selectedProject.languages.join(', ') || 'None'}</span>
                </p>
                {selectedProject.frameworks.length > 0 && (
                  <p className="text-muted">
                    Frameworks: <span className="text-fg">{selectedProject.frameworks.join(', ')}</span>
                  </p>
                )}
                {selectedProject.gitBranch && (
                  <p className="text-muted">
                    Git: <span className="font-mono text-[11px] text-fg">{selectedProject.gitBranch}</span>
                  </p>
                )}
                {selectedProject.readmeSummary && (
                  <p className="text-[11px] text-muted line-clamp-2">{selectedProject.readmeSummary}</p>
                )}
                {selectedProject.warnings.length > 0 && (
                  <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-300">
                    {selectedProject.warnings.join(' ')}
                  </div>
                )}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      vscode.postMessage({
                        type: 'webview:markComplete',
                        projectId: selectedProject.projectId,
                      })
                    }
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium"
                  >
                    Mark Project Complete
                  </button>
                </div>
              </div>
            ) : state.workspace.available ? (
              <p className="text-xs text-muted">
                Workspace &quot;{state.workspace.name}&quot; open. Click &quot;Analyse Project&quot; to scan.
              </p>
            ) : (
              <p className="text-xs text-muted">
                No workspace folder is currently open. Open a project folder to begin.
              </p>
            )}
          </section>

          <section className="rounded-lg border border-border bg-panel p-4 space-y-3">
            <h3 className="text-sm font-semibold">Integrations</h3>
            <ul className="space-y-2">
              {state.integrations.map((integration) => (
                <li
                  key={integration.id}
                  className="flex items-start justify-between gap-3 rounded border border-border/60 bg-surface/50 p-2.5"
                >
                  <div>
                    <p className="text-xs font-medium">{integration.name}</p>
                    <p className="text-[11px] text-muted">{integration.detail}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-zinc-500/20 px-2 py-0.5 text-[10px] font-medium text-zinc-300 uppercase">
                    {integration.status === 'disconnected' ? 'Disconnected' : integration.status}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-lg border border-border bg-panel p-4 space-y-3">
            <h3 className="text-sm font-semibold">Recent Activity</h3>
            {state.recentActivity.length === 0 ? (
              <p className="text-xs text-muted">No recent activity recorded yet.</p>
            ) : (
              <ul className="space-y-2">
                {state.recentActivity.map((item) => (
                  <li key={item.id} className="flex items-center justify-between text-xs border-b border-border/40 pb-2 last:border-0 last:pb-0">
                    <span>{item.title}</span>
                    <span className="text-[11px] text-muted">
                      {new Date(item.timestamp).toLocaleTimeString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-lg border border-border bg-panel p-4 space-y-3">
            <h3 className="text-sm font-semibold">Approval Center</h3>
            {state.approvalRecords.length === 0 ? (
              <p className="text-xs text-muted">
                No actions awaiting approval. External GitHub and LinkedIn actions require explicit review here.
              </p>
            ) : (
              <ul className="space-y-2">
                {state.approvalRecords.map((rec) => (
                  <li
                    key={rec.approvalId}
                    className="rounded border border-border/60 bg-surface/60 p-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-medium">
                        {rec.actionType} → {rec.destination}
                      </p>
                      <p className="text-[11px] text-muted">
                        Status: {rec.status} • Hash: {rec.payloadHash.slice(0, 10)}…
                      </p>
                    </div>
                    {rec.status === 'pending' && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            vscode.postMessage({
                              type: 'webview:decideApproval',
                              approvalId: rec.approvalId,
                              decision: 'approved',
                            })
                          }
                          className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px]"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            vscode.postMessage({
                              type: 'webview:decideApproval',
                              approvalId: rec.approvalId,
                              decision: 'rejected',
                            })
                          }
                          className="px-2 py-1 rounded bg-red-600/80 hover:bg-red-500 text-white text-[11px]"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="rounded-lg border border-border bg-panel p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Security &amp; Privacy Guard</h3>
              <p className="text-[11px] text-muted">
                Local-only secret scan, redacted AI manifest, and GitHub upload verification.
              </p>
            </div>
            {state.securityReport ? (
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  state.securityReport.blocked
                    ? 'bg-red-500/20 text-red-300'
                    : 'bg-emerald-500/20 text-emerald-300'
                }`}
              >
                {state.securityReport.blocked ? 'Uploads Blocked' : 'Scan Passed'}
              </span>
            ) : (
              <span className="rounded-full bg-zinc-500/20 px-2.5 py-0.5 text-[11px] text-zinc-300">
                Not Scanned
              </span>
            )}
          </div>

          {state.securityReport && (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap gap-3 text-[11px] text-muted">
                <span>Scanned: {state.securityReport.audit.filesScanned} files</span>
                <span>Excluded: {state.securityReport.audit.filesExcluded} items</span>
                <span>Critical: {state.securityReport.audit.findingCounts.Critical}</span>
                <span>High: {state.securityReport.audit.findingCounts.High}</span>
                <span>Medium: {state.securityReport.audit.findingCounts.Medium}</span>
              </div>
              {state.securityReport.findings.length === 0 ? (
                <p className="text-xs text-emerald-400">No secret or sensitive file findings detected.</p>
              ) : (
                <ul className="space-y-2 max-h-48 overflow-y-auto">
                  {state.securityReport.findings.map((f) => (
                    <li
                      key={f.id}
                      className="rounded border border-border/60 bg-surface/60 p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">
                          [{f.severity}] {f.title}
                        </span>
                        <span className="font-mono text-[10px] text-muted">
                          {f.filePath}
                          {f.line ? `:${f.line}` : ''}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-amber-300">{f.maskedSnippet}</p>
                      <p className="text-[11px] text-muted">{f.remediation}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-border/60">
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold">AI Privacy Consent</h4>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={state.cloudAiConsent}
                    onChange={(e) =>
                      vscode.postMessage({
                        type: 'webview:setCloudConsent',
                        granted: e.target.checked,
                      })
                    }
                  />
                  <span>Allow sanitized cloud AI</span>
                </label>
              </div>
              {state.sanitizedManifest ? (
                <p className="text-[11px] text-muted">
                  Fields shared if consented: {state.sanitizedManifest.fieldsIncluded.join(', ')}.
                </p>
              ) : (
                <p className="text-[11px] text-muted">Select a project to preview sanitized AI metadata.</p>
              )}
            </div>

            <div className="space-y-1 text-xs">
              <h4 className="font-semibold">GitHub Upload Manifest</h4>
              {state.githubUploadManifest ? (
                <p className="text-[11px] text-muted">
                  Included: {state.githubUploadManifest.includedFiles.length} • Excluded:{' '}
                  {state.githubUploadManifest.excludedFiles.length} • Staged Verified:{' '}
                  {state.githubUploadManifest.stagedFilesVerified ? 'Yes' : 'Blocked'}
                </p>
              ) : (
                <p className="text-[11px] text-muted">Run Security Scan to generate upload manifest.</p>
              )}
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-border bg-panel p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Post Studio (Draft Only)</h3>
              <p className="text-[11px] text-muted">
                Generate, edit, and preview LinkedIn drafts. No external publishing in this stage.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                aria-label="Select post style"
                value={postStyle}
                onChange={(e) => setPostStyle(e.target.value as PostStyle)}
                className="rounded border border-border bg-surface px-2 py-1 text-xs text-fg"
              >
                <option value="professional-announcement">Professional Announcement</option>
                <option value="technical-showcase">Technical Showcase</option>
                <option value="development-journey">Development Journey</option>
                <option value="new-project-launch">New Project Launch</option>
                <option value="portfolio-showcase">Portfolio Showcase</option>
                <option value="learning-achievement">Learning &amp; Achievement</option>
              </select>
              <button
                type="button"
                disabled={!selectedProject}
                onClick={() =>
                  vscode.postMessage({
                    type: 'webview:generatePost',
                    style: postStyle,
                    tone: 'professional',
                  })
                }
                className="px-3 py-1.5 rounded bg-accent hover:bg-accentHover disabled:opacity-50 text-white text-xs font-medium"
              >
                Generate Draft
              </button>
            </div>
          </div>

          {state.postDrafts.length > 0 ? (
            <div className="space-y-3 text-xs">
              <textarea
                aria-label="Post draft editor"
                rows={6}
                value={draftText || state.postDrafts[0].fullText}
                onChange={(e) => setDraftText(e.target.value)}
                className="w-full rounded border border-border bg-surface p-3 font-sans text-xs text-fg"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-muted">
                  {(draftText || state.postDrafts[0].fullText).length} / 3000 characters • Status:{' '}
                  <strong className="text-fg">{state.postDrafts[0].status}</strong>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      vscode.postMessage({
                        type: 'webview:saveDraft',
                        draftId: state.postDrafts[0].draftId,
                        fullText: draftText || state.postDrafts[0].fullText,
                        hashtags: state.postDrafts[0].hashtags,
                      })
                    }
                    className="px-2.5 py-1 rounded border border-border bg-surface hover:bg-white/5 text-xs"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      vscode.postMessage({
                        type: 'webview:requestPostApproval',
                        draftId: state.postDrafts[0].draftId,
                      })
                    }
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                  >
                    Request Approval
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted">
              Select a detected project and click &quot;Generate Draft&quot; to create an editable LinkedIn post.
            </p>
          )}
        </section>
      </main>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: number }): React.ReactElement {
  return (
    <div className="rounded-lg border border-border bg-panel p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="text-2xl font-semibold mt-1">{value}</p>
    </div>
  );
}
