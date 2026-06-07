import React from 'react';
import {
  ConfirmDialog,
  type ConfirmDialogFocusTarget,
  type ConfirmDialogVariant,
} from './ConfirmDialog';

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmDialogVariant;
  focusTarget?: ConfirmDialogFocusTarget;
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmDialogContext = React.createContext<ConfirmFn | null>(null);

export const ConfirmDialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const resolverRef = React.useRef<((confirmed: boolean) => void) | null>(null);
  const [active, setActive] = React.useState<ConfirmOptions | null>(null);

  const close = React.useCallback((confirmed: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setActive(null);
    if (resolve) resolve(confirmed);
  }, []);

  React.useEffect(() => {
    return () => {
      const resolve = resolverRef.current;
      resolverRef.current = null;
      if (resolve) resolve(false);
    };
  }, []);

  const confirm = React.useCallback<ConfirmFn>((options) => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    setActive(options);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  return (
    <ConfirmDialogContext.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={!!active}
        title={active?.title || ''}
        description={active?.description}
        confirmLabel={active?.confirmLabel}
        cancelLabel={active?.cancelLabel}
        variant={active?.variant}
        focusTarget={active?.focusTarget}
        onCancel={() => close(false)}
        onConfirm={() => close(true)}
      />
    </ConfirmDialogContext.Provider>
  );
};

export function useConfirm(): ConfirmFn {
  const ctx = React.useContext(ConfirmDialogContext);
  if (!ctx) {
    throw new Error('useConfirm must be used within ConfirmDialogProvider');
  }
  return ctx;
}

