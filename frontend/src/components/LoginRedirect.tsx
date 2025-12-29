import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { loginViaBackend } from '../lib/auth';

export default function LoginRedirect() {
  const { search } = useLocation();

  useEffect(() => {
    const params = new URLSearchParams(search);
    const returnTo = params.get('returnTo') || '/app';
    loginViaBackend(returnTo);
  }, [search]);

  return null; // Keep this invisible; no intermediate page
}
