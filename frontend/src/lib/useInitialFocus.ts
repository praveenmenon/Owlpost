import { useEffect, useRef, type RefObject } from 'react';

/**
 * Focus `ref` once when `ready` becomes true (after two animation frames).
 * Resets when `ready` goes false so a later ready cycle can focus again.
 */
export function useInitialFocus(
  ref: RefObject<HTMLElement | null>,
  ready: boolean,
): void {
  const focusedOnce = useRef(false);

  useEffect(() => {
    if (!ready) {
      focusedOnce.current = false;
      return;
    }
    if (focusedOnce.current) return;
    let cancelled = false;
    const id = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (cancelled) return;
        ref.current?.focus({ preventScroll: true });
        focusedOnce.current = true;
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(id);
    };
  }, [ready, ref]);
}
