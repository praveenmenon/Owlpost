import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import clsx from 'clsx';

interface CollapseButtonProps {
  isCollapsed: boolean;
  onClick: () => void;
  childCount?: number;
  className?: string;
}

export const CollapseButton: React.FC<CollapseButtonProps> = ({
  isCollapsed,
  onClick,
  childCount,
  className
}) => {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      className={clsx(
        'inline-flex items-center justify-center w-4 h-4 mr-1 rounded text-muted hover:text-fg hover:bg-json-row-hover transition-colors',
        className
      )}
      aria-label={isCollapsed ? 'Expand' : 'Collapse'}
    >
      {isCollapsed ? (
        <ChevronRight className="h-3 w-3" />
      ) : (
        <ChevronDown className="h-3 w-3" />
      )}
    </button>
  );
};
