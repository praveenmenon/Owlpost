import { useEffect } from 'react';

let lockCount = 0;
let savedBodyOverflow: string | null = null;
let savedHtmlOverflow: string | null = null;
let savedBodyPaddingRight: string | null = null;

function lock(reason: string) {
  lockCount += 1;
  if (lockCount !== 1) {
    return;
  }

  const body = document.body;
  const html = document.documentElement;

  // Helpful for debugging in DevTools; the latest reason wins.
  body.dataset.dhScrollLock = reason;

  savedBodyOverflow = body.style.overflow;
  savedHtmlOverflow = html.style.overflow;
  savedBodyPaddingRight = body.style.paddingRight;

  // Compensate for scrollbar disappearance to avoid layout shift.
  const scrollBarWidth = window.innerWidth - html.clientWidth;
  if (scrollBarWidth > 0) {
    body.style.paddingRight = `${scrollBarWidth}px`;
  }

  html.style.overflow = 'hidden';
  body.style.overflow = 'hidden';
}

function unlock(reason: string) {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount !== 0) {
    return;
  }

  const body = document.body;
  const html = document.documentElement;

  body.style.overflow = savedBodyOverflow ?? '';
  html.style.overflow = savedHtmlOverflow ?? '';
  body.style.paddingRight = savedBodyPaddingRight ?? '';

  // Clear marker when fully unlocked.
  if (body.dataset.dhScrollLock === reason) {
    delete body.dataset.dhScrollLock;
  }

  savedBodyOverflow = null;
  savedHtmlOverflow = null;
  savedBodyPaddingRight = null;
}

export function useScrollLock(isLocked: boolean, reason: string) {
  useEffect(() => {
    if (!isLocked) return;
    lock(reason);
    return () => unlock(reason);
  }, [isLocked, reason]);
}

