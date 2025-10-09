import React from 'react';

type FooterProps = {
  className?: string;
};

export const Footer: React.FC<FooterProps> = ({ className }) => {
  return (
    <footer className={`px-4 py-2 text-xs text-muted border-t border-border bg-bg ${className || ''}`}>
      DataHopper — Ready
    </footer>
  );
};


