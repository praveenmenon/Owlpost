import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { useToolbarPortalTarget } from './useToolbarPortalTarget';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({
  showMount,
  portalRef,
}: {
  showMount: boolean;
  portalRef: React.RefObject<HTMLDivElement | null>;
}) {
  const target = useToolbarPortalTarget(portalRef);
  return (
    <>
      {showMount ? <div ref={portalRef} data-testid="mount" /> : null}
      <span data-testid="target">{target ? 'set' : 'unset'}</span>
    </>
  );
}

describe('useToolbarPortalTarget', () => {
  let container: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('updates when ref.current becomes available after the mount node appears', () => {
    const portalRef = React.createRef<HTMLDivElement>();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root.render(<Harness showMount={false} portalRef={portalRef} />);
    });
    expect(container.querySelector('[data-testid="target"]')?.textContent).toBe('unset');

    act(() => {
      root.render(<Harness showMount={true} portalRef={portalRef} />);
    });
    expect(container.querySelector('[data-testid="mount"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="target"]')?.textContent).toBe('set');
    expect(portalRef.current).toBeInstanceOf(HTMLDivElement);
  });

  it('clears the target when the mount node is removed', () => {
    const portalRef = React.createRef<HTMLDivElement>();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root.render(<Harness showMount={true} portalRef={portalRef} />);
    });
    expect(container.querySelector('[data-testid="target"]')?.textContent).toBe('set');

    act(() => {
      root.render(<Harness showMount={false} portalRef={portalRef} />);
    });
    expect(container.querySelector('[data-testid="target"]')?.textContent).toBe('unset');
  });
});
