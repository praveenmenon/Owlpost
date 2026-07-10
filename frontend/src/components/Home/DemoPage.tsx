import React from 'react';
import { SEO } from '../SEO';
import { Footer } from './Footer';
import { Header } from './Header';
import './homeMarketingTheme.css';

export const DemoPage: React.FC = () => {
  return (
    <div className="home-page min-h-screen flex flex-col">
      <SEO title="Demo - Owlpost" description="See Owlpost in action." path="/demo" noindex />
      <Header />
      <div className="mx-auto max-w-5xl px-6 py-14 pt-[112px] flex-1">
        <h1 className="mkt-page-title mb-2">Demo</h1>
        <p className="text-sm text-muted mb-6">
          This is a stub demo route. Replace with an embedded walkthrough or video.
        </p>
        <div className="card p-6">
          <div className="w-full aspect-[16/9] rounded-lg border border-border grid place-items-center text-muted">
            Demo Placeholder
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );
};
