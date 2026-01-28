import React from 'react';
import { Link } from 'react-router-dom';

export const Footer: React.FC = () => {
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
            <Link to="/docs" className="text-[#71717a] no-underline text-[0.9rem] transition-colors hover:text-fg">
              Documentation
            </Link>
            <Link to="/privacy" className="text-[#71717a] no-underline text-[0.9rem] transition-colors hover:text-fg">
              Privacy
            </Link>
            <Link to="/terms" className="text-[#71717a] no-underline text-[0.9rem] transition-colors hover:text-fg">
              Terms
            </Link>
            <Link to="/contact" className="text-[#71717a] no-underline text-[0.9rem] transition-colors hover:text-fg">
              Contact
            </Link>
          </div>
        </div>
        <div className="text-[#71717a] text-[0.85rem]">
          Built for developers, by developers.
        </div>
      </div>
    </footer>
  );
};
