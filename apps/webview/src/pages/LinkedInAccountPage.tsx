import React from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  LogOut,
  ShieldCheck,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import { LinkedInIcon } from '../components/icons/LinkedInIcon';
import type { PublishingHistoryRecord } from '@dev2linkedin/shared-types';

interface LinkedInAccountPageProps {
  linkedinConnected: boolean;
  linkedinMemberName: string | null;
  linkedinMemberUrn: string | null;
  publishingHistory: PublishingHistoryRecord[];
  onSignIn: () => void;
  onDisconnect: () => void;
  onGoToPostStudio: () => void;
}

export function LinkedInAccountPage({
  linkedinConnected,
  linkedinMemberName,
  linkedinMemberUrn,
  publishingHistory,
  onSignIn,
  onDisconnect,
  onGoToPostStudio,
}: LinkedInAccountPageProps): React.ReactElement {
  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-border bg-panel p-6">
        {linkedinConnected ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-full bg-linkedin/20 border border-linkedin/40 flex items-center justify-center shrink-0">
                <User className="h-6 w-6 text-linkedin" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-fg">
                    {linkedinMemberName ?? 'LinkedIn Member'}
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-full bg-success/15 border border-success/30 px-2 py-0.5 text-[10px] font-medium text-success">
                    <CheckCircle2 className="h-3 w-3" />
                    Connected
                  </span>
                </div>
                {linkedinMemberUrn && (
                  <p className="text-[11px] text-muted font-mono">{linkedinMemberUrn}</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onGoToPostStudio}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple hover:bg-accentHover text-white text-xs font-medium transition-colors"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Generate LinkedIn Post
              </button>
              <button
                type="button"
                onClick={onDisconnect}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-danger/40 bg-danger/10 hover:bg-danger/20 text-danger text-xs font-medium transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
                Disconnect Account
              </button>
            </div>
          </div>
        ) : (
          <div className="max-w-xl mx-auto text-center space-y-5 py-4">
            <div className="h-12 w-12 rounded-2xl bg-linkedin/20 border border-linkedin/40 flex items-center justify-center mx-auto">
              <LinkedInIcon className="h-6 w-6 text-linkedin" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-semibold text-fg">Connect your LinkedIn account</h3>
              <p className="text-xs text-muted">
                Connect once to publish your project showcases directly from Dev2Share.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left text-xs">
              {[
                'Publish project updates',
                'Share project images and videos',
                'Generate professional posts',
                'Track publishing history',
              ].map((benefit) => (
                <div
                  key={benefit}
                  className="flex items-center gap-2 rounded-xl border border-border bg-elevated/60 px-3 py-2"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                  <span className="text-fg">{benefit}</span>
                </div>
              ))}
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-linkedin hover:bg-linkedinHover text-white text-xs font-semibold shadow-md shadow-linkedin/25 transition-colors"
              >
                <LinkedInIcon className="h-4 w-4" />
                Continue with LinkedIn
              </button>
              <p className="flex items-center justify-center gap-1.5 text-[11px] text-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-purpleSoft" />
                Authentication opens in your OS default browser. Dev2Share never asks for your password.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Publishing History */}
      <section className="rounded-xl border border-border bg-panel p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-purpleSoft" />
            <h3 className="text-sm font-semibold text-fg">Publishing History</h3>
          </div>
          <span className="text-[11px] text-muted">{publishingHistory.length} record(s)</span>
        </div>

        {publishingHistory.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-surface/40 p-6 text-center text-xs text-muted">
            No publications recorded yet. Approved posts published through LinkedIn appear here.
          </div>
        ) : (
          <ul className="space-y-2.5 text-xs">
            {publishingHistory.map((item) => {
              const isSuccess = item.status === 'success';
              const statusLabel = item.lifecycleStatus ?? (isSuccess ? 'Published' : 'Failed');
              const postUrl =
                isSuccess && item.publicationId && item.publicationId.startsWith('urn:li:')
                  ? `https://www.linkedin.com/feed/update/${encodeURIComponent(item.publicationId)}`
                  : null;

              return (
                <li
                  key={item.id}
                  className="rounded-xl border border-border bg-elevated/60 p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {isSuccess ? (
                        <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
                      ) : (
                        <XCircle className="h-4 w-4 text-danger shrink-0" />
                      )}
                      <span className="font-semibold text-fg">{item.projectName ?? item.projectId}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium border ${
                          isSuccess
                            ? 'bg-success/15 border-success/30 text-success'
                            : 'bg-danger/15 border-danger/30 text-danger'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted">
                      {new Date(item.timestamp).toLocaleString()}
                    </span>
                  </div>

                  {item.caption && (
                    <p className="text-xs text-muted line-clamp-2 leading-relaxed">{item.caption}</p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-muted">
                    <div className="flex flex-wrap items-center gap-3">
                      {item.accountIdentity && <span>Account: {item.accountIdentity}</span>}
                      {item.selectedMedia && item.selectedMedia.length > 0 && (
                        <span>Media: {item.selectedMedia.join(', ')}</span>
                      )}
                      {item.publicationId && <span className="font-mono">ID: {item.publicationId}</span>}
                    </div>
                    {postUrl && (
                      <a
                        href={postUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-linkedin hover:underline"
                      >
                        View on LinkedIn
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  {item.errorMessage && (
                    <p className="text-[11px] text-danger bg-danger/10 border border-danger/30 rounded-lg px-2.5 py-1.5">
                      {item.errorMessage}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
