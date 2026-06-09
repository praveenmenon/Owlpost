import React, { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import { useScrollLock } from '../lib/useScrollLock';

interface PendingReleaseNotes {
  schemaVersion: 2;
  previousVersion: string;
  targetVersion: string;
  releaseNotes: string;
  createdAt: number;
  source: "auto-update";
}

/**
 * Modal that displays release notes after an auto-update.
 * Only shows when the app was updated via the auto-updater (not manual installs).
 */
export const ReleaseNotesModal: React.FC = () => {
  const [releaseInfo, setReleaseInfo] = useState<PendingReleaseNotes | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  useScrollLock(isOpen, 'ReleaseNotesModal');

  const markdown =
    (releaseInfo?.releaseNotes || '').trim() ||
    'Bug fixes and performance improvements.';

  useEffect(() => {
    // Only check in desktop environment
    if (!window.dh?.getPendingReleaseNotes) return;

    const checkPendingReleaseNotes = async () => {
      try {
        const pending = await window.dh!.getPendingReleaseNotes();
        if (pending) {
          setReleaseInfo(pending);
          setIsOpen(true);
        }
      } catch (err) {
        console.error('Failed to check pending release notes:', err);
      }
    };

    checkPendingReleaseNotes();
  }, []);

  // If pending-update.json didn't contain release notes (generic updater feed),
  // fetch them from backend (which proxies GitHub release body).
  useEffect(() => {
    if (!isOpen || !releaseInfo) return;
    if ((releaseInfo.releaseNotes || '').trim()) return;

    const fetchNotes = async () => {
      try {
        const { getApiBase } = await import('../lib/config');
        const base = getApiBase();
        const version = String(releaseInfo.targetVersion || '').trim();
        const channel = version.includes('-dev') ? 'dev' : version.includes('-test') ? 'test' : 'prod';
        const tag = version.startsWith('v') ? version : `v${version}`;
        const resp = await fetch(
          `${base}/api/desktop-updates/${channel}/release-notes?tag=${encodeURIComponent(tag)}`,
          { credentials: 'include' }
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as { releaseNotes?: string };
        const body = (data?.releaseNotes || '').trim();
        if (!body) return;
        setReleaseInfo((prev) => (prev ? { ...prev, releaseNotes: body } : prev));
      } catch (err) {
        console.error('Failed to fetch release notes:', err);
      }
    };

    fetchNotes();
  }, [isOpen, releaseInfo?.targetVersion]);

  const handleClose = async () => {
    setIsOpen(false);
    // Clear the pending release notes so modal doesn't show again
    try {
      await window.dh?.clearPendingReleaseNotes();
    } catch (err) {
      console.error('Failed to clear pending release notes:', err);
    }
  };

  if (!isOpen || !releaseInfo) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-backdrop backdrop-blur-sm" 
        onClick={handleClose} 
      />
      
      {/* Modal */}
      <div className="relative z-10 w-full max-w-5xl mx-4 min-h-[60vh] max-h-[92vh] bg-card text-fg rounded-xl shadow-2xl border border-border overflow-hidden flex flex-col animate-in zoom-in-95 fade-in duration-200">
        {/* Header */}
        <div className="px-6 py-4 border-b border-border flex items-center justify-between bg-gradient-to-r from-accent/10 to-transparent flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-accent/15">
              <Sparkles className="h-5 w-5 text-accent" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-fg">
                Updated to v{releaseInfo.targetVersion}
              </h2>
              <p className="text-sm text-muted mt-0.5">
                Owlpost has been updated successfully
              </p>
            </div>
          </div>
          <button 
            onClick={handleClose} 
            className="p-1.5 rounded-md text-muted hover:text-fg hover:bg-accent/10 transition-colors"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="px-6 py-5 flex flex-col flex-1 min-h-0 overflow-hidden">
          <h3 className="text-base font-medium text-fg mb-3 flex-shrink-0">What's New</h3>
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar text-sm pr-1">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeSanitize]}
              skipHtml
              components={{
                h1: ({ children }) => <h1 className="text-base font-semibold text-fg mt-4 first:mt-0">{children}</h1>,
                h2: ({ children }) => <h2 className="text-sm font-semibold text-fg mt-4 first:mt-0">{children}</h2>,
                h3: ({ children }) => <h3 className="text-sm font-semibold text-fg mt-3 first:mt-0">{children}</h3>,
                p: ({ children }) => <p className="text-muted leading-6 mt-2 first:mt-0">{children}</p>,
                ul: ({ children }) => <ul className="mt-2 pl-5 list-disc text-muted space-y-1">{children}</ul>,
                ol: ({ children }) => <ol className="mt-2 pl-5 list-decimal text-muted space-y-1">{children}</ol>,
                li: ({ children }) => <li className="leading-6">{children}</li>,
                a: ({ href, children }) => (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent underline underline-offset-4 hover:text-accent/90"
                  >
                    {children}
                  </a>
                ),
                code: ({ className, children }) => {
                  const hasLang = typeof className === 'string' && className.startsWith('language-');
                  if (hasLang) {
                    return (
                      <code className="block w-full overflow-x-auto rounded-md border border-border bg-bg px-3 py-2 font-mono text-xs text-fg">
                        {children}
                      </code>
                    );
                  }
                  return (
                    <code className="rounded bg-accent/10 px-1 py-0.5 font-mono text-xs text-fg">
                      {children}
                    </code>
                  );
                },
                pre: ({ children }) => <pre className="mt-2">{children}</pre>,
                blockquote: ({ children }) => (
                  <blockquote className="mt-2 border-l-2 border-border pl-3 text-muted">{children}</blockquote>
                ),
                hr: () => <hr className="my-3 border-border" />,
                table: ({ children }) => (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full border-collapse text-muted">{children}</table>
                  </div>
                ),
                th: ({ children }) => <th className="border-b border-border px-2 py-1 text-left text-fg">{children}</th>,
                td: ({ children }) => <td className="border-b border-border px-2 py-1">{children}</td>,
              }}
            >
              {markdown}
            </ReactMarkdown>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border bg-card/50 flex-shrink-0">
          <button
            onClick={handleClose}
            className="w-full px-panel py-2.5 text-sm font-medium rounded-lg bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
          >
            Got it, thanks!
          </button>
        </div>
      </div>
    </div>
  );
};
