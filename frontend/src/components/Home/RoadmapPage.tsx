import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';

export const RoadmapPage: React.FC = () => {
  useEffect(() => {
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { window.scrollTo(0, 0); }
  }, []);
  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="border-b border-border bg-bg">
        <div className="mx-auto max-w-7xl px-6 py-4 flex items-center justify-between">
          <Link to="/home" className="flex items-center gap-2">
            <img src="/assets/datahopper_logo/datahopper_logo_32x32.png" alt="DataHopper" className="h-7 w-7" />
            <span className="text-lg font-semibold">DataHopper</span>
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-12">
        <h1 className="text-3xl md:text-5xl font-bold mb-3">Roadmap</h1>
        <p className="text-base md:text-lg text-muted mb-8">What's coming next.</p>
        <ul className="space-y-3 text-base">
          <li>• Collaboration and shared collections</li>
          <li>• Export projects and environments</li>
          <li>• Role-based access and organization workspaces</li>
          <li>• Keyboard shortcuts palette and quick actions</li>
        </ul>
      </main>
    </div>
  );
};