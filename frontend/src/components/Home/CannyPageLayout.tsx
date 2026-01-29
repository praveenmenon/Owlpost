import React from 'react';
import { Link, useNavigate } from 'react-router-dom';

const LOGO_SRC = '/assets/datahopper_logo/owlpost_logo_256x256.png';
const LOGO_SRCSET = [
  '/assets/datahopper_logo/owlpost_logo_128x128.png 128w',
  '/assets/datahopper_logo/owlpost_logo_256x256.png 256w',
  '/assets/datahopper_logo/owlpost_logo_512x512.png 512w',
  '/assets/datahopper_logo/owlpost_logo_1024x1024.png 1024w',
].join(', ');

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

  const handleLogoClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (window.dh?.platform === 'desktop') {
      e.preventDefault();
      navigate('/app');
    }
  };

  return (
    <div className="h-screen min-h-0 bg-bg text-fg flex flex-col">
      <header
        className="border-b border-border bg-bg flex-shrink-0"
        {...headerDataAttr}
      >
        <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between">
          <Link
            to="/home"
            onClick={handleLogoClick}
            aria-label="Owlpost"
            className="flex items-center"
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
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
            >
              Back to app
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-8 py-12">{children}</div>
      </main>

      <footer className="border-t border-border bg-bg flex-shrink-0">
        <div className="mx-auto max-w-[1200px] px-8 py-6 text-xs text-muted">
          {footerLabel}
        </div>
      </footer>
    </div>
  );
};
