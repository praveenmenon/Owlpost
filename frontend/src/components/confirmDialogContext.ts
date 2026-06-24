import React from 'react';
import type { ConfirmDialogFocusTarget, ConfirmDialogVariant } from './ConfirmDialog';

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmDialogVariant;
  focusTarget?: ConfirmDialogFocusTarget;
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

export const ConfirmDialogContext = React.createContext<ConfirmFn | null>(null);

export function useConfirm(): ConfirmFn {
  const ctx = React.useContext(ConfirmDialogContext);
  if (!ctx) {
    throw new Error('useConfirm must be used within ConfirmDialogProvider');
  }
  return ctx;
}
