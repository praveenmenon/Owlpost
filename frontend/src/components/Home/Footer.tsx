import React from 'react';
import { Link, useLocation } from 'react-router-dom';

const linkClass = 'text-[#71717a] no-underline text-[0.9rem] transition-colors hover:text-fg';

export const Footer: React.FC = () => {
  const { pathname } = useLocation();
  const isDocs = pathname.startsWith('/docs');
  const isPrivacy = pathname === '/privacy';
  const isTerms = pathname === '/terms';
  const isContact = pathname === '/contact';

  return (
    <footer
      className="py-12 px-8 border-t"
      style={{
        background: '#111113',
        borderColor: '#27272a',
      }}
    >
      <div className="mx-auto max-w-[1200px] flex flex-col md:flex-row justify-between items-center gap-6">
        <div className="flex flex-col md:flex-row items-center gap-12">
          <Link to="/home" className="flex items-center gap-2.5 font-bold text-xl text-fg no-underline">
            <img
              src="/assets/datahopper_logo/owlpost_logo_32x32.png"
              alt="Owlpost"
              className="h-7 w-7"
            />
            Owlpost
          </Link>
          <div className="flex gap-8">
            {!isDocs && (
              <Link to="/docs" className={linkClass}>
                Documentation
              </Link>
            )}
            {!isPrivacy && (
              <Link to="/privacy" className={linkClass}>
                Privacy
              </Link>
            )}
            {!isTerms && (
              <Link to="/terms" className={linkClass}>
                Terms
              </Link>
            )}
            {!isContact && (
              <Link to="/contact" className={linkClass}>
                Contact
              </Link>
            )}
          </div>
        </div>
        <div className="text-[#71717a] text-[0.85rem]">
          Built for developers, by developers.
        </div>
      </div>
    </footer>
  );
};
