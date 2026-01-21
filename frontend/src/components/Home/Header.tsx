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
      className="fixed top-0 left-0 right-0 z-[1000] border-b"
      style={{
        background: 'rgba(10, 10, 11, 0.85)',
        backdropFilter: 'blur(20px)',
        borderColor: '#27272a',
      }}
    >
      <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between">
        <Link to="/home" className="flex items-center gap-2.5 font-bold text-xl text-fg no-underline">
          <img
            src="/assets/datahopper_logo/datahopper_logo_32x32.png"
            alt="DataHopper"
            className="h-7 w-7"
          />
          DataHopper
        </Link>
        <div className="hidden md:flex items-center gap-9">
          <a
            href="#features"
            onClick={(e) => {
              e.preventDefault();
              handleScrollTo('features');
            }}
            className="text-[0.95rem] font-medium text-[#a1a1aa] no-underline transition-colors hover:text-fg"
          >
            Features
          </a>
          <a
            href="#how-it-works"
            onClick={(e) => {
              e.preventDefault();
              handleScrollTo('how-it-works');
            }}
            className="text-[0.95rem] font-medium text-[#a1a1aa] no-underline transition-colors hover:text-fg"
          >
            How It Works
          </a>
          <a
            href="#compare"
            onClick={(e) => {
              e.preventDefault();
              handleScrollTo('compare');
            }}
            className="text-[0.95rem] font-medium text-[#a1a1aa] no-underline transition-colors hover:text-fg"
          >
            Compare
          </a>
          <Link
            to="/docs"
            onClick={() => trackHomeCTAClick('docs', 'header')}
            className="text-[0.95rem] font-medium text-[#a1a1aa] no-underline transition-colors hover:text-fg"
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
          className="bg-[#22A7F2] text-white px-6 py-2.5 rounded-lg font-semibold text-[0.95rem] transition-all hover:bg-[#1a8ed4]"
        >
          Download
        </button>
      </div>
    </nav>
  );
};
