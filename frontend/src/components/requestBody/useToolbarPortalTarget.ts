import React from 'react';

/** Resolve portal mount node after commit; avoids reading ref.current during render. */
export function useToolbarPortalTarget(
  toolbarPortalRef?: React.RefObject<HTMLElement | null>,
): HTMLElement | null {
  const [portalTarget, setPortalTarget] = React.useState<HTMLElement | null>(null);

  React.useLayoutEffect(() => {
    const next = toolbarPortalRef?.current ?? null;
    setPortalTarget((prev) => (prev === next ? prev : next));
  }, [toolbarPortalRef]);

  return portalTarget;
}
