import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { SEO } from '../SEO';
import { LOGO_SRC, LOGO_SRCSET } from '../../lib/logo';
import { Footer } from './Footer';

export const RoadmapPage: React.FC = () => {
  useEffect(() => {
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { window.scrollTo(0, 0); }
  }, []);
  return (
    <div className="min-h-screen bg-[#0a0a0b] text-fg">
      <SEO
        title="Product Roadmap - Owlpost"
        description="See what's shipped and what's coming next for Owlpost, the desktop Protobuf/gRPC API client."
        path="/roadmap"
      />
      <header className="border-b border-border bg-[#0a0a0b]">
        <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between">
          <Link to="/home" aria-label="Owlpost" className="flex items-center font-bold text-xl text-fg no-underline">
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
      <main className="mx-auto max-w-[1200px] px-8 py-12">
        <h1 className="text-3xl md:text-5xl font-bold mb-3">Roadmap</h1>
        <p className="text-base md:text-lg text-muted mb-8">What's coming next.</p>
        <ul className="space-y-3 text-base">
          <li>• Collaboration and shared collections</li>
          <li>• Export projects and environments</li>
          <li>• Role-based access and organization workspaces</li>
          <li>• Keyboard shortcuts palette and quick actions</li>
        </ul>
      </main>
      <Footer />
    </div>
  );
};