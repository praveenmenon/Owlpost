import React from 'react';
import { Link } from 'react-router-dom';
import { trackHomeCTAClick, trackDownloadClick } from '../../analytics';

const handleScrollTo = (id: string) => {
  const element = document.getElementById(id);
  if (element) {
    element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
};

export const Header: React.FC = () => {
  return (
    <nav
      className="fixed top-0 left-0 right-0 z-[1000] border-b border-border bg-bg/85 backdrop-blur-xl"
    >
      <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between">
        <Link
          to="/home"
          aria-label="Owlpost"
          className="flex items-center font-bold text-xl text-fg no-underline"
        >
          <img
            src="/assets/datahopper_logo/owlpost_logo_256x256.png"
            srcSet={[
              '/assets/datahopper_logo/owlpost_logo_128x128.png 128w',
              '/assets/datahopper_logo/owlpost_logo_256x256.png 256w',
              '/assets/datahopper_logo/owlpost_logo_512x512.png 512w',
              '/assets/datahopper_logo/owlpost_logo_1024x1024.png 1024w',
            ].join(', ')}
            sizes="44px"
            alt=""
            className="h-11 w-11"
          />
        </Link>
        <div className="hidden md:flex items-center gap-9">
          <a
            href="#features"
            onClick={(e) => {
              e.preventDefault();
              handleScrollTo('features');
            }}
            className="text-[0.95rem] font-medium text-muted no-underline transition-colors hover:text-fg"
          >
            Features
          </a>
          <a
            href="#how-it-works"
            onClick={(e) => {
              e.preventDefault();
              handleScrollTo('how-it-works');
            }}
            className="text-[0.95rem] font-medium text-muted no-underline transition-colors hover:text-fg"
          >
            How It Works
          </a>
          <a
            href="#compare"
            onClick={(e) => {
              e.preventDefault();
              handleScrollTo('compare');
            }}
            className="text-[0.95rem] font-medium text-muted no-underline transition-colors hover:text-fg"
          >
            Compare
          </a>
          <Link
            to="/docs"
            onClick={() => trackHomeCTAClick('docs', 'header')}
            className="text-[0.95rem] font-medium text-muted no-underline transition-colors hover:text-fg"
          >
            Docs
          </Link>
        </div>
        <button
          onClick={(e) => {
            e.preventDefault();
            trackDownloadClick('unknown', 'header');
            handleScrollTo('download');
          }}
          className="bg-accent text-accent-contrast px-6 py-2.5 rounded-lg font-semibold text-[0.95rem] transition-all hover:bg-accent/90"
        >
          Download
        </button>
      </div>
    </nav>
  );
};
