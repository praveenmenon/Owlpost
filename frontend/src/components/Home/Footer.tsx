import React from 'react';
import { Link } from 'react-router-dom';

export const Footer: React.FC = () => {
  return (
    <footer className="bg-bg text-fg border-t border-border">
      <div className="mx-auto max-w-7xl px-6 py-8 grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
        <Link to="/docs" className="text-muted hover:text-fg">Docs</Link>
        <a href="https://github.com/praveenmenon/Datahopper" target="_blank" rel="noreferrer" className="text-muted hover:text-fg">GitHub</a>
        <Link to="/privacy" className="text-muted hover:text-fg">Privacy</Link>
        <Link to="/terms" className="text-muted hover:text-fg">Terms</Link>
        <a href="#" className="text-muted hover:text-fg">Contact</a>
        <div className="col-span-full text-xs text-muted">Built by developers, for developers.</div>
      </div>
    </footer>
  );
};