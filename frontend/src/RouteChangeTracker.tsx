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

  useEffect(() => {
    trackPageView(location.pathname + location.search, document.title);
  }, [location]);

  useEffect(() => {
    if (prevPathname.current === location.pathname) return;
    prevPathname.current = location.pathname;
    scrollToPageTop();
  }, [location.pathname]);

  return null;
};
