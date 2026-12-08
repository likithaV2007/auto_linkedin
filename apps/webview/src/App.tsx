import React, { useEffect, useState } from 'react';
import {
  NAV_SECTIONS,
  type DashboardState,
  type ExtensionToWebviewMessage,
  type NavSectionId,
  type PostStyle,
} from '@dev2linkedin/shared-types';
import { getVsCodeApi } from './vscode';
import { Sidebar } from './components/layout/Sidebar';
import { TopHeader } from './components/layout/TopHeader';
import { ProjectAnalysisPage } from './pages/ProjectAnalysisPage';
import { PostPublishPage } from './pages/PostPublishPage';
import { LinkedInAccountPage } from './pages/LinkedInAccountPage';

const vscode = getVsCodeApi();

export function App(): React.ReactElement {
  const [state, setState] = useState<DashboardState | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [postStyle, setPostStyle] = useState<PostStyle>('professional-announcement');
  const [draftText, setDraftText] = useState<string>('');
  const [developedBy, setDevelopedBy] = useState<string>('');
  const [brainstorm, setBrainstorm] = useState<string>('');
  const [isPublishing, setIsPublishing] = useState<boolean>(false);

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
          setDevelopedBy(proj.developedBy ?? '');
          setBrainstorm(proj.brainstorm ?? proj.readmeSummary ?? proj.description ?? '');
        }
        if (msg.payload.postDrafts.length > 0) {
          setDraftText(msg.payload.postDrafts[0].fullText);
        }
        setIsLoading(false);
        setIsPublishing(false);
        setError(null);
      } else if (msg.type === 'extension:loading') {
        setIsLoading(msg.isLoading);
      } else if (msg.type === 'extension:error') {
        setError(msg.message);
        setIsLoading(false);
        setIsPublishing(false);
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
      developedBy,
      brainstorm,
    });
  };

  const generatePost = () => {
    vscode.postMessage({
      type: 'webview:generatePost',
      style: postStyle,
      tone: 'professional',
    });
  };

  return (
    <div className="min-h-screen bg-surface text-fg flex flex-col md:flex-row">
      <Sidebar
        productName={state.productName}
        version={state.extensionVersion}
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
          onAnalyseProject={() => vscode.postMessage({ type: 'webview:runCommand', command: 'analyseProject' })}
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
          <ProjectAnalysisPage
            workspace={state.workspace}
            projects={state.detectedProjects}
            selectedProject={selectedProject}
            media={state.projectMedia}
            developedBy={developedBy}
            brainstorm={brainstorm}
            onChangeDevelopedBy={setDevelopedBy}
            onChangeBrainstorm={setBrainstorm}
            onSelectProject={(projectId) => vscode.postMessage({ type: 'webview:selectProject', projectId })}
            onSaveDetails={saveProjectDetails}
            onGeneratePost={generatePost}
            onPickMedia={(kind) => vscode.postMessage({ type: 'webview:pickMedia', kind })}
            onToggleMedia={(mediaId) => vscode.postMessage({ type: 'webview:toggleMedia', mediaId })}
            onReorderMedia={(mediaId, direction) =>
              vscode.postMessage({ type: 'webview:reorderMedia', mediaId, direction })
            }
            onRemoveMedia={(mediaId) => vscode.postMessage({ type: 'webview:removeMedia', mediaId })}
            onAnalyseProject={() => vscode.postMessage({ type: 'webview:runCommand', command: 'analyseProject' })}
          />
        )}

        {activeNav.id === 'post-studio' && (
          <PostPublishPage
            selectedProject={selectedProject}
            activeDraft={activeDraft}
            draftText={draftText}
            postStyle={postStyle}
            media={state.projectMedia}
            linkedinConnected={state.linkedinConnected}
            linkedinMemberName={state.linkedinMemberName}
            isPublishing={isPublishing}
            onChangeDraftText={setDraftText}
            onChangePostStyle={setPostStyle}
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
              setIsPublishing(true);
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
        )}

        {activeNav.id === 'linkedin-settings' && (
          <LinkedInAccountPage
            linkedinConnected={state.linkedinConnected}
            linkedinMemberName={state.linkedinMemberName}
            linkedinMemberUrn={state.linkedinMemberUrn}
            publishingHistory={state.publishingHistory}
            onSignIn={() => vscode.postMessage({ type: 'webview:signInWithLinkedIn' })}
            onDisconnect={() => vscode.postMessage({ type: 'webview:disconnectLinkedIn' })}
            onGoToPostStudio={() => navigate('post-studio')}
          />
        )}
      </main>
    </div>
  );
}
