import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ProtoDependencyCheck, ProtoDependencyIssue } from '../lib/types';
import { getProtoIssueAriaLabel, getProtoIssueSummary } from '../lib/protoIssueUtils';
import { RichTooltip } from './Tooltip';
import { cn } from '../lib/cn';

type ProtoDependencyWarningProps = {
  check?: ProtoDependencyCheck;
  issue?: ProtoDependencyIssue;
  interactive?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  tooltipPosition?: 'top' | 'bottom' | 'left' | 'right';
  size?: 'sm' | 'md';
  className?: string;
};

function ProtoIssueTooltipContent({
  title,
  lines,
  actionHint,
}: {
  title: string;
  lines: string[];
  actionHint?: string;
}) {
  return (
    <div className="max-w-[240px]">
      <div className="font-medium text-fg">{title}</div>
      {lines.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-muted list-none p-0 m-0">
          {lines.map((line) => (
            <li key={line} className="wrap-break-word">
              {line}
            </li>
          ))}
        </ul>
      )}
      {actionHint && (
        <div className="mt-2 text-muted border-t border-border pt-2">{actionHint}</div>
      )}
    </div>
  );
}

export function ProtoDependencyWarning({
  check,
  issue,
  interactive = false,
  onClick,
  tooltipPosition = interactive ? 'right' : 'bottom',
  size = interactive ? 'md' : 'sm',
  className,
}: ProtoDependencyWarningProps) {
  const summary = getProtoIssueSummary({ check, issue, interactive });
  const ariaLabel = getProtoIssueAriaLabel(summary);
  const iconSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';

  const icon = (
    <AlertTriangle className={cn(iconSize, 'text-warning')} aria-hidden="true" />
  );

  const tooltipContent = (
    <ProtoIssueTooltipContent
      title={summary.title}
      lines={summary.lines}
      actionHint={summary.actionHint}
    />
  );

  if (interactive) {
    return (
      <RichTooltip content={tooltipContent} position={tooltipPosition}>
        <button
          type="button"
          onClick={onClick}
          className={cn(
            'shrink-0 p-0.5 rounded-sm hover:bg-warning/15 focus:outline-hidden focus:ring-2 focus:ring-warning/40',
            className,
          )}
          aria-label={ariaLabel}
        >
          {icon}
        </button>
      </RichTooltip>
    );
  }

  return (
    <RichTooltip content={tooltipContent} position={tooltipPosition}>
      <span
        className={cn('inline-flex align-middle text-warning', className)}
        aria-label={ariaLabel}
        role="img"
      >
        {icon}
      </span>
    </RichTooltip>
  );
}
