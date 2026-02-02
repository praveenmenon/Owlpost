import React from 'react';
import { CannyWidget } from './ContactPage/CannyWidget';
import type { CannyTabType, UseCannyPageResult } from './useCannyPage';
import { cn } from '../../lib/cn';

export interface CannyFeedbackSectionProps extends UseCannyPageResult {
  /** Class for the widget wrapper div (e.g. bg-canny-embed-bg or bg-bg). Default: bg-canny-embed-bg */
  widgetWrapperClassName?: string;
}

const DEFAULT_TABS: Array<{ id: CannyTabType; label: string }> = [];

export const CannyFeedbackSection: React.FC<CannyFeedbackSectionProps> = ({
  loading,
  ssoToken,
  widgetTheme,
  activeTab,
  handleTabChange,
  boardToken,
  tabs = DEFAULT_TABS,
  widgetWrapperClassName = 'bg-canny-embed-bg',
}) => (
  <>
    <div className="mb-6 flex flex-wrap gap-2 border-b border-border">
      {(tabs ?? DEFAULT_TABS).map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => handleTabChange?.(tab.id)}
          className={cn(
            'px-4 py-2 text-sm font-medium rounded-t-md transition-colors focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none',
            activeTab === tab.id
              ? 'bg-card text-fg border-b-2 border-accent'
              : 'text-muted hover:text-fg hover:bg-card/50'
          )}
          aria-selected={activeTab === tab.id}
          role="tab"
        >
          {tab.label}
        </button>
      ))}
    </div>

    <div className="card p-0 overflow-hidden min-h-[600px]">
      {loading ? (
        <div className="flex items-center justify-center min-h-[600px]">
          <div className="text-center">
            <div
              className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto mb-4"
              aria-hidden
            />
            <p className="text-muted">Loading feedback board...</p>
          </div>
        </div>
      ) : boardToken ? (
        <div className={cn('pt-6', widgetWrapperClassName)}>
          <CannyWidget
            boardToken={boardToken}
            theme={widgetTheme}
            ssoToken={ssoToken}
          />
        </div>
      ) : (
        <div className="flex items-center justify-center min-h-[600px] p-8">
          <div className="text-center">
            <p className="text-muted mb-4">
              Feedback board is not configured. Please contact support.
            </p>
          </div>
        </div>
      )}
    </div>
  </>
);
