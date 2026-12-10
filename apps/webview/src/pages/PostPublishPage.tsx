import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  Hash,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { LinkedInIcon } from '../components/icons/LinkedInIcon';
import type {
  LinkedInPostDraft,
  PostRefinementMode,
  PostStyle,
  ProjectManifest,
  ProjectMediaItem,
  TargetAudienceOption,
} from '@dev2linkedin/shared-types';

interface PostPublishPageProps {
  selectedProject: ProjectManifest | null;
  activeDraft: LinkedInPostDraft | null;
  draftText: string;
  postStyle: PostStyle;
  targetAudience: TargetAudienceOption;
  postLength: 'short' | 'medium' | 'long';
  media: ProjectMediaItem[];
  linkedinConnected: boolean;
  linkedinMemberName: string | null;
  linkedinAvatarUrl?: string | null;
  isGeneratingPost?: boolean;
  isPublishing: boolean;
  onChangeDraftText: (value: string) => void;
  onChangePostStyle: (style: PostStyle) => void;
  onChangeTargetAudience: (audience: TargetAudienceOption) => void;
  onChangePostLength: (length: 'short' | 'medium' | 'long') => void;
  onGeneratePost: (mode?: PostRefinementMode) => void;
  onSaveDraft: () => void;
  onApproveAndPublish: () => void;
  onToggleMedia: (mediaId: string) => void;
  onReorderMedia: (mediaId: string, direction: 'up' | 'down') => void;
  onPickMedia: (kind: 'image' | 'video') => void;
  onOpenAccount: () => void;
}

