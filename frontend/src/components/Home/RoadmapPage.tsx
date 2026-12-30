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
        <h2 className="mb-3 text-lg font-semibold">Now</h2>
        <ul className="space-y-3 text-base">
          <li>• Local disk workspace in ~/OwlPost (folder-per-collection files)</li>
          <li>• File → Open a proto folder so a collection compiles .proto files already on disk</li>
          <li>• MCP: AI agents list and run saved requests from the local workspace</li>
          <li>• Portable gRPC fixtures (beta): owlpost validate and owlpost run</li>
        </ul>
        <h2 className="mb-3 mt-10 text-lg font-semibold">Later (2027)</h2>
        <ul className="space-y-3 text-base">
          <li>• Import from other API clients (unreleased)</li>
          <li>• Server reflection</li>
          <li>• Collections stored in a Git repository</li>
          <li>• Keyboard shortcuts palette and quick actions</li>
        </ul>
        <p className="mt-10 text-base text-muted">
          There is no shared cloud workspace, organization console, or role-based access on this roadmap.
        </p>
      </main>
      <Footer />
    </div>
  );
};
