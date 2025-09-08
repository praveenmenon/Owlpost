import React from 'react';
import { Header } from './Header';
import { Hero } from './Hero';
import { Features } from './Features';
import { Demo } from './Demo';
import { Comparison } from './Comparison';
import { Roadmap } from './Roadmap';
import { Footer } from './Footer';

export const Home: React.FC = () => {
  return (
    <div className="min-h-screen bg-bg text-fg">
      <Header />
      <main>
        <Hero />
        <Features />
        <Demo />
        <Comparison />
        <Roadmap />
      </main>
      <Footer />
    </div>
  );
};


