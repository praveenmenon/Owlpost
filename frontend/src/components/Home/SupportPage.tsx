import React, { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CannyWidget } from './ContactPage/CannyWidget';
import { useCannyPage } from './useCannyPage';
import { cn } from '../../lib/cn';

export const SupportPage: React.FC = () => {
  const navigate = useNavigate();
  const mainRef = useRef<HTMLElement | null>(null);
  const {
    loading,
    ssoToken,
    widgetTheme,
    activeTab,
    handleTabChange,
    boardToken,
    tabs,
  } = useCannyPage('/support');

  useEffect(() => {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);

  const faqs = [
    {
      q: "I can't log in / I'm stuck on the login screen.",
      a: 'Try restarting the app. If you are on Desktop, ensure you are online and your system clock is correct. If the problem persists, report an issue and include what you see on the login screen.',
    },
    {
      q: 'My .proto upload fails or imports are missing.',
      a: 'Make sure you upload all dependent .proto files together (or register them globally first). Use the dependency check panel in the Proto Registry to see missing imports.',
    },
    {
      q: "I don't see message types in dropdowns.",
      a: 'Confirm your protos are registered in the correct scope (Global vs Collection). Then reopen the request or reselect the collection to refresh message types.',
    },
    {
      q: 'Why does GET/HEAD clear my request body?',
      a: 'GET and HEAD requests typically do not have bodies. Owlpost keeps behavior consistent with common HTTP clients.',
    },
    {
      q: 'My variables are not resolving.',
      a: 'Check the Variables Preview panel. Variables resolve in this order: Environment variables, then Collection variables, then fallbacks.',
    },
    {
      q: 'The desktop app says it is up to date, but I expected an update.',
      a: 'Updates can take a few minutes to propagate. Try again later. If it continues, report an issue and include your current version.',
    },
  ] as const;

  return (
    <div className="h-screen min-h-0 bg-bg text-fg flex flex-col">
      <header data-support-header="1" className="border-b border-border bg-bg flex-shrink-0">
        <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between">
          <Link
            to="/home"
            onClick={(e) => {
              if (window.dh?.platform === 'desktop') {
                e.preventDefault();
                navigate('/app');
              }
            }}
            aria-label="Owlpost"
            className="flex items-center"
          >
            <img
              src="/assets/datahopper_logo/owlpost_logo_256x256.png"
              srcSet={[
                '/assets/datahopper_logo/owlpost_logo_128x128.png 128w',
                '/assets/datahopper_logo/owlpost_logo_256x256.png 256w',
                '/assets/datahopper_logo/owlpost_logo_512x512.png 512w',
                '/assets/datahopper_logo/owlpost_logo_1024x1024.png 1024w',
              ].join(', ')}
              sizes="48px"
              alt=""
              className="h-12 w-12"
            />
          </Link>

          {window.dh?.platform === 'desktop' && (
            <button
              type="button"
              onClick={() => {
                navigate('/app');
              }}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
            >
              Back to app
            </button>
          )}
        </div>
      </header>

      <main ref={mainRef} className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-8 py-12">
          <h1 className="text-3xl md:text-5xl font-bold mb-3">Support</h1>
          <p className="text-base md:text-lg text-muted mb-10">
            Quick answers, troubleshooting tips, and a fast path to report issues.
          </p>

          <section className="mb-14">
            <h2 className="text-2xl font-semibold mb-4">FAQ</h2>
            <div className="space-y-3">
              {faqs.map((f) => (
                <details key={f.q} className="card p-4">
                  <summary className="cursor-pointer font-medium text-fg">{f.q}</summary>
                  <div className="pt-2 text-sm text-muted">{f.a}</div>
                </details>
              ))}
            </div>
          </section>

          <section className="mb-14">
            <h2 className="text-2xl font-semibold mb-4">Contact & Feedback</h2>
            <p className="text-base md:text-lg text-muted mb-6">
              Share your feedback, report bugs, or request new features. Your input helps us make OwlPost better.
            </p>

            <div className="mb-6 flex flex-wrap gap-2 border-b border-border">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleTabChange(tab.id)}
                  className={cn(
                    'px-4 py-2 text-sm font-medium rounded-t-md transition-colors focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none',
                    activeTab === tab.id
                      ? 'bg-card text-fg border-b-2 border-accent'
                      : 'text-muted hover:text-fg hover:bg-card/50'
                  )}
                  aria-selected={activeTab === tab.id}
                  role="tab"
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="card p-0 overflow-hidden min-h-[600px]">
              {loading ? (
                <div className="flex items-center justify-center min-h-[600px]">
                  <div className="text-center">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto mb-4"></div>
                    <p className="text-muted">Loading feedback board...</p>
                  </div>
                </div>
              ) : boardToken ? (
                <div className="pt-6 bg-bg">
                  <CannyWidget
                    boardToken={boardToken}
                    basePath={null}
                    theme={widgetTheme}
                    ssoToken={ssoToken}
                  />
                </div>
              ) : (
                <div className="flex items-center justify-center min-h-[600px] p-8">
                  <div className="text-center">
                    <p className="text-muted mb-4">
                      Feedback board is not configured. Please contact support.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </main>

      <footer className="border-t border-border bg-bg flex-shrink-0">
        <div className="mx-auto max-w-[1200px] px-8 py-6 text-xs text-muted">Support • Owlpost</div>
      </footer>
    </div>
  );
};
