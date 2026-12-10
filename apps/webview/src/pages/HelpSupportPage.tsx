import React, { useState } from 'react';
import { CheckCircle2, LifeBuoy, Mail, Send } from 'lucide-react';
import type { SupportTicketRecord } from '@dev2linkedin/shared-types';

interface HelpSupportPageProps {
  supportEmail: string;
  supportTickets: SupportTicketRecord[];
  onSubmitComplaint: (payload: {
    category: string;
    subject: string;
    message: string;
    userEmail?: string;
    includeDiagnostics: boolean;
  }) => void;
}

const CATEGORIES = [
  'Bug / Error',
  'AI Analysis Issue',
  'Media Capture Issue',
  'LinkedIn Publishing Issue',
  'Feature Request',
  'Other',
];

export function HelpSupportPage({
  supportEmail,
  supportTickets,
  onSubmitComplaint,
}: HelpSupportPageProps): React.ReactElement {
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [userEmail, setUserEmail] = useState<string>('');
  const [subject, setSubject] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [includeDiagnostics, setIncludeDiagnostics] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) return;
    setSubmitting(true);
    onSubmitComplaint({
      category,
      subject: subject.trim(),
      message: message.trim(),
      userEmail: userEmail.trim() || undefined,
      includeDiagnostics,
    });
    setSubject('');
    setMessage('');
    window.setTimeout(() => setSubmitting(false), 600);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-border bg-panel p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-purple/15 border border-purple/30 flex items-center justify-center shrink-0">
              <LifeBuoy className="h-5 w-5 text-purpleSoft" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-fg">Help &amp; Support</h2>
              <p className="text-xs text-muted mt-0.5">
                Facing an issue or have feedback about Dev2Share? Submit your complaint directly to our developer support mail.
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-2 rounded-full border border-purple/30 bg-purple/10 px-3 py-1.5 text-xs text-purpleSoft">
            <Mail className="h-3.5 w-3.5" />
            <span>{supportEmail}</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-fg">Issue Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-fg focus:outline-none focus:border-purple"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-fg">Your Email (Optional, for reply)</span>
              <input
                type="email"
                value={userEmail}
                onChange={(e) => setUserEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-fg placeholder:text-muted focus:outline-none focus:border-purple"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-fg">Subject</span>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Short summary of your complaint or issue..."
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-fg placeholder:text-muted focus:outline-none focus:border-purple"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-fg">Complaint / Issue Details</span>
            <textarea
              required
              rows={5}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe what happened, what project type you tested, and any error message shown..."
              className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-xs text-fg placeholder:text-muted focus:outline-none focus:border-purple resize-y"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-muted cursor-pointer">
            <input
              type="checkbox"
              checked={includeDiagnostics}
              onChange={(e) => setIncludeDiagnostics(e.target.checked)}
              className="rounded border-border bg-surface text-purple focus:ring-purple"
            />
            <span>Include environment info (extension version, OS, current project type — no secrets)</span>
          </label>

          <div className="flex items-center justify-end">
            <button
              type="submit"
              disabled={!subject.trim() || !message.trim() || submitting}
              className="inline-flex items-center gap-2 rounded-xl bg-purple hover:bg-accentHover disabled:opacity-50 px-5 py-2.5 text-xs font-semibold text-white shadow-md shadow-purple/25 transition-colors"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? 'Sending Complaint...' : 'Send Complaint to Support Mail'}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-border bg-panel p-6 space-y-3">
        <h3 className="text-sm font-semibold text-fg">Submitted Complaints</h3>
        {supportTickets.length === 0 ? (
          <p className="text-xs text-muted">No complaints submitted yet.</p>
        ) : (
          <div className="space-y-2.5">
            {supportTickets.map((ticket) => (
              <div
                key={ticket.id}
                className="rounded-xl border border-border bg-surface p-3.5 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                    <span className="text-xs font-semibold text-fg">{ticket.subject}</span>
                    <span className="rounded-full bg-purple/15 border border-purple/30 px-2 py-0.5 text-[10px] text-purpleSoft">
                      {ticket.category}
                    </span>
                  </div>
                  <span className="text-[11px] text-muted">
                    {new Date(ticket.createdAt).toLocaleString()} •{' '}
                    {ticket.deliveryMethod === 'backend-email' ? 'Delivered via Support Mail' : 'Opened in Mail App'}
                  </span>
                </div>
                <p className="text-xs text-muted whitespace-pre-wrap">{ticket.message}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
