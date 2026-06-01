import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '../lib/cn';
import { useScrollLock } from '../lib/useScrollLock';

export type ConfirmDialogVariant = 'default' | 'warning' | 'danger';
export type ConfirmDialogFocusTarget = 'confirm' | 'cancel';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmDialogVariant;
  focusTarget?: ConfirmDialogFocusTarget;
  confirmButtonId?: string;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}

const isInteractiveElement = (el: EventTarget | null): boolean => {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
};

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'default',
  focusTarget,
  confirmButtonId,
  onConfirm,
  onCancel,
  children,
}) => {
  useScrollLock(open, 'ConfirmDialog');

  const titleId = React.useId();
  const descriptionId = React.useId();
  const cancelRef = React.useRef<HTMLButtonElement | null>(null);
  const confirmRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const preferred: ConfirmDialogFocusTarget =
      focusTarget ?? (variant === 'danger' ? 'cancel' : 'confirm');
    const target = preferred === 'confirm' ? confirmRef.current : cancelRef.current;
    if (!target) return;
    const raf = window.requestAnimationFrame(() => target.focus());
    return () => window.cancelAnimationFrame(raf);
  }, [open, focusTarget, variant]);

  if (!open) return null;

  const confirmClass =
    variant === 'danger'
      ? 'bg-danger text-white hover:opacity-95'
      : variant === 'warning'
        ? 'bg-warning text-white hover:opacity-95'
        : 'bg-accent text-accent-contrast hover:bg-accent/90';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop-blur backdrop-blur-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onCancel();
          return;
        }
        if (e.key === 'Enter' && !isInteractiveElement(e.target)) {
          e.preventDefault();
          e.stopPropagation();
          onConfirm();
        }
      }}
    >
      <div
        className="bg-card rounded-lg shadow-lg w-[560px] p-panel border border-border"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
      >
        <div className="flex items-start gap-2 mb-2">
          {variant !== 'default' && (
            <AlertTriangle
              className={cn(
                'h-4 w-4 mt-[2px] shrink-0',
                variant === 'danger' ? 'text-danger-fg' : 'text-warning-fg',
              )}
            />
          )}
          <h3 id={titleId} className="text-base font-semibold text-fg">
            {title}
          </h3>
        </div>
        {description && (
          <p id={descriptionId} className="text-sm text-muted mb-4">
            {description}
          </p>
        )}
        {children ? <div className="mb-4">{children}</div> : null}
        <div className="flex justify-end gap-2">
          <button
            ref={cancelRef}
            className="px-panel py-row rounded border text-sm text-fg hover:bg-accent/10"
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            id={confirmButtonId}
            ref={confirmRef}
            className={cn('px-panel py-row rounded text-sm font-medium', confirmClass)}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

