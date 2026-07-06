import React from 'react';
import { SEO } from '../SEO';
import { Footer } from './Footer';

export const DemoPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-bg text-fg flex flex-col">
      {/* Stub placeholder content — keep out of the index until it's a real walkthrough. */}
      <SEO title="Demo - Owlpost" description="See Owlpost in action." path="/demo" noindex />
      <div className="mx-auto max-w-5xl px-6 py-14 flex-1">
        <h1 className="text-2xl font-bold mb-2">Demo</h1>
        <p className="text-sm text-muted mb-6">This is a stub demo route. Replace with an embedded walkthrough or video.</p>
        <div className="rounded-xl border border-border p-6 bg-card">
          <div className="w-full aspect-[16/9] rounded-lg border border-border grid place-items-center text-muted">
            Demo Placeholder
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );
};


