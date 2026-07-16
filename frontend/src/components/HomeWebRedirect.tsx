import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';

/** Web-only redirect from legacy `/home` to `/`, preserving search and hash. */
export function HomeWebRedirect() {
  const location = useLocation();
  return (
    <Navigate
      to={{ pathname: '/', search: location.search, hash: location.hash }}
      replace
    />
  );
}
