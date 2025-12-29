import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { loginViaBackend, signupViaBackend } from '../lib/auth';

export function DesktopHome() {
  const location = useLocation();

  useEffect(() => {
    // #region agent log
    fetch('http://127.0.0.1:7242/ingest/a236fb0f-37d2-4289-acee-57e067810d07',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:'debug-session',runId:'support-nav-pre-fix',hypothesisId:'H3',location:'DesktopHome.tsx:mount',message:'DesktopHome mounted',data:{path:location.pathname,isDesktop:window.dh?.platform==='desktop'},timestamp:Date.now()})}).catch(()=>{});
    // #endregion agent log
  }, [location.pathname]);

  return (
    <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
      <div className="max-w-md w-full p-8 space-y-6 text-center">
        <div className="flex justify-center mb-6">
          <img 
            src="/assets/datahopper_logo/datahopper_logo_256x256.png" 
            alt="DataHopper" 
            className="h-24 w-24"
          />
        </div>
        
        <h1 className="text-3xl font-bold">Welcome to DataHopper</h1>
        <p className="text-muted text-lg">
          Protobuf API Client for Modern Development
        </p>
        
        <div className="pt-6 space-y-4">
          <button
            onClick={() => loginViaBackend('/app')}
            className="w-full px-6 py-3 bg-accent text-accent-contrast rounded-lg font-semibold hover:bg-accent/90 transition-colors"
          >
            Log In
          </button>
          
          <p className="text-sm text-muted">
            Don't have an account?{' '}
            <button
              onClick={() => signupViaBackend('/app')}
              className="text-accent hover:underline"
            >
              Sign Up
            </button>
          </p>
        </div>
        
        <div className="pt-4 text-xs text-muted">
          Secure authentication via Auth0
        </div>
      </div>
    </div>
  );
}


