import React from 'react';
import { Header } from './Header';
import { Hero } from './Hero';
import { ValueProps } from './ValueProps';
import { Features } from './Features';
import { HowItWorks } from './HowItWorks';
import { Comparison } from './Comparison';
import { UseCases } from './UseCases';
import { DesktopDownload } from './DesktopDownload';
import { Footer } from './Footer';

export const Home: React.FC = () => {
  return (
    <div className="min-h-screen" style={{ background: '#0a0a0b', color: '#fafafa' }}>
      <Header />
      <main style={{ paddingTop: '0' }}>
        <Hero />
        <ValueProps />
        <Features />
        <HowItWorks />
        <Comparison />
        <UseCases />
        <DesktopDownload />
      </main>
      <Footer />
    </div>
  );
};
