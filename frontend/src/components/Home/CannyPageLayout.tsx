import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LOGO_SRC, LOGO_SRCSET } from '../../lib/logo';
import { Footer } from './Footer';
import { Header } from './Header';
import { MarketingThemeToggle } from './MarketingThemeToggle';
import './homeMarketingTheme.css';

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
  const isDesktop = Boolean(window.dh?.platform === 'desktop');

  const handleLogoClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isDesktop) {
      e.preventDefault();
      navigate('/app');
    }
  };

  return (
    <div className="home-page flex flex-col h-screen min-h-0 overflow-hidden">
      {isDesktop ? (
        <header
          className="mkt-header dh-titlebar-drag flex-shrink-0 flex items-center py-4"
          {...headerDataAttr}
        >
          <div className="mx-auto max-w-[1200px] px-8 flex items-center justify-between w-full gap-4">
            <Link
              to="/home"
              onClick={handleLogoClick}
              aria-label="Back to app"
              className="dh-titlebar-no-drag flex items-center font-bold text-xl no-underline"
              style={{ color: 'var(--mkt-page-text)' }}
            >
              <img
                src={LOGO_SRC}
                srcSet={LOGO_SRCSET}
                sizes="48px"
                alt=""
                className="h-12 w-12"
              />
            </Link>
            <div className="dh-titlebar-no-drag">
              <MarketingThemeToggle />
            </div>
          </div>
        </header>
      ) : (
        <Header />
      )}

      <main
        ref={mainRef}
        className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar ${
          isDesktop ? '' : 'pt-[88px]'
        }`}
      >
        <div className="mx-auto max-w-[1200px] px-8 py-12">{children}</div>
      </main>

      <div className="flex-shrink-0">
        <Footer />
      </div>
    </div>
  );
};
