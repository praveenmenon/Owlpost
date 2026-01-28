import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CannyWidget } from './ContactPage/CannyWidget';
import { useCannyPage } from './useCannyPage';
import { cn } from '../../lib/cn';

export const ContactPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    loading,
    ssoToken,
    widgetTheme,
    activeTab,
    handleTabChange,
    boardToken,
    tabs,
  } = useCannyPage('/contact');

  return (
    <div className="h-screen min-h-0 bg-bg text-fg flex flex-col">
      <header className="border-b border-border bg-bg flex-shrink-0">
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

      <main className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-8 py-12">
          <div className="mb-8">
            <h1 className="text-3xl md:text-5xl font-bold mb-3">Contact & Feedback</h1>
            <p className="text-base md:text-lg text-muted mb-6">
              Share your feedback, report bugs, or request new features. Your input helps us make OwlPost better.
            </p>
          </div>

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
              <div className="pt-6 bg-canny-embed-bg">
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
        </div>
      </main>

      <footer className="border-t border-border bg-bg flex-shrink-0">
        <div className="mx-auto max-w-[1200px] px-8 py-6 text-xs text-muted">Contact • Owlpost</div>
      </footer>
    </div>
  );
};
