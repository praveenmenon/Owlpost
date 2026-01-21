import React, { useEffect } from 'react';
import { Folder, FileText, Settings2, Send } from 'lucide-react';
import { trackOnboardingWelcome } from '../../analytics';

interface WelcomeModalProps {
  isOpen: boolean;
  onStart: () => void;
  onSkip: () => void;
}

export const WelcomeModal: React.FC<WelcomeModalProps> = ({ isOpen, onStart, onSkip }) => {
  useEffect(() => {
    if (isOpen) {
      trackOnboardingWelcome('open');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleStart = () => {
    trackOnboardingWelcome('start_tour');
    onStart();
  };

  const handleSkip = () => {
    trackOnboardingWelcome('skip');
    onSkip();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-backdrop-blur backdrop-blur-sm flex items-center justify-center px-4">
      <div className="w-full max-w-lg rounded-xl border border-border bg-card shadow-lg p-8">
        <div className="flex flex-col items-center text-center">
          <div className="h-14 w-14 rounded-2xl bg-accent/10 border border-border flex items-center justify-center mb-4">
            <img
              src="/assets/datahopper_logo/datahopper_logo_32x32.png"
              alt="DataHopper"
              className="h-9 w-9"
            />
          </div>

          <h2 className="text-2xl font-semibold text-fg">Welcome to DataHopper!</h2>
          <p className="mt-2 text-sm text-muted max-w-md">
            The fastest way to test and debug your Protobuf APIs. Let&apos;s get you set up in just a few steps.
          </p>

          <div className="mt-6 flex items-center gap-3 text-xs text-muted">
            <div className="flex items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2">
              <Folder className="h-4 w-4 text-muted" />
              <span>Collection</span>
            </div>
            <span className="text-muted">→</span>
            <div className="flex items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2">
              <FileText className="h-4 w-4 text-muted" />
              <span>Protos</span>
            </div>
            <span className="text-muted">→</span>
            <div className="flex items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2">
              <Settings2 className="h-4 w-4 text-muted" />
              <span>Env</span>
            </div>
            <span className="text-muted">→</span>
            <div className="flex items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2">
              <Send className="h-4 w-4 text-muted" />
              <span>Request</span>
            </div>
          </div>

          <div className="mt-7 w-full flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={handleStart}
              className="flex-1 inline-flex items-center justify-center rounded-md bg-accent text-accent-contrast px-4 py-2.5 text-sm font-medium hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-accent/50"
            >
              Start Guided Tour →
            </button>
            <button
              type="button"
              onClick={handleSkip}
              className="flex-1 inline-flex items-center justify-center rounded-md border border-border bg-bg px-4 py-2.5 text-sm font-medium text-fg hover:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-accent/50"
            >
              Skip, I&apos;ll explore
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};


