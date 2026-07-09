import React from 'react';
import { cn } from '../../lib/cn';

/** macOS window chrome dots — shared across Home marketing mockups. */
export const MacTrafficLights: React.FC<{ className?: string }> = ({ className }) => (
  <div className={cn('flex gap-1.5', className)} aria-hidden="true">
    <span className="h-[11px] w-[11px] rounded-full bg-[#ff5f57]" />
    <span className="h-[11px] w-[11px] rounded-full bg-[#febc2e]" />
    <span className="h-[11px] w-[11px] rounded-full bg-[#28c840]" />
  </div>
);
