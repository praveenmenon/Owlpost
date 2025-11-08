import React from 'react';

type FooterProps = {
  className?: string;
};

export const Footer: React.FC<FooterProps> = ({ className }) => {
  const version = import.meta.env.VITE_APP_VERSION;
  
  return (
    <footer className={`px-4 py-2 text-xs text-muted border-t border-border bg-bg flex items-center justify-between ${className || ''}`}>
      <span>DataHopper — Ready</span>
      {version && <span>v{version}</span>}
    </footer>
  );
};


