import { loginViaBackend, signupViaBackend } from '../lib/auth';

export function DesktopHome() {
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


