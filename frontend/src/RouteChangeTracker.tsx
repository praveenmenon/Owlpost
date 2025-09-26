import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { trackPageView } from './analytics';

/**
 * RouteChangeTracker component for tracking SPA route changes in GA4
 * This component should be mounted inside the Router to track all route changes
 */
export const RouteChangeTracker: React.FC = () => {
  const location = useLocation();

  useEffect(() => {
    // Track page view when route changes
    trackPageView(location.pathname + location.search, document.title);
  }, [location]);

  // This component doesn't render anything
  return null;
};
