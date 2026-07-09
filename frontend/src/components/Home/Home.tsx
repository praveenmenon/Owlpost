import React, { useEffect } from 'react';
import { SEO } from '../SEO';
import { SOFTWARE_APPLICATION_JSONLD } from '../seoData';
import { Header } from './Header';
import { Hero } from './Hero';
import { LocalVsCloud } from './LocalVsCloud';
import { GrpcSidebarSection } from './GrpcSidebarSection';
import { AnimatedDemos } from './AnimatedDemos';
import { Comparison } from './Comparison';
import { ForTeams } from './ForTeams';
import { DesktopDownload } from './DesktopDownload';
import { Footer } from './Footer';
import './homeMarketingTheme.css';

export const Home: React.FC = () => {
  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    const el = document.getElementById(hash);
    if (el) {
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, []);

  return (
    <div className="home-page min-h-screen">
      <div className="home-page__content">
      <SEO
        title="Owlpost - Protobuf & gRPC API Client"
        description="Desktop app for testing Protobuf/gRPC APIs. Upload .proto files, build requests visually, and test your APIs in minutes—not hours."
        path="/home"
        structuredData={SOFTWARE_APPLICATION_JSONLD}
      />
      <Header />
      <main style={{ paddingTop: '0' }}>
        <Hero />
        <LocalVsCloud />
        <GrpcSidebarSection />
        <AnimatedDemos />
        <Comparison />
        <ForTeams />
        <DesktopDownload />
      </main>
      <Footer />
      </div>
    </div>
  );
};
