import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LOGO_SRC, LOGO_SRCSET } from '../../lib/logo';
import { Footer } from './Footer';

export interface CannyPageLayoutProps {
  children: React.ReactNode;
  /** Optional data attributes for the header (e.g. data-support-header for tests) */
  headerDataAttr?: Record<string, string>;
  /** Optional ref to the scrollable main element (e.g. for in-page scroll spy) */
  mainRef?: React.Ref<HTMLElement>;
}

export const CannyPageLayout: React.FC<CannyPageLayoutProps> = ({
  children,
  headerDataAttr,
  mainRef,
}) => {
  const navigate = useNavigate();

  const handleLogoClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (window.dh?.platform === 'desktop') {
      e.preventDefault();
      navigate('/app');
    }
  };

  return (
    <div className="h-screen min-h-0 bg-[#0a0a0b] text-fg flex flex-col">
      <header
        className="dh-titlebar-drag border-b border-border bg-[#0a0a0b] flex-shrink-0 flex items-center py-4"
        {...headerDataAttr}
      >
        <div className="mx-auto max-w-[1200px] px-8 flex items-center w-full">
          <Link
            to="/home"
            onClick={handleLogoClick}
            aria-label={window.dh?.platform === 'desktop' ? 'Back to app' : 'Owlpost'}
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
        </div>
      </header>

      <main ref={mainRef} className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
        <div className="mx-auto max-w-[1200px] px-8 py-12">{children}</div>
      </main>

      <div className="flex-shrink-0">
        <Footer />
      </div>
    </div>
  );
};
