import React from 'react';
import { cn } from '../lib/cn';

interface PanelChromeProps {
  children: React.ReactNode;
  className?: string;
}

function PanelChromeRoot({ children, className }: PanelChromeProps) {
  return (
    <div className={cn('flex flex-col h-full min-h-0 overflow-hidden', className)}>
      {children}
    </div>
  );
}

function TitleBar({ children, className }: PanelChromeProps) {
  return <div className={cn('dh-panel-title-bar', className)}>{children}</div>;
}

function Toolbar({ children, className }: PanelChromeProps) {
  return <div className={cn('dh-panel-toolbar', className)}>{children}</div>;
}

function Body({ children, className }: PanelChromeProps) {
  return (
    <div className={cn('flex-1 min-h-0 overflow-hidden', className)}>
      {children}
    </div>
  );
}

export const PanelChrome = Object.assign(PanelChromeRoot, {
  TitleBar,
  Toolbar,
  Body,
});
