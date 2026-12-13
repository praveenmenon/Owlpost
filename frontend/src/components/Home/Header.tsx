import React from 'react';
import { Link } from 'react-router-dom';
import { trackMarketingCTAClick, trackDownloadClick, trackMarketingFooterClick } from '../../analytics';
import { LOGO_SRC, LOGO_SRCSET } from '../../lib/logo';
import { GITHUB_REPO_URL, GithubMark, handleGithubLinkPress } from './GithubMark';
import { MarketingThemeToggle } from './MarketingThemeToggle';
import { isOnHomePage, scrollToMarketingSection } from './marketingNav';

export const Header: React.FC = () => {
  const scrollOnHome = (id: string) => {
    if (!isOnHomePage()) return;
    scrollToMarketingSection(id);
    window.history.replaceState(null, '', `#${id}`);
  };

  return (
    <nav className="mkt-header fixed top-0 left-0 right-0 z-1000">
      <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between gap-4">
        <Link
          to="/"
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
            to="/#features"
            onClick={(e) => {
              if (isOnHomePage()) {
                e.preventDefault();
                scrollOnHome('features');
              }
              trackMarketingCTAClick('features', 'header', '/#features');
            }}
            className="mkt-header-link text-[0.95rem] font-medium"
          >
            Features
          </Link>
          <Link
            to="/#compare"
            onClick={(e) => {
              if (isOnHomePage()) {
                e.preventDefault();
                scrollOnHome('compare');
              }
              trackMarketingCTAClick('compare', 'header', '/#compare');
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
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Owlpost on GitHub"
            title="GitHub"
            onClick={(event) => handleGithubLinkPress(event, () => trackMarketingFooterClick('github', 'header'))}
            onAuxClick={(event) => handleGithubLinkPress(event, () => trackMarketingFooterClick('github', 'header'))}
            className="mkt-header-link inline-flex items-center justify-center h-9 w-9 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <GithubMark className="h-[1.15rem] w-[1.15rem]" />
          </a>
          <MarketingThemeToggle />
          <button
            onClick={(e) => {
              e.preventDefault();
              trackDownloadClick('unknown', 'header');
              if (isOnHomePage()) {
                scrollOnHome('download');
                return;
              }
              window.location.href = '/#download';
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
