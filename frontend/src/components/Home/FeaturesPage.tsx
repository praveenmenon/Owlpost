import React, { useEffect } from 'react';
import { SEO } from '../SEO';
import { Header } from './Header';
import { Features } from './Features';
import { Footer } from './Footer';
import './homeMarketingTheme.css';

export const FeaturesPage: React.FC = () => {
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
        title="Features - Owlpost"
        description="Everything you need for Protobuf: proto registry, schema-aware editor, response viewer, environments, MCP agents, and more."
        path="/features"
      />
      <Header />
      <main style={{ paddingTop: '100px' }}>
        <Features />
      </main>
      <Footer />
    </div>
  );
};
