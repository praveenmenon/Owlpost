import { useEffect, useRef, type FC } from 'react';
import { useLocation } from 'react-router-dom';
import { trackPageView } from './analytics';
import { scrollToPageTop } from './lib/scrollRestoration';

/**
 * RouteChangeTracker component for tracking SPA route changes in GA4
 * and restoring scroll position when navigating to a new page.
 */
export const RouteChangeTracker: FC = () => {
  const location = useLocation();
  const prevPathname = useRef(location.pathname);
  const prevHash = useRef(location.hash);

  useEffect(() => {
    trackPageView(location.pathname + location.search + location.hash, document.title);
  }, [location]);

  useEffect(() => {
    const pathnameChanged = prevPathname.current !== location.pathname;
    const hashOnlyChange =
      !pathnameChanged &&
      prevHash.current !== location.hash &&
      Boolean(location.hash);

    prevPathname.current = location.pathname;
    prevHash.current = location.hash;

    if (hashOnlyChange) return;
    if (!pathnameChanged) return;
    scrollToPageTop();
  }, [location.pathname, location.hash]);

  return null;
};
