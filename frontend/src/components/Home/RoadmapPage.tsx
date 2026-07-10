import React, { useEffect } from 'react';
import { SEO } from '../SEO';
import { Footer } from './Footer';
import { Header } from './Header';
import './homeMarketingTheme.css';

export const RoadmapPage: React.FC = () => {
  useEffect(() => {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);

  return (
    <div className="home-page min-h-screen">
      <SEO
        title="Product Roadmap - Owlpost"
        description="See what's shipped and what's coming next for Owlpost, the desktop Protobuf/gRPC API client."
        path="/roadmap"
      />
      <Header />
      <main className="mx-auto max-w-[1200px] px-8 py-12 pt-[112px]">
        <h1 className="mkt-page-title mb-3">Roadmap</h1>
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
