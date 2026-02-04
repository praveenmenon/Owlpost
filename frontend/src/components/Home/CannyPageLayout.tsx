import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LOGO_SRC, LOGO_SRCSET } from '../../lib/logo';
import { cn } from '../../lib/cn';

export interface CannyPageLayoutProps {
  /** Footer label, e.g. "Contact • Owlpost" or "Support • Owlpost" */
  footerLabel: string;
  children: React.ReactNode;
  /** Optional data attributes for the header (e.g. data-support-header for tests) */
  headerDataAttr?: Record<string, string>;
}

export const CannyPageLayout: React.FC<CannyPageLayoutProps> = ({
  footerLabel,
  children,
  headerDataAttr,
}) => {
  const navigate = useNavigate();
  const isMacDesktop = typeof window !== 'undefined' && window.dh?.platform === 'desktop' && window.dh?.os === 'darwin';

  const handleLogoClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (window.dh?.platform === 'desktop') {
      e.preventDefault();
      navigate('/app');
    }
  };

  return (
    <div className="h-screen min-h-0 bg-[#0a0a0b] text-fg flex flex-col">
      <header
        className={cn(
          'dh-titlebar-drag border-b border-border bg-[#0a0a0b] flex-shrink-0 flex items-center py-4',
          isMacDesktop && 'pl-36'
        )}
        {...headerDataAttr}
      >
        <div className="mx-auto max-w-[1200px] px-8 flex items-center justify-between w-full">
          <Link
            to="/home"
            onClick={handleLogoClick}
            aria-label="Owlpost"
            className="dh-titlebar-no-drag flex items-center font-bold text-xl text-fg no-underline"
          >
            <img
              src={LOGO_SRC}
              srcSet={LOGO_SRCSET}
              sizes="48px"
              alt=""
              className="h-12 w-12"
            />
          </Link>

          {window.dh?.platform === 'desktop' && (
            <button
              type="button"
              onClick={() => navigate('/app')}
              className="dh-titlebar-no-drag inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
            >
              Back to app
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-8 py-12">{children}</div>
      </main>

      <footer className="border-t border-border bg-[#0a0a0b] flex-shrink-0">
        <div className="mx-auto max-w-[1200px] px-8 py-6 text-xs text-muted">
          {footerLabel}
        </div>
      </footer>
    </div>
  );
};