export function PostPublishPage({
  selectedProject,
  activeDraft,
  draftText,
  postStyle,
  targetAudience,
  postLength,
  media,
  linkedinConnected,
  linkedinMemberName,
  linkedinAvatarUrl,
  isGeneratingPost = false,
  isPublishing,
  onChangeDraftText,
  onChangePostStyle,
  onChangeTargetAudience,
  onChangePostLength,
  onGeneratePost,
  onSaveDraft,
  onApproveAndPublish,
  onToggleMedia,
  onReorderMedia,
  onPickMedia,
  onOpenAccount,
}: PostPublishPageProps): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const [isEditingPreview, setIsEditingPreview] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const wordCount = draftText.trim().split(/\s+/).filter(Boolean).length;
  const structured = activeDraft?.structuredPost;
  const qualityScore = structured?.qualityScore;
  const hookAlternatives = structured?.hookAlternatives ?? [];

  const selectedMedia = media.filter((m) => m.selected);
  const selectedVideo = selectedMedia.find((m) => m.kind === 'video');
  const selectedImages = selectedMedia.filter((m) => m.kind === 'logo' || m.kind === 'image');

  const postFormat = selectedVideo
    ? 'Video Post'
    : selectedImages.length > 1
      ? `Multi-Image Post (${selectedImages.length})`
      : selectedImages.length === 1
        ? 'Single-Image Post'
        : 'Text-Only Post';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(draftText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore if clipboard blocked
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* LEFT COLUMN — AI POST STUDIO */}
        <section className="lg:col-span-7 rounded-xl border border-border bg-panel p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-purpleSoft" />
                <h3 className="text-sm font-semibold text-fg">AI Post Studio</h3>
              </div>
              <p className="text-[11px] text-muted mt-0.5">
                Turn your development work into a professional LinkedIn update.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Select post type"
                value={postStyle}
                onChange={(e) => onChangePostStyle(e.target.value as PostStyle)}
                className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-xs text-fg focus:border-purple focus:outline-none"
              >
                <option value="new-project-launch">Project Launch</option>
                <option value="development-journey">Build in Public</option>
                <option value="technical-showcase">Technical Showcase</option>
                <option value="professional-announcement">Problem &amp; Solution</option>
                <option value="portfolio-showcase">Development Milestone</option>
                <option value="learning-achievement">Technical Learning</option>
              </select>
              <select
                aria-label="Select target audience"
                value={targetAudience}
                onChange={(e) => onChangeTargetAudience(e.target.value as TargetAudienceOption)}
                className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-xs text-fg focus:border-purple focus:outline-none"
              >
                <option value="Developers">Audience: Developers</option>
                <option value="Recruiters">Audience: Recruiters</option>
                <option value="Startup Founders">Audience: Founders</option>
                <option value="Technology Enthusiasts">Audience: Tech Enthusiasts</option>
                <option value="Potential Customers">Audience: Customers</option>
              </select>
              <select
                aria-label="Select post length"
                value={postLength}
                onChange={(e) => onChangePostLength(e.target.value as 'short' | 'medium' | 'long')}
                className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-xs text-fg focus:border-purple focus:outline-none"
              >
                <option value="short">Short (100–150w)</option>
                <option value="medium">Standard (150–250w)</option>
                <option value="long">Detailed (250–300w)</option>
              </select>
              <button
                type="button"
                disabled={!selectedProject || isGeneratingPost}
                onClick={() => onGeneratePost(activeDraft ? 'regenerate-content' : 'generate')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple hover:bg-accentHover disabled:opacity-50 text-white text-xs font-medium transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isGeneratingPost ? 'animate-spin' : ''}`} />
                {isGeneratingPost ? 'Preparing...' : activeDraft ? 'Regenerate Content' : 'Generate Post'}
              </button>
            </div>
          </div>

          {activeDraft && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                disabled={!selectedProject || isGeneratingPost}
                onClick={() => onGeneratePost('regenerate-hook')}
                className="rounded-lg border border-border bg-elevated hover:bg-white/5 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-fg transition-colors"
              >
                Regenerate Hook
              </button>
              <button
                type="button"
                disabled={!selectedProject || isGeneratingPost}
                onClick={() => onGeneratePost('improve-tone')}
                className="rounded-lg border border-border bg-elevated hover:bg-white/5 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-fg transition-colors"
              >
                Improve Professional Tone
              </button>
              <button
                type="button"
                disabled={!selectedProject || isGeneratingPost}
                onClick={() => onGeneratePost('simplify-tech')}
                className="rounded-lg border border-border bg-elevated hover:bg-white/5 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-fg transition-colors"
              >
                Simplify Technical Explanation
              </button>
            </div>
          )}

          {isGeneratingPost && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2.5 rounded-xl border border-purple/40 bg-purple/10 px-3.5 py-2.5 text-xs text-purpleSoft"
            >
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>Preparing your LinkedIn post from your project analysis and selected media...</span>
            </div>
          )}

          {activeDraft ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-muted">
                  <span>Post Caption</span>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1 text-muted hover:text-fg transition-colors"
                  >
                    {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                    {copied ? 'Copied' : 'Copy text'}
                  </button>
                </div>
                <textarea
                  aria-label="LinkedIn post editor"
                  rows={8}
                  value={draftText}
                  onChange={(e) => onChangeDraftText(e.target.value)}
                  className="w-full rounded-xl border border-border bg-surface p-3.5 text-xs text-fg leading-relaxed focus:border-purple focus:outline-none"
                />
                <div className="flex items-center justify-between text-[11px] text-muted">
                  <span>
                    {wordCount} words • {draftText.length} / 3,000 characters
                  </span>
                  <button
                    type="button"
                    onClick={onSaveDraft}
                    className="text-purpleSoft hover:underline font-medium"
                  >
                    Save Draft
                  </button>
                </div>
              </div>

              {qualityScore && (
                <div className="rounded-xl border border-border bg-elevated/40 p-3 space-y-2 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-fg">Content Quality Score</span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold border ${
                        qualityScore.total >= 80
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                      }`}
                    >
                      {qualityScore.total} / 100
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] text-muted">
                    <span className="rounded-md bg-surface px-2 py-0.5 border border-border">
                      Hook {qualityScore.hook}/15
                    </span>
                    <span className="rounded-md bg-surface px-2 py-0.5 border border-border">
                      Accuracy {qualityScore.projectAccuracy}/20
                    </span>
                    <span className="rounded-md bg-surface px-2 py-0.5 border border-border">
                      Story {qualityScore.storytelling}/15
                    </span>
                    <span className="rounded-md bg-surface px-2 py-0.5 border border-border">
                      Tech Depth {qualityScore.technicalCredibility}/15
                    </span>
                    <span className="rounded-md bg-surface px-2 py-0.5 border border-border">
                      Readability {qualityScore.readability}/10
                    </span>
                    <span className="rounded-md bg-surface px-2 py-0.5 border border-border">
                      Audience {qualityScore.audienceRelevance}/10
                    </span>
                    <span className="rounded-md bg-surface px-2 py-0.5 border border-border">
                      CTA {qualityScore.engagementPotential}/10
                    </span>
                    <span className="rounded-md bg-surface px-2 py-0.5 border border-border">
                      Hashtags {qualityScore.hashtagRelevance}/5
                    </span>
                  </div>
                </div>
              )}

              {hookAlternatives.length > 1 && (
                <div className="rounded-xl border border-border bg-elevated/40 p-3 space-y-2">
                  <span className="block text-[11px] font-medium text-fg">
                    Alternative Opening Hooks (click to apply)
                  </span>
                  <div className="space-y-1.5">
                    {hookAlternatives.map((alt) => (
                      <button
                        key={alt.type}
                        type="button"
                        onClick={() => {
                          const lines = draftText.split('\n');
                          const blankIdx = lines.findIndex((l, i) => i > 0 && l.trim() === '');
                          const bodyRest = blankIdx !== -1 ? lines.slice(blankIdx).join('\n') : '';
                          onChangeDraftText(`${alt.text}${bodyRest}`.trim());
                        }}
                        className="w-full text-left rounded-lg border border-border bg-surface hover:border-purple/50 p-2 text-[11px] transition-colors"
                      >
                        <span className="font-semibold text-purpleSoft">{alt.type}: </span>
                        <span className="text-muted">{alt.text}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeDraft.hashtags.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-muted">
                    <Hash className="h-3.5 w-3.5 text-purpleSoft" />
                    <span>Hashtag Suggestions</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeDraft.hashtags.map((tag) => {
                      const normalized = tag.startsWith('#') ? tag : `#${tag}`;
                      return (
                        <button
                          key={normalized}
                          type="button"
                          onClick={() => {
                            if (!draftText.includes(normalized)) {
                              onChangeDraftText(`${draftText.trim()}\n${normalized}`);
                            }
                          }}
                          className="rounded-lg border border-border bg-elevated hover:border-purple/50 px-2 py-1 text-[11px] text-purpleSoft transition-colors"
                        >
                          {normalized}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Selected Media Strip */}
              <div className="rounded-xl border border-border bg-elevated/50 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-fg">
                    Selected Media ({selectedMedia.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPickMedia('image')}
                      className="inline-flex items-center gap-1 text-[11px] text-purpleSoft hover:underline"
                    >
                      <Plus className="h-3 w-3" />
                      Image
                    </button>
                    <button
                      type="button"
                      onClick={() => onPickMedia('video')}
                      className="inline-flex items-center gap-1 text-[11px] text-purpleSoft hover:underline"
                    >
                      <Plus className="h-3 w-3" />
                      Video
                    </button>
                  </div>
                </div>

                {selectedMedia.length === 0 ? (
                  <p className="text-[11px] text-muted">
                    No media attached. This will publish as a text-only post.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {selectedMedia.map((item, idx) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-elevated text-purpleSoft shrink-0">
                            {item.kind}
                          </span>
                          <span className="truncate text-fg">{item.name}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {idx > 0 && (
                            <button
                              type="button"
                              aria-label={`Move ${item.name} up`}
                              onClick={() => onReorderMedia(item.id, 'up')}
                              className="text-muted hover:text-fg"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                          )}
                          {idx < selectedMedia.length - 1 && (
                            <button
                              type="button"
                              aria-label={`Move ${item.name} down`}
                              onClick={() => onReorderMedia(item.id, 'down')}
                              className="text-muted hover:text-fg"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Deselect ${item.name}`}
                            onClick={() => onToggleMedia(item.id)}
                            className="text-muted hover:text-danger"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border bg-surface/40 p-8 text-center space-y-3">
              <p className="text-xs text-muted">
                {selectedProject
                  ? 'Click "Generate" above to create a tailored LinkedIn post from your project analysis.'
                  : 'Analyze your project first, then generate your LinkedIn post.'}
              </p>
            </div>
          )}
        </section>

        {/* RIGHT COLUMN — LIVE LINKEDIN PREVIEW & APPROVAL */}
        <section className="lg:col-span-5 flex flex-col justify-between gap-4">
          <div className="rounded-xl border border-border bg-panel p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-fg">Live Post Preview</h3>
              <div className="flex items-center gap-2">
                {activeDraft && (
                  <button
                    type="button"
                    onClick={() => setIsEditingPreview((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-elevated hover:bg-white/5 px-2.5 py-1 text-[11px] text-fg transition-colors"
                  >
                    <Edit3 className="h-3 w-3 text-purpleSoft" />
                    {isEditingPreview ? 'Done Editing' : 'Edit Preview'}
                  </button>
                )}
                <span className="rounded-full border border-border bg-elevated px-2.5 py-0.5 text-[10px] font-medium text-muted">
                  {postFormat}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-full bg-linkedin/20 border border-linkedin/40 flex items-center justify-center shrink-0 overflow-hidden">
                  {linkedinConnected && linkedinAvatarUrl ? (
                    <img
                      src={linkedinAvatarUrl}
                      alt={linkedinMemberName ?? 'LinkedIn profile'}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <User className="h-4 w-4 text-linkedin" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-fg truncate">
                    {linkedinConnected ? (linkedinMemberName ?? 'LinkedIn Member') : 'LinkedIn Member (Not Connected)'}
                  </p>
                  <p className="text-[10px] text-muted">Developer • Public Feed</p>
                </div>
              </div>

              {isEditingPreview && activeDraft ? (
                <div className="space-y-1.5">
                  <textarea
                    aria-label="Edit live preview caption"
                    rows={8}
                    value={draftText}
                    onChange={(e) => onChangeDraftText(e.target.value)}
                    className="w-full rounded-xl border border-purple/60 bg-elevated/60 p-3 text-xs text-fg leading-relaxed focus:outline-none"
                  />
                  <div className="flex items-center justify-between text-[10px] text-muted">
                    <span>Editing preview directly ({draftText.length} / 3,000)</span>
                    <button
                      type="button"
                      onClick={() => {
                        onSaveDraft();
                        setIsEditingPreview(false);
                      }}
                      className="text-purpleSoft font-medium hover:underline"
                    >
                      Save Changes
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-fg/95 whitespace-pre-wrap break-words leading-relaxed max-h-56 overflow-y-auto">
                  {draftText || 'Your generated LinkedIn post preview will appear here.'}
                </div>
              )}

              {selectedProject?.gitRemote && (
                <div className="inline-flex items-center gap-1.5 text-[11px] text-linkedin">
                  <ExternalLink className="h-3 w-3" />
                  <span className="truncate">{selectedProject.gitRemote}</span>
                </div>
              )}

              {selectedVideo && (
                <div className="rounded-lg overflow-hidden border border-border bg-black/40">
                  <video src={selectedVideo.previewUri} controls className="w-full max-h-48 object-contain" />
                </div>
              )}

              {selectedImages.length > 0 && (
                <div
                  className={`grid gap-2 ${
                    selectedImages.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {selectedImages.slice(0, 4).map((img) => (
                    <div key={img.id} className="rounded-lg overflow-hidden border border-border bg-black/30">
                      <img
                        src={img.previewUri}
                        alt={img.name}
                        className="w-full max-h-44 object-contain"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Approval & Publish Card */}
          <div className="rounded-xl border border-border bg-panel p-5 space-y-3">
            {!linkedinConnected && (
              <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 flex items-center justify-between gap-2 text-xs">
                <span className="text-warning">Connect LinkedIn before publishing.</span>
                <button
                  type="button"
                  onClick={onOpenAccount}
                  className="px-2.5 py-1 rounded-lg bg-warning text-black text-[11px] font-semibold shrink-0"
                >
                  Connect
                </button>
              </div>
            )}

            {isPublishing && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl border border-linkedin/40 bg-linkedin/10 p-3.5 space-y-2"
              >
                <div className="flex items-center gap-2.5 text-xs font-medium text-fg">
                  <Loader2 className="h-4 w-4 text-linkedin animate-spin shrink-0" />
                  <span>Publishing to LinkedIn...</span>
                </div>
                <p className="text-[11px] text-muted">
                  Uploading selected media and submitting your post. Please wait until LinkedIn confirms.
                </p>
                <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden">
                  <div className="h-full w-2/3 rounded-full bg-linkedin animate-pulse" />
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={!activeDraft || !linkedinConnected || isPublishing}
              onClick={() => setShowConfirm(true)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-linkedin hover:bg-linkedinHover disabled:opacity-60 text-white text-xs font-semibold shadow-md shadow-linkedin/25 transition-colors"
            >
              {isPublishing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LinkedInIcon className="h-4 w-4" />
              )}
              {isPublishing ? 'Publishing to LinkedIn...' : 'Approve & Publish'}
            </button>
          </div>
        </section>
      </div>

      {/* Explicit Approval Confirmation Modal */}
      {showConfirm && activeDraft && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-publish-title"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="max-w-lg w-full rounded-xl border border-border bg-panel p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-warning" />
                <h4 id="confirm-publish-title" className="text-sm font-semibold text-fg">
                  Confirm LinkedIn Publication
                </h4>
              </div>
              <button
                type="button"
                aria-label="Close confirmation"
                onClick={() => setShowConfirm(false)}
                className="text-muted hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-border bg-surface p-3.5 space-y-2 text-xs">
              <p>
                <span className="text-muted">Account: </span>
                <span className="font-medium text-fg">{linkedinMemberName ?? 'LinkedIn Member'}</span>
              </p>
              <p>
                <span className="text-muted">Format: </span>
                <span className="font-medium text-fg">{postFormat}</span>
              </p>
              <p>
                <span className="text-muted">Selected Media: </span>
                <span className="font-medium text-fg">
                  {selectedMedia.length > 0 ? selectedMedia.map((m) => m.name).join(', ') : 'None'}
                </span>
              </p>
              <div className="pt-2 border-t border-border/60">
                <p className="text-[11px] text-muted mb-1">Final Caption:</p>
                <p className="text-xs text-fg whitespace-pre-wrap max-h-36 overflow-y-auto">{draftText}</p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowConfirm(false)}
                className="px-3.5 py-2 rounded-xl border border-border bg-elevated hover:bg-white/5 text-xs text-fg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowConfirm(false);
                  onSaveDraft();
                  onApproveAndPublish();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-linkedin hover:bg-linkedinHover text-white text-xs font-semibold"
              >
                <Send className="h-3.5 w-3.5" />
                Confirm &amp; Publish
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
