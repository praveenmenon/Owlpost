import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { trackMarketingFooterClick } from '../../analytics';
import { GITHUB_REPO_URL, GithubMark, handleGithubLinkPress } from './GithubMark';
import './homeMarketingTheme.css';

const linkClass = 'mkt-footer-link text-[0.9rem] no-underline transition-colors';

export const Footer: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { pathname } = useLocation();
  const isDocs = pathname.startsWith('/docs');
  const isPrivacy = pathname === '/privacy';
  const isTerms = pathname === '/terms';
  const isContact = pathname === '/contact';

  return (
    <footer className={`mkt-footer px-8 ${compact ? 'py-5' : 'py-12'}`}>
      <div className="mx-auto max-w-[1200px] flex flex-col md:flex-row justify-between items-center gap-6">
        <div className="flex flex-col md:flex-row items-center gap-12">
          <Link
            to="/"
            onClick={() => trackMarketingFooterClick('home')}
            className="mkt-footer-brand flex items-center gap-2.5 font-bold text-xl no-underline"
          >
            <img
              src="/assets/owlpost_logo/owlpost_logo_32x32.png"
              alt="Owlpost"
              className="h-7 w-7"
            />
            Owlpost
          </Link>
          <div className="flex gap-8">
            {!isDocs && (
              <Link
                to="/docs"
                onClick={() => trackMarketingFooterClick('docs')}
                className={linkClass}
              >
                Documentation
              </Link>
            )}
            {!isPrivacy && (
              <Link
                to="/privacy"
                onClick={() => trackMarketingFooterClick('privacy')}
                className={linkClass}
              >
                Privacy
              </Link>
            )}
            {!isTerms && (
              <Link
                to="/terms"
                onClick={() => trackMarketingFooterClick('terms')}
                className={linkClass}
              >
                Terms
              </Link>
            )}
            {!isContact && (
              <Link
                to="/contact"
                onClick={() => trackMarketingFooterClick('contact')}
                className={linkClass}
              >
                Contact
              </Link>
            )}
          </div>
        </div>
        <div className="flex flex-col items-center md:items-end gap-2">
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Owlpost on GitHub"
            onClick={(event) => handleGithubLinkPress(event, () => trackMarketingFooterClick('github'))}
            onAuxClick={(event) => handleGithubLinkPress(event, () => trackMarketingFooterClick('github'))}
            className={`${linkClass} inline-flex items-center gap-2`}
          >
            <GithubMark className="h-[1.05rem] w-[1.05rem] shrink-0" />
            GitHub
          </a>
          <div className="text-[0.85rem]" style={{ color: 'var(--mkt-footer-muted)' }}>
            Built for developers, by developers.
          </div>
        </div>
      </div>
    </footer>
  );
};
