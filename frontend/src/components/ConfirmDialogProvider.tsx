import React from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import {
  ConfirmDialogContext,
  type ConfirmFn,
  type ConfirmOptions,
} from './confirmDialogContext';

export type { ConfirmOptions } from './confirmDialogContext';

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
