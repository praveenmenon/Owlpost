import React from 'react';

type FooterProps = {
  className?: string;
};

export const Footer: React.FC<FooterProps> = ({ className }) => {
  const version = import.meta.env.VITE_APP_VERSION;
  
  return (
    <footer className={`px-panel py-row text-xs text-muted border-t border-border bg-bg flex items-center justify-between ${className || ''}`}>
      <span>Owlpost — Ready</span>
      {version && <span>v{version}</span>}
    </footer>
  );
};


