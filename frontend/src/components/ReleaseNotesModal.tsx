import React, { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';

interface PendingReleaseNotes {
  version: string;
  releaseNotes: unknown;
  installedAt: number;
}

/**
 * Modal that displays release notes after an auto-update.
 * Only shows when the app was updated via the auto-updater (not manual installs).
 */
export const ReleaseNotesModal: React.FC = () => {
  const [releaseInfo, setReleaseInfo] = useState<PendingReleaseNotes | null>(null);
  const [isOpen, setIsOpen] = useState(false);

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

  function normalizeReleaseNotes(notes: unknown): string {
    if (!notes) return '';
    if (typeof notes === 'string') return notes;
    if (Array.isArray(notes)) {
      return notes
        .map((entry) => {
          if (!entry) return '';
          if (typeof entry === 'string') return entry;
          if (typeof entry === 'object') {
            const note = (entry as any).note;
            if (typeof note === 'string') return note;
            const text = (entry as any).text;
            if (typeof text === 'string') return text;
          }
          try {
            return JSON.stringify(entry);
          } catch {
            return String(entry);
          }
        })
        .filter((s) => String(s).trim())
        .join('\n');
    }
    try {
      return JSON.stringify(notes);
    } catch {
      return String(notes);
    }
  }

  // Parse release notes - they can be markdown or plain text
  const formatReleaseNotes = (notes: unknown): string[] => {
    const text = normalizeReleaseNotes(notes);
    if (!text) return ['Bug fixes and performance improvements.'];
    const lines = text.split('\n').filter(line => line.trim());
    return lines.length > 0 ? lines : ['Bug fixes and performance improvements.'];
  };

  // If pending-update.json didn't contain release notes (generic updater feed),
  // fetch them from backend (which proxies GitHub release body).
  useEffect(() => {
    const current = releaseInfo;
    if (!current) return;
    const existing = normalizeReleaseNotes(current.releaseNotes);
    if (existing.trim()) return;

    const fetchNotes = async () => {
      try {
        const { getApiBase } = await import('../lib/config');
        const base = getApiBase();
        const version = String(current.version || '').trim();
        const channel = version.includes('-dev') ? 'dev' : version.includes('-test') ? 'test' : 'prod';
        const tag = version.startsWith('v') ? version : `v${version}`;
        const resp = await fetch(`${base}/api/desktop-updates/${channel}/release-notes?tag=${encodeURIComponent(tag)}`, {
          credentials: 'include',
        });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [releaseInfo?.version]);

  const noteLines = formatReleaseNotes(releaseInfo.releaseNotes);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-backdrop backdrop-blur-sm" 
        onClick={handleClose} 
      />
      
      {/* Modal */}
      <div className="relative z-10 w-full max-w-lg bg-card text-fg rounded-xl shadow-2xl border border-border overflow-hidden animate-in zoom-in-95 fade-in duration-200">
        {/* Header */}
        <div className="px-6 py-4 border-b border-border flex items-center justify-between bg-gradient-to-r from-accent/10 to-transparent">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-accent/15">
              <Sparkles className="h-5 w-5 text-accent" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-fg">
                Updated to v{releaseInfo.version}
              </h2>
              <p className="text-xs text-muted mt-0.5">
                DataHopper has been updated successfully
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
        <div className="px-6 py-5">
          <h3 className="text-sm font-medium text-fg mb-3">What's New</h3>
          <div className="space-y-2 max-h-64 overflow-y-auto custom-scrollbar">
            {noteLines.map((line, index) => {
              // Remove markdown list markers for cleaner display
              const cleanLine = line.replace(/^[-*•]\s*/, '').trim();
              if (!cleanLine) return null;
              
              return (
                <div 
                  key={index} 
                  className="flex items-start gap-2 text-sm text-muted"
                >
                  <span className="text-accent mt-1.5 flex-shrink-0">•</span>
                  <span>{cleanLine}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border bg-card/50">
          <button
            onClick={handleClose}
            className="w-full px-4 py-2.5 text-sm font-medium rounded-lg bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
          >
            Got it, thanks!
          </button>
        </div>
      </div>
    </div>
  );
};
