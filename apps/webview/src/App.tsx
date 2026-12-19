import React, { useEffect, useRef, useState } from 'react';
import {
  AI_MODEL_CATALOG,
  NAV_SECTIONS,
  type AIProviderId,
  type DashboardState,
  type ExtensionToWebviewMessage,
  type NavSectionId,
  type PostRefinementMode,
  type PostStyle,
  type TargetAudienceOption,
} from '@dev2linkedin/shared-types';
import { getVsCodeApi } from './vscode';
import { Sidebar } from './components/layout/Sidebar';
import { TopHeader } from './components/layout/TopHeader';
import { ProjectAnalysisPage } from './pages/ProjectAnalysisPage';
import { PostPublishPage } from './pages/PostPublishPage';
import { LinkedInAccountPage } from './pages/LinkedInAccountPage';
import { HelpSupportPage } from './pages/HelpSupportPage';
import { AIModelSelector } from './components/AIModelSelector';

const vscode = getVsCodeApi();

export function App(): React.ReactElement {
  const [state, setState] = useState<DashboardState | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadingTitle, setLoadingTitle] = useState<string>('Analysing Project');
  const [loadingText, setLoadingText] = useState<string>('Loading Dev2Share...');
  const [loadingProgress, setLoadingProgress] = useState<number>(0);
  const [loadingElapsedSec, setLoadingElapsedSec] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [postStyle, setPostStyle] = useState<PostStyle>('professional-announcement');
  const [targetAudience, setTargetAudience] = useState<TargetAudienceOption>('Developers');
  const [postLength, setPostLength] = useState<'short' | 'medium' | 'long'>('medium');
  const [draftText, setDraftText] = useState<string>('');
  const [projectName, setProjectName] = useState<string>('');
  const [developedBy, setDevelopedBy] = useState<string>('');
  const [teamCrew, setTeamCrew] = useState<string>('');
  const [appLink, setAppLink] = useState<string>('');
  const [brainstorm, setBrainstorm] = useState<string>('');
  const [isGeneratingPost, setIsGeneratingPost] = useState<boolean>(false);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const isPublishingRef = useRef<boolean>(false);
  const [isConnectingLinkedIn, setIsConnectingLinkedIn] = useState<boolean>(false);
  const [connectSeconds, setConnectSeconds] = useState<number>(0);
  const [successPopup, setSuccessPopup] = useState<{ title: string; message: string } | null>(null);
  const [errorPopup, setErrorPopup] = useState<string | null>(null);
  const [apiKeyPopup, setApiKeyPopup] = useState<{ provider: AIProviderId; message: string } | null>(null);
  const [popupKeyInput, setPopupKeyInput] = useState<string>('');

  useEffect(() => {
    const handleMessage = (event: MessageEvent<ExtensionToWebviewMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'extension:state') {
        setState(msg.payload);
        const proj =
          msg.payload.detectedProjects.find((p) => p.projectId === msg.payload.selectedProjectId) ??
          msg.payload.detectedProjects[0];
        if (proj) {
          setProjectName(proj.projectName ?? '');
          setDevelopedBy(proj.developedBy ?? '');
          setTeamCrew(proj.teamCrew ?? '');
          setAppLink(proj.appLink ?? '');
          setBrainstorm(proj.brainstorm ?? proj.readmeSummary ?? proj.description ?? '');
        } else {
          setProjectName('');
          setDevelopedBy('');
          setTeamCrew('');
          setAppLink('');
          setBrainstorm('');
        }
        if (msg.payload.postDrafts.length > 0) {
          setDraftText(msg.payload.postDrafts[0].fullText);
        }
        if (!isPublishingRef.current) {
          setIsLoading(false);
        }
        setIsGeneratingPost(false);
        if (msg.payload.linkedinConnected) {
          setIsConnectingLinkedIn(false);
        }
        setError(msg.payload.aiAnalysisError ?? null);
      } else if (msg.type === 'extension:loading') {
        setIsLoading(msg.isLoading);
        if (msg.title) {
          setLoadingTitle(msg.title);
        }
        if (msg.statusText) {
          setLoadingText(msg.statusText);
        }
        if (typeof msg.progress === 'number') {
          setLoadingProgress(msg.progress);
        }
        if (!msg.isLoading) {
          setIsGeneratingPost(false);
          isPublishingRef.current = false;
          setIsPublishing(false);
        }
      } else if (msg.type === 'extension:success') {
        setIsLoading(false);
        setIsGeneratingPost(false);
        isPublishingRef.current = false;
        setIsPublishing(false);
        setIsConnectingLinkedIn(false);
        setSuccessPopup({ title: msg.title, message: msg.message });
      } else if (msg.type === 'extension:apiKeyRequired') {
        setIsLoading(false);
        setIsGeneratingPost(false);
        isPublishingRef.current = false;
        setIsPublishing(false);
        setApiKeyPopup({ provider: msg.provider, message: msg.message });
      } else if (msg.type === 'extension:error') {
        setError(msg.message);
        setErrorPopup(msg.message);
        setIsLoading(false);
        setIsGeneratingPost(false);
        isPublishingRef.current = false;
        setIsPublishing(false);
        setIsConnectingLinkedIn(false);
      }
    };

    window.addEventListener('message', handleMessage);
    vscode.postMessage({ type: 'webview:ready' });

    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, []);

  useEffect(() => {
    if (!isLoading) {
      setLoadingElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setLoadingElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLoading]);

  useEffect(() => {
    if (!isConnectingLinkedIn) {
      setConnectSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setConnectSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isConnectingLinkedIn]);

  const navigate = (section: NavSectionId) => {
    vscode.postMessage({ type: 'webview:navigate', section });
  };

  if (isLoading && !state) {
    return (
      <main className="min-h-screen bg-surface text-fg flex items-center justify-center p-6">
        <div className="text-center space-y-2" role="status" aria-live="polite">
          <div className="h-6 w-6 mx-auto rounded-full border-2 border-purple border-t-transparent animate-spin" />
          <p className="text-sm text-muted">Loading Dev2Share...</p>
        </div>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="min-h-screen bg-surface text-fg flex items-center justify-center p-6">
        <p className="text-sm text-muted">No workspace state available.</p>
      </main>
    );
  }

  const activeNav = NAV_SECTIONS.find((s) => s.id === state.activeSection) ?? NAV_SECTIONS[0];
  const selectedProject =
    state.detectedProjects.find((p) => p.projectId === state.selectedProjectId) ??
    state.detectedProjects[0] ??
    null;
  const activeDraft = state.postDrafts[0] ?? null;

  const saveProjectDetails = () => {
    if (!selectedProject) return;
    vscode.postMessage({
      type: 'webview:updateProjectDetails',
      projectId: selectedProject.projectId,
      projectName,
      developedBy,
      teamCrew,
      appLink,
      brainstorm,
    });
  };

  const generatePost = (mode: PostRefinementMode = 'generate') => {
    if (isGeneratingPost || isLoading) return;
    saveProjectDetails();
    setError(null);
    setIsGeneratingPost(true);
    setLoadingTitle('Preparing LinkedIn Post');
    const modeLabel =
      mode === 'regenerate-hook'
        ? 'Generating fresh opening hooks...'
        : mode === 'improve-tone'
          ? 'Polishing professional tone and transitions...'
          : mode === 'simplify-tech'
            ? 'Simplifying technical details into plain English...'
            : 'Preparing your LinkedIn post from project highlights...';
    setLoadingText(modeLabel);
    setLoadingProgress(12);
    setIsLoading(true);
    vscode.postMessage({
      type: 'webview:generatePost',
      style: postStyle,
      tone: postStyle === 'technical-showcase' ? 'technical' : 'professional',
      targetAudience,
      length: postLength,
      mode,
      currentDraftText: draftText,
    });
  };

  return (
    <div className="relative min-h-screen bg-surface text-fg flex flex-col md:flex-row">
      {isLoading && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-50 bg-surface/80 backdrop-blur-sm flex items-center justify-center p-6"
        >
          <div className="rounded-2xl border border-purple/40 bg-panel px-8 py-6 text-center space-y-3.5 shadow-2xl shadow-purple/20 max-w-sm w-full">
            <div className="h-9 w-9 mx-auto rounded-full border-[3px] border-purple border-t-transparent animate-spin" />
            <div className="space-y-1">
              <div className="flex items-center justify-center gap-2">
                <p className="text-sm font-semibold text-fg">{loadingTitle}</p>
                <span className="rounded-full bg-purple/20 border border-purple/40 px-2 py-0.5 text-xs font-bold text-purpleSoft tabular-nums">
                  {loadingProgress}%
                </span>
                {loadingElapsedSec > 0 && (
                  <span className="text-[11px] text-muted tabular-nums">
                    ({loadingElapsedSec}s)
                  </span>
                )}
              </div>
              <p className="text-xs text-muted">{loadingText}</p>
            </div>
            <div className="w-full h-2 rounded-full bg-surface overflow-hidden border border-border">
              <div
                className="h-full bg-gradient-to-r from-purple to-indigo-500 transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, loadingProgress))}%` }}
              />
            </div>
          </div>
        </div>
      )}
      <Sidebar
        productName={state.productName}
        version={state.extensionVersion}
        logoUri={state.extensionLogoUri}
        activeSection={activeNav.id}
        linkedinConnected={state.linkedinConnected}
        linkedinMemberName={state.linkedinMemberName}
        onNavigate={navigate}
      />

      <main className="flex-1 p-5 md:p-6 space-y-6 overflow-y-auto">
        <TopHeader
          activeNav={activeNav}
          hasProject={Boolean(selectedProject)}
          linkedinConnected={state.linkedinConnected}
          linkedinMemberName={state.linkedinMemberName}
          linkedinAvatarUrl={state.linkedinAvatarUrl}
          onAnalyseProject={() => {
            const entry = AI_MODEL_CATALOG.find((p) => p.id === state.aiProvider);
            if (!state.aiKeyConfigured && entry?.requiresApiKey !== false) {
              setApiKeyPopup({
                provider: state.aiProvider,
                message: `Please provide an API key for your use (${entry?.name ?? state.aiProvider}) before analysing a project.`,
              });
              return;
            }
            setIsLoading(true);
            setLoadingTitle('Analysing Project');
            setLoadingText('Scanning project files, logo, and tech stack...');
            setLoadingProgress(5);
            vscode.postMessage({ type: 'webview:runCommand', command: 'analyseProject' });
          }}
          onOpenAccount={() => navigate('linkedin-settings')}
        />

        {error && (
          <div
            className="rounded-xl border border-danger/40 bg-danger/10 p-3.5 text-xs text-red-300"
            role="alert"
          >
            {error}
          </div>
        )}

        {activeNav.id === 'project-analysis' && (
          <div className="space-y-5">
            <AIModelSelector
              aiProvider={state.aiProvider}
              aiModel={state.aiModel}
              dynamicModels={state.dynamicModels}
              aiKeyConfigured={state.aiKeyConfigured}
              aiApiKey={state.aiApiKey}
              cloudAiConsent={state.cloudAiConsent}
              onChangeAiConfig={(provider, model) =>
                vscode.postMessage({ type: 'webview:setAiConfig', provider, model })
              }
              onSaveAiKey={(provider, apiKey) =>
                vscode.postMessage({ type: 'webview:saveAiKey', provider, apiKey })
              }
              onOpenKeyPortal={(provider) =>
                vscode.postMessage({ type: 'webview:openAiKeyPortal', provider })
              }
              onToggleCloudConsent={(granted) =>
                vscode.postMessage({ type: 'webview:setCloudConsent', granted })
              }
            />
            <ProjectAnalysisPage
              workspace={state.workspace}
              projects={state.detectedProjects}
              selectedProject={selectedProject}
              aiAnalysis={state.aiAnalysis}
              aiAnalysisError={state.aiAnalysisError}
              inaccessibleRoutes={state.inaccessibleRoutes}
              media={state.projectMedia}
              projectName={projectName}
              developedBy={developedBy}
              teamCrew={teamCrew}
              appLink={appLink}
              brainstorm={brainstorm}
              isGeneratingPost={isGeneratingPost}
              onChangeProjectName={setProjectName}
              onChangeDevelopedBy={setDevelopedBy}
              onChangeTeamCrew={setTeamCrew}
              onChangeAppLink={setAppLink}
              onChangeBrainstorm={setBrainstorm}
              onSelectProject={(projectId) => vscode.postMessage({ type: 'webview:selectProject', projectId })}
              onSaveDetails={saveProjectDetails}
              onGeneratePost={() => generatePost('generate')}
              onPickMedia={(kind) => vscode.postMessage({ type: 'webview:pickMedia', kind })}
              onToggleMedia={(mediaId) => vscode.postMessage({ type: 'webview:toggleMedia', mediaId })}
              onReorderMedia={(mediaId, direction) =>
                vscode.postMessage({ type: 'webview:reorderMedia', mediaId, direction })
              }
              onRemoveMedia={(mediaId) => vscode.postMessage({ type: 'webview:removeMedia', mediaId })}
              onAnalyseProject={() => {
                const entry = AI_MODEL_CATALOG.find((p) => p.id === state.aiProvider);
                if (!state.aiKeyConfigured && entry?.requiresApiKey !== false) {
                  setApiKeyPopup({
                    provider: state.aiProvider,
                    message: `Please provide an API key for your use (${entry?.name ?? state.aiProvider}) before analysing a project.`,
                  });
                  return;
                }
                setLoadingTitle('Analysing Project');
                setLoadingText('Scanning project files, logo, and tech stack...');
                setLoadingProgress(5);
                vscode.postMessage({ type: 'webview:runCommand', command: 'analyseProject' });
              }}
            />
          </div>
        )}

        {activeNav.id === 'post-studio' && (
          <div className="space-y-5">
            <AIModelSelector
              aiProvider={state.aiProvider}
              aiModel={state.aiModel}
              dynamicModels={state.dynamicModels}
              aiKeyConfigured={state.aiKeyConfigured}
              aiApiKey={state.aiApiKey}
              cloudAiConsent={state.cloudAiConsent}
              onChangeAiConfig={(provider, model) =>
                vscode.postMessage({ type: 'webview:setAiConfig', provider, model })
              }
              onSaveAiKey={(provider, apiKey) =>
                vscode.postMessage({ type: 'webview:saveAiKey', provider, apiKey })
              }
              onOpenKeyPortal={(provider) =>
                vscode.postMessage({ type: 'webview:openAiKeyPortal', provider })
              }
              onToggleCloudConsent={(granted) =>
                vscode.postMessage({ type: 'webview:setCloudConsent', granted })
              }
            />
            <PostPublishPage
              selectedProject={selectedProject}
              activeDraft={activeDraft}
              draftText={draftText}
              postStyle={postStyle}
              targetAudience={targetAudience}
              postLength={postLength}
              media={state.projectMedia}
              linkedinConnected={state.linkedinConnected}
              linkedinMemberName={state.linkedinMemberName}
              linkedinAvatarUrl={state.linkedinAvatarUrl}
              isGeneratingPost={isGeneratingPost}
              isPublishing={isPublishing}
              onChangeDraftText={setDraftText}
              onChangePostStyle={setPostStyle}
              onChangeTargetAudience={setTargetAudience}
              onChangePostLength={setPostLength}
              onGeneratePost={generatePost}
              onSaveDraft={() => {
                if (!activeDraft) return;
                vscode.postMessage({
                  type: 'webview:saveDraft',
                  draftId: activeDraft.draftId,
                  fullText: draftText,
                  hashtags: activeDraft.hashtags,
                });
              }}
              onApproveAndPublish={() => {
                if (!activeDraft) return;
                isPublishingRef.current = true;
                setIsPublishing(true);
                setIsLoading(true);
                setLoadingTitle('Publishing to LinkedIn');
                setLoadingText('Preparing media and submitting your post...');
                setLoadingProgress(10);
                vscode.postMessage({
                  type: 'webview:approveAndPublish',
                  draftId: activeDraft.draftId,
                });
              }}
              onToggleMedia={(mediaId) => vscode.postMessage({ type: 'webview:toggleMedia', mediaId })}
              onReorderMedia={(mediaId, direction) =>
                vscode.postMessage({ type: 'webview:reorderMedia', mediaId, direction })
              }
              onPickMedia={(kind) => vscode.postMessage({ type: 'webview:pickMedia', kind })}
              onOpenAccount={() => navigate('linkedin-settings')}
            />
          </div>
        )}

        {activeNav.id === 'linkedin-settings' && (
          <LinkedInAccountPage
            linkedinConnected={state.linkedinConnected}
            linkedinMemberName={state.linkedinMemberName}
            linkedinMemberUrn={state.linkedinMemberUrn}
            linkedinAvatarUrl={state.linkedinAvatarUrl}
            publishingHistory={state.publishingHistory}
            isConnecting={isConnectingLinkedIn}
            connectSeconds={connectSeconds}
            onSignIn={() => {
              setError(null);
              setIsConnectingLinkedIn(true);
              vscode.postMessage({ type: 'webview:signInWithLinkedIn' });
            }}
            onDisconnect={() => vscode.postMessage({ type: 'webview:disconnectLinkedIn' })}
            onGoToPostStudio={() => navigate('post-studio')}
            onRevokePost={(historyId) => vscode.postMessage({ type: 'webview:revokePost', historyId })}
            onRetakePost={(historyId) => vscode.postMessage({ type: 'webview:retakePost', historyId })}
            onDeleteHistoryItem={(historyId) =>
              vscode.postMessage({ type: 'webview:deleteHistoryItem', historyId })
            }
            onClearHistory={() => vscode.postMessage({ type: 'webview:clearHistory' })}
          />
        )}

        {activeNav.id === 'help-support' && (
          <HelpSupportPage
            supportEmail={state.supportEmail || 'likitha.arjava@gmail.com'}
            supportTickets={state.supportTickets ?? []}
            onSubmitComplaint={(payload) =>
              vscode.postMessage({
                type: 'webview:submitSupportComplaint',
                ...payload,
              })
            }
          />
        )}
      </main>

      {apiKeyPopup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dev2share-apikey-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-amber-400/40 bg-panel p-6 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <h3 id="dev2share-apikey-title" className="text-base font-semibold text-fg">
                API Key Required
              </h3>
              <p className="text-xs text-amber-200 leading-relaxed">{apiKeyPopup.message}</p>
            </div>
            <div className="space-y-2">
              <input
                type="password"
                value={popupKeyInput}
                onChange={(e) => setPopupKeyInput(e.target.value)}
                placeholder={
                  AI_MODEL_CATALOG.find((p) => p.id === apiKeyPopup.provider)?.keyPlaceholder ??
                  'Paste your API key...'
                }
                aria-label="Enter API key"
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-fg focus:border-purple focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    vscode.postMessage({
                      type: 'webview:openAiKeyPortal',
                      provider: apiKeyPopup.provider,
                    })
                  }
                  className="rounded-xl border border-purple/40 bg-purple/10 hover:bg-purple/20 px-3 py-2 text-xs font-medium text-purpleSoft"
                >
                  Get API Key
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setApiKeyPopup(null);
                      setPopupKeyInput('');
                    }}
                    className="rounded-xl border border-border bg-elevated px-3 py-2 text-xs font-medium text-muted hover:text-fg"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!popupKeyInput.trim()}
                    onClick={() => {
                      const key = popupKeyInput.trim();
                      if (!key) return;
                      vscode.postMessage({
                        type: 'webview:saveAiKey',
                        provider: apiKeyPopup.provider,
                        apiKey: key,
                      });
                      setPopupKeyInput('');
                      setApiKeyPopup(null);
                    }}
                    className="rounded-xl bg-purple hover:bg-accentHover disabled:opacity-40 px-4 py-2 text-xs font-semibold text-white"
                  >
                    Save Key
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {errorPopup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dev2share-error-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-danger/50 bg-panel p-6 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <h3 id="dev2share-error-title" className="text-base font-semibold text-red-300">
                Action Failed
              </h3>
              <p className="text-xs text-red-200 leading-relaxed">{errorPopup}</p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setErrorPopup(null)}
                className="rounded-xl bg-danger hover:opacity-90 px-4 py-2 text-xs font-semibold text-white"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {successPopup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dev2share-success-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-success/40 bg-panel p-6 shadow-2xl space-y-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success/15 border border-success/40 text-success text-xl font-bold">
              ✓
            </div>
            <div className="space-y-1.5">
              <h3 id="dev2share-success-title" className="text-base font-semibold text-fg">
                {successPopup.title}
              </h3>
              <p className="text-xs text-muted leading-relaxed">{successPopup.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setSuccessPopup(null)}
              className="w-full rounded-xl bg-success hover:opacity-90 px-4 py-2 text-xs font-semibold text-white transition-opacity"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
