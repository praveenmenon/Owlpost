import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/cn';

interface TooltipProps {
  content: string;
  children: React.ReactElement;
  position?: 'top' | 'bottom' | 'left' | 'right';
  /** Applied to the hover trigger wrapper (e.g. `w-full flex` for grid action buttons). */
  triggerClassName?: string;
  /** When true, the tooltip never shows (e.g. while a related menu is open). */
  disabled?: boolean;
}

/** Shared positioning hook for tooltips */
function useTooltipPosition(
  isVisible: boolean,
  triggerRef: React.RefObject<HTMLDivElement>,
  tooltipRef: React.RefObject<HTMLDivElement>,
  position: 'top' | 'bottom' | 'left' | 'right'
) {
  const [tooltipPosition, setTooltipPosition] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!isVisible) {
      setTooltipPosition(null);
      return;
    }

    const updatePosition = () => {
      const trigger = triggerRef.current;
      const tooltip = tooltipRef.current;
      if (!trigger || !tooltip) return;

      const triggerRect = trigger.getBoundingClientRect();
      const tooltipRect = tooltip.getBoundingClientRect();
      const gap = 8;

      let top = 0;
      let left = 0;

      switch (position) {
        case 'top':
          top = triggerRect.top - tooltipRect.height - gap;
          left = triggerRect.left + triggerRect.width / 2 - tooltipRect.width / 2;
          break;
        case 'bottom':
          top = triggerRect.bottom + gap;
          left = triggerRect.left + triggerRect.width / 2 - tooltipRect.width / 2;
          break;
        case 'left':
          top = triggerRect.top + triggerRect.height / 2 - tooltipRect.height / 2;
          left = triggerRect.left - tooltipRect.width - gap;
          break;
        case 'right':
          top = triggerRect.top + triggerRect.height / 2 - tooltipRect.height / 2;
          left = triggerRect.right + gap;
          break;
      }

      // Keep tooltip within viewport
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      if (left < 8) left = 8;
      if (left + tooltipRect.width > viewportWidth - 8) {
        left = viewportWidth - tooltipRect.width - 8;
      }
      if (top < 8) top = 8;
      if (top + tooltipRect.height > viewportHeight - 8) {
        top = viewportHeight - tooltipRect.height - 8;
      }

      setTooltipPosition({ top, left });
    };

    updatePosition();
    const rafId = requestAnimationFrame(updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [isVisible, position]);

  return tooltipPosition;
}

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  position = 'bottom',
  triggerClassName,
  disabled = false,
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const show = isVisible && !disabled;
  const tooltipPosition = useTooltipPosition(show, triggerRef, tooltipRef, position);

  useEffect(() => {
    if (disabled) setIsVisible(false);
  }, [disabled]);

  const tooltipNode = show ? (
    <div
      ref={tooltipRef}
      className="fixed z-100 px-2 py-1 text-xs font-medium text-fg bg-card border border-border rounded-md shadow-lg pointer-events-none whitespace-nowrap portal-surface"
      style={{
        top: `${tooltipPosition?.top ?? 0}px`,
        left: `${tooltipPosition?.left ?? 0}px`,
        visibility: tooltipPosition ? 'visible' : 'hidden',
      }}
      role="tooltip"
    >
      {content}
    </div>
  ) : null;

  return (
    <>
      <div
        ref={triggerRef}
        onMouseEnter={() => {
          if (!disabled) setIsVisible(true);
        }}
        onMouseLeave={() => setIsVisible(false)}
        className={cn('inline-flex', triggerClassName)}
      >
        {children}
      </div>
      {tooltipNode && createPortal(tooltipNode, document.body)}
    </>
  );
};

/** RichTooltip — accepts JSX content instead of a plain string */
interface RichTooltipProps {
  content: React.ReactNode;
  children: React.ReactElement;
  position?: 'top' | 'bottom' | 'left' | 'right';
  /** When true, use compact styling (no minWidth, small padding) for short content like shortcut hints */
  compact?: boolean;
  /** Applied to the hover trigger wrapper (e.g. `w-full flex` for grid action buttons). */
  triggerClassName?: string;
}

export const RichTooltip: React.FC<RichTooltipProps> = ({
  content,
  children,
  position = 'bottom',
  compact = false,
  triggerClassName,
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const tooltipPosition = useTooltipPosition(isVisible, triggerRef, tooltipRef, position);

  const tooltipNode = isVisible ? (
    <div
      ref={tooltipRef}
      className={cn(
        'fixed z-100 text-xs font-medium text-fg bg-card border border-border shadow-lg pointer-events-none portal-surface',
        compact
          ? 'px-2 py-1 rounded-md whitespace-nowrap'
          : 'p-3 rounded-lg',
      )}
      style={{
        top: `${tooltipPosition?.top ?? 0}px`,
        left: `${tooltipPosition?.left ?? 0}px`,
        visibility: tooltipPosition ? 'visible' : 'hidden',
        ...(compact ? {} : { minWidth: '220px' }),
      }}
      role="tooltip"
    >
      {content}
    </div>
  ) : null;

  return (
    <>
      <div
        ref={triggerRef}
        onMouseEnter={() => setIsVisible(true)}
        onMouseLeave={() => setIsVisible(false)}
        className={cn('inline-flex', triggerClassName)}
      >
        {children}
      </div>
      {tooltipNode && createPortal(tooltipNode, document.body)}
    </>
  );
};
