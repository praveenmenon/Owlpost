import React from 'react';
import { Search, Copy, Check, ChevronUp, ChevronDown, Type, Calendar, Maximize2, Minimize2 } from 'lucide-react';
import clsx from 'clsx';

interface ResponseToolbarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  /** When false, hide the Types control (no proto schema). Default true. */
  canToggleTypes?: boolean;
  showTypes: boolean;
  onToggleTypes: () => void;
  formatDates: boolean;
  onToggleFormatDates: () => void;
  onToggleExpandCollapse: () => void;
  isAllExpanded: boolean;
  onCopy: () => void;
  copied?: boolean;
  matchCount?: number;
  currentMatchIndex?: number;
  onNextMatch?: () => void;
  onPrevMatch?: () => void;
  /** When true, only render search + match nav; action buttons are rendered elsewhere (e.g. panel header) */
  hideActionButtons?: boolean;
}

export const ResponseToolbar: React.FC<ResponseToolbarProps> = ({
  searchQuery,
  onSearchChange,
  canToggleTypes = true,
  showTypes,
  onToggleTypes,
  formatDates,
  onToggleFormatDates,
  onToggleExpandCollapse,
  isAllExpanded,
  onCopy,
  copied = false,
  matchCount = 0,
  currentMatchIndex = -1,
  onNextMatch,
  onPrevMatch,
  hideActionButtons = false,
}) => {
  const hasMatches = matchCount > 0;

  return (
    <div className="flex items-center gap-2 px-3 py-2 bg-card border-b border-border">
      {/* Left: Search + Match Navigation */}
      <div className={clsx('relative', hideActionButtons ? 'flex-1 max-w-sm' : 'flex-1 max-w-xs')}>
        <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search response..."
          className="w-full pl-8 pr-2 py-1.5 text-xs bg-card border border-border rounded-sm focus:outline-hidden focus:ring-2 focus:ring-accent/50 focus:border-accent"
        />
        {hasMatches && (
          <div className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted">
            {currentMatchIndex + 1} of {matchCount}
          </div>
        )}
      </div>

      {hasMatches && onNextMatch && onPrevMatch && (
        <>
          <button
            type="button"
            onClick={onPrevMatch}
            className="p-1.5 text-muted hover:text-fg hover:bg-json-row-hover rounded-sm transition-colors"
            aria-label="Previous match"
            title="Previous match (↑)"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onNextMatch}
            className="p-1.5 text-muted hover:text-fg hover:bg-json-row-hover rounded-sm transition-colors"
            aria-label="Next match"
            title="Next match (↓)"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </>
      )}

      {/* Right: Collapse All, Copy, Types, Format dates (hidden when rendered in panel header) */}
      {!hideActionButtons && (
        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={onToggleExpandCollapse}
            className="px-2 py-1.5 text-xs border border-border rounded-sm text-muted hover:text-fg hover:bg-json-row-hover transition-colors flex items-center gap-1.5"
            title={isAllExpanded ? 'Collapse all' : 'Expand all'}
          >
            {isAllExpanded ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                Collapse All
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                Expand All
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onCopy}
            className={clsx(
              'px-2 py-1.5 text-xs border rounded-sm transition-colors flex items-center gap-1.5',
              copied
                ? 'bg-accent/15 border-accent/30 text-accent'
                : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
            )}
            title={copied ? 'Copied!' : 'Copy entire response'}
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Copied!
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy
              </>
            )}
          </button>

          {canToggleTypes && (
            <button
              type="button"
              onClick={onToggleTypes}
              className={clsx(
                'px-2 py-1.5 text-xs border rounded-sm transition-colors flex items-center gap-1.5',
                showTypes
                  ? 'bg-accent/15 border-accent/30 text-accent'
                  : 'bg-transparent border-border text-muted hover:text-fg hover:bg-json-row-hover'
              )}
              title="Toggle type hints"
            >
              <Type className="h-3.5 w-3.5" />
              Types
            </button>
          )}

          <button
            type="button"
            onClick={onToggleFormatDates}
            className={clsx(
              'px-2 py-1.5 text-xs border rounded-sm transition-colors flex items-center gap-1.5',
              formatDates
                ? 'bg-accent/15 border-accent/30 text-accent'
                : 'bg-transparent border-border text-muted hover:text-fg hover:bg-json-row-hover'
            )}
            title="Toggle formatted timestamps"
          >
            <Calendar className="h-3.5 w-3.5" />
            ⏰
          </button>
        </div>
      )}
    </div>
  );
};
