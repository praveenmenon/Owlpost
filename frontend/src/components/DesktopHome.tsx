import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Package, FileEdit, RefreshCw, Code, LogIn, Lock } from 'lucide-react';
import { loginViaBackend, signupViaBackend } from '../lib/auth';
import { crossFetch } from '../platform/transport';
import { getApiBase } from '../lib/config';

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

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        const data = await resp.json() as { authenticated: boolean };
        if (cancelled) return;

        if (data?.authenticated) {
          navigate('/app', { replace: true });
        }
      } catch (err) {
        if (cancelled) return;
      }
    })();
    return () => { cancelled = true; };
  }, [navigate]);

  return (
    <div className="min-h-screen bg-bg text-fg">
      <div className="grid grid-cols-1 md:grid-cols-[1.1fr_1fr] min-h-screen">
        {/* Left Panel - Features Showcase */}
        <div
          className="relative flex flex-col justify-center px-10 py-12 md:px-14 md:py-16 overflow-hidden"
          style={{
            background: 'linear-gradient(160deg, #0a1628 0%, #0f1118 100%)',
          }}
        >
          {/* Radial gradient overlays for glow effect */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `
                radial-gradient(circle at 20% 30%, rgba(34, 167, 242, 0.12) 0%, transparent 50%),
                radial-gradient(circle at 80% 70%, rgba(13, 115, 119, 0.08) 0%, transparent 40%)
              `,
            }}
          />
          
          <div className="relative z-10">
            <h2 className="text-3xl md:text-4xl font-bold mb-4 leading-tight tracking-tight">
              Test <span className="text-[#22A7F2]">Protobuf APIs</span> Without the Hassle
            </h2>
            <p className="text-lg text-muted mb-12 leading-relaxed">
              Register your .proto files once, build requests visually, and start testing in minutes—not hours.
            </p>
            
            <ul className="flex flex-col gap-5 list-none">
              {features.map((feature, index) => {
                const Icon = feature.icon;
                return (
                  <li key={index} className="flex items-start gap-4">
                    <div
                      className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0"
                      style={{
                        background: 'rgba(34, 167, 242, 0.1)',
                        border: '1px solid rgba(34, 167, 242, 0.15)',
                      }}
                    >
                      <Icon
                        className="w-[22px] h-[22px]"
                        style={{
                          color: '#22A7F2',
                          strokeWidth: 1.75,
                        }}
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
        <div className="flex items-center justify-center bg-bg px-10 py-12 md:px-14 md:py-16">
          <div className="w-full max-w-[340px] text-center">
            {/* Logo Icon */}
            <img
              src="/assets/datahopper_logo/owlpost_logo_256x256.png"
              srcSet={[
                '/assets/datahopper_logo/owlpost_logo_128x128.png 128w',
                '/assets/datahopper_logo/owlpost_logo_256x256.png 256w',
                '/assets/datahopper_logo/owlpost_logo_512x512.png 512w',
                '/assets/datahopper_logo/owlpost_logo_1024x1024.png 1024w',
              ].join(', ')}
              sizes="64px"
              alt="Owlpost"
              className="mx-auto mb-7 h-16 w-16"
            />

            {/* Title & Subtitle */}
            <h1 className="text-2xl font-bold mb-2">Welcome Back</h1>
            <p className="text-[0.95rem] text-muted mb-9">
              Sign in to continue to Owlpost
            </p>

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

            {/* Divider */}
            <div className="flex items-center gap-4 my-7">
              <div className="flex-1 h-px bg-border" />
              <span className="text-xs text-muted">or</span>
              <div className="flex-1 h-px bg-border" />
            </div>

            {/* Auth Note */}
            <div className="flex items-center justify-center gap-2 text-xs text-muted">
              <Lock className="w-3.5 h-3.5" />
              Secure authentication via Auth0
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}


