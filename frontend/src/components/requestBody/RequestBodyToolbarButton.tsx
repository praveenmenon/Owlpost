import React from 'react';
import { Tooltip } from '../Tooltip';
import { cn } from '../../lib/cn';

type RequestBodyToolbarButtonVariant = 'default' | 'active' | 'danger';

const variantClasses: Record<RequestBodyToolbarButtonVariant, string> = {
  default: 'bg-bg/20 border-border text-muted hover:text-fg',
  active: 'bg-accent/10 border-accent/30 text-accent',
  danger: 'bg-bg/20 border-border text-muted hover:text-danger-fg',
};

export const requestBodyToolbarButtonClass = (
  variant: RequestBodyToolbarButtonVariant = 'default',
  className?: string,
): string =>
  cn(
    'inline-flex items-center gap-1 whitespace-nowrap text-xs rounded-md border px-2 py-1.5 transition-colors',
    variantClasses[variant],
    className,
  );

type RequestBodyToolbarButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tooltip?: string;
  variant?: RequestBodyToolbarButtonVariant;
};

export const RequestBodyToolbarButton: React.FC<RequestBodyToolbarButtonProps> = ({
  tooltip,
  variant = 'default',
  className,
  children,
  ...buttonProps
}) => {
  const button = (
    <button
      type="button"
      {...buttonProps}
      className={requestBodyToolbarButtonClass(variant, className)}
    >
      {children}
    </button>
  );

  return tooltip ? <Tooltip content={tooltip}>{button}</Tooltip> : button;
};
