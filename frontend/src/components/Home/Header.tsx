import React from 'react';
import { Link } from 'react-router-dom';
import { trackMarketingCTAClick, trackDownloadClick } from '../../analytics';
import { LOGO_SRC, LOGO_SRCSET } from '../../lib/logo';
import { MarketingThemeToggle } from './MarketingThemeToggle';
import { isOnHomePage, scrollToMarketingSection } from './marketingNav';

export const Header: React.FC = () => {
  const scrollOnHome = (id: string) => {
    if (!isOnHomePage()) return;
    scrollToMarketingSection(id);
    window.history.replaceState(null, '', `#${id}`);
  };

  return (
    <nav className="mkt-header fixed top-0 left-0 right-0 z-[1000]">
      <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between gap-4">
        <Link
          to="/home"
          aria-label="Owlpost"
          className="flex items-center font-bold text-xl no-underline"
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
        <div className="hidden md:flex items-center gap-6 lg:gap-8">
          <Link
            to="/home#features"
            onClick={(e) => {
              if (isOnHomePage()) {
                e.preventDefault();
                scrollOnHome('features');
              }
              trackMarketingCTAClick('features', 'header', '/home#features');
            }}
            className="mkt-header-link text-[0.95rem] font-medium"
          >
            Features
          </Link>
          <Link
            to="/home#compare"
            onClick={(e) => {
              if (isOnHomePage()) {
                e.preventDefault();
                scrollOnHome('compare');
              }
              trackMarketingCTAClick('compare', 'header', '/home#compare');
            }}
            className="mkt-header-link text-[0.95rem] font-medium"
          >
            Compare
          </Link>
          <Link
            to="/docs"
            onClick={() => trackMarketingCTAClick('docs', 'header', '/docs')}
            className="mkt-header-link text-[0.95rem] font-medium"
          >
            Docs
          </Link>
          <Link
            to="/contact"
            onClick={() => trackMarketingCTAClick('contact', 'header', '/contact')}
            className="mkt-header-link text-[0.95rem] font-medium"
          >
            Contact
          </Link>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <MarketingThemeToggle />
          <button
            onClick={(e) => {
              e.preventDefault();
              trackDownloadClick('unknown', 'header');
              if (isOnHomePage()) {
                scrollOnHome('download');
                return;
              }
              window.location.href = '/home#download';
            }}
            className="mkt-btn-primary shrink-0 px-6 py-2.5 rounded-lg font-semibold text-[0.95rem] transition-all"
          >
            Download
          </button>
        </div>
      </div>
    </nav>
  );
};
