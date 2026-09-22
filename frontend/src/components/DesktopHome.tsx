import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Package, FileEdit, RefreshCw, Code, LogIn, Lock } from 'lucide-react';
import { loginViaBackend, signupViaBackend } from '../lib/auth';
import { crossFetch } from '../platform/transport';
import { getApiBase } from '../lib/config';
import { LOGO_SRC, LOGO_SRCSET } from '../lib/logo';
import { cn } from '../lib/cn';
import { trackDesktopContinueAsGuest, trackDesktopLoginShown } from '../analytics';

const features = [
  {
    icon: Package,
    title: 'Proto Registry',
    description: 'Register once, use everywhere with auto-import resolution',
  },
  {
    icon: FileEdit,
    title: 'Visual Editor',
    description: 'Schema-aware editing with dynamic field alignment',
  },
  {
    icon: RefreshCw,
    title: 'Environments',
    description: 'Switch between dev, staging, prod with live variable preview',
  },
  {
    icon: Code,
    title: 'Response Decoding',
    description: 'Beautiful JSON views with syntax highlighting',
  },
];

export function DesktopHome() {
  const navigate = useNavigate();
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        if (cancelled) return;
        if (resp.ok) {
          const data = await resp.json() as { authenticated?: boolean };
          if (data?.authenticated) {
            navigate('/app', { replace: true });
            return;
          }
        }
      } catch {
        // Stay on sign-in; user can continue locally without an account.
      }
      if (!cancelled) setCheckingSession(false);
    })();
    return () => { cancelled = true; };
  }, [navigate]);

  useEffect(() => {
    if (checkingSession) return;
    trackDesktopLoginShown();
  }, [checkingSession]);

  const isMacDesktop = typeof window !== 'undefined' && window.dh?.platform === 'desktop' && window.dh?.os === 'darwin';

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto"></div>
          <p className="mt-4 text-muted">Loading…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-bg text-fg flex flex-col">
      <header
        className={cn(
          'dh-titlebar-drag border-b border-border bg-bg flex-shrink-0 h-[var(--header-h)]',
          isMacDesktop ? 'pl-36' : 'pl-6',
          'pr-6'
        )}
        aria-hidden
      />
      <div className="grid flex-1 min-h-0 grid-cols-1 md:grid-cols-[1.1fr_1fr]">
        {/* Left Panel - Features Showcase */}
        <div className="relative flex flex-col justify-center px-10 py-12 md:px-14 md:py-16 overflow-hidden bg-card">
          <div className="relative z-10">
            <h2 className="text-3xl md:text-4xl font-bold mb-4 leading-tight tracking-tight">
              Test <span className="text-accent">Protobuf APIs</span> Without the Hassle
            </h2>
            <p className="text-lg text-muted mb-12 leading-relaxed">
              Register your .proto files once, build requests visually, and start testing in minutes—not hours.
            </p>
            
            <ul className="flex flex-col gap-5 list-none">
              {features.map((feature, index) => {
                const Icon = feature.icon;
                return (
                  <li key={index} className="flex items-start gap-4">
                    <div className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 bg-accent/10 border border-accent/20">
                      <Icon
                        className="w-[22px] h-[22px] text-accent"
                        strokeWidth={1.75}
                      />
                    </div>
                    <div>
                      <h4 className="text-[0.95rem] font-semibold text-fg mb-1">
                        {feature.title}
                      </h4>
                      <p className="text-[0.875rem] text-muted leading-normal">
                        {feature.description}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        {/* Right Panel - Login Form */}
        <div className="flex items-center justify-center bg-bg px-10 py-12 md:px-14 md:py-16 overflow-y-auto">
          <div className="w-full max-w-[340px] text-center">
            {/* Logo Icon */}
            <img
              src={LOGO_SRC}
              srcSet={LOGO_SRCSET}
              sizes="64px"
              alt="Owlpost"
              className="mx-auto mb-7 h-16 w-16"
            />

            {/* Title & Subtitle */}
            <h1 className="text-2xl font-bold mb-2">Welcome Back</h1>
            <p className="text-[0.95rem] text-muted mb-6">
              Sign in to sync collections in the cloud, or start locally without an account.
            </p>

            <button
              type="button"
              onClick={() => {
                trackDesktopContinueAsGuest();
                navigate('/app', { replace: true });
              }}
              className="w-full px-8 py-4 rounded-lg text-base font-semibold border-2 border-accent text-accent hover:bg-accent/10 transition-colors mb-6"
            >
              Continue without account
            </button>

            <div className="flex items-center gap-4 my-2">
              <div className="flex-1 h-px bg-border" />
              <span className="text-xs text-muted">or sign in</span>
              <div className="flex-1 h-px bg-border" />
            </div>

            {/* Login Button */}
            <button
              onClick={() => loginViaBackend('/app')}
              className="w-full px-8 py-4 bg-accent text-accent-contrast rounded-lg text-base font-semibold flex items-center justify-center gap-2.5 hover:bg-accent/90 hover:-translate-y-0.5 hover:shadow-lg transition-all duration-200"
            >
              <LogIn className="w-5 h-5" />
              Log In
            </button>

            {/* Sign Up Link */}
            <p className="text-sm text-muted mt-5">
              Don't have an account?{' '}
              <button
                onClick={() => signupViaBackend('/app')}
                className="text-accent hover:underline font-medium"
              >
                Sign Up
              </button>
            </p>

            {/* Auth Note */}
            <div className="flex items-center justify-center gap-2 text-xs text-muted mt-7">
              <Lock className="w-3.5 h-3.5" />
              Secure authentication via Auth0
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
