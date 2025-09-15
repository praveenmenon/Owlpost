import React from 'react';
import { Link } from 'react-router-dom';
import { onLogin } from '../../lib/auth';

const H1 = 'Test and manage your Protobuf APIs with ease';
const SUB = 'The modern gRPC/Protobuf client with collections, environments, and a proto registry.';

export const Hero: React.FC = () => {
  const hasHero = true;
  const [preview, setPreview] = React.useState<'dark' | 'light'>(() => {
    try { return (localStorage.getItem('heroPreviewTheme') as 'dark' | 'light') || 'dark'; } catch { return 'dark'; }
  });
  React.useEffect(() => {
    try { localStorage.setItem('heroPreviewTheme', preview); } catch {}
  }, [preview]);
  return (
    <section className="bg-bg text-fg">
      <div className="mx-auto max-w-7xl px-6 py-16 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
        <div>
          <h1 className="text-3xl md:text-5xl font-bold tracking-tight">{H1}</h1>
          <p className="mt-4 text-base md:text-lg text-muted">{SUB}</p>
          <div className="mt-8 flex items-center gap-3">
            <a href="#/docs" className="hidden" aria-hidden="true" rel="prefetch">Docs</a>
            <button className="px-4 py-2 rounded bg-accent text-accent-contrast focus-visible:ring-2 focus-visible:ring-accent/50" onClick={onLogin}>
              Get Started
            </button>
            <Link to="/demo" className="inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium bg-transparent text-fg ring-1 ring-border hover:bg-card/60">
              Watch 60-sec Demo
            </Link>
          </div>
          <div className="mt-8 flex items-center gap-2 text-xs text-muted">
            <a href="#features" className="inline-flex items-center gap-2 rounded-full px-3 py-1 bg-card text-fg ring-1 ring-border hover:bg-card/80">gRPC-native</a>
            <a href="#features" className="inline-flex items-center gap-2 rounded-full px-3 py-1 bg-card text-fg ring-1 ring-border hover:bg-card/80">Proto Registry</a>
            <a href="#comparison" className="inline-flex items-center gap-2 rounded-full px-3 py-1 bg-card text-fg ring-1 ring-border hover:bg-card/80">Fast</a>
            <a href="#features" className="inline-flex items-center gap-2 rounded-full px-3 py-1 bg-card text-fg ring-1 ring-border hover:bg-card/80">Dark & Light</a>
          </div>
        </div>
        <div className="relative">
          {hasHero ? (
            <div>
              <div className="inline-flex rounded-md border border-border mb-3 overflow-hidden">
                <button
                  type="button"
                  className={`px-3 py-1 text-sm ${preview==='dark' ? 'bg-accent text-accent-contrast' : 'bg-card text-fg'}`}
                  onClick={() => setPreview('dark')}
                  aria-pressed={preview==='dark'}
                >
                  Dark
                </button>
                <button
                  type="button"
                  className={`px-3 py-1 text-sm border-l border-border ${preview==='light' ? 'bg-accent text-accent-contrast' : 'bg-card text-fg'}`}
                  onClick={() => setPreview('light')}
                  aria-pressed={preview==='light'}
                >
                  Light
                </button>
              </div>
              <img
                src={preview==='dark' ? '/assets/app-hero-dark.png' : '/assets/app-hero.png'}
                alt={preview==='dark' ? 'App screenshot in dark mode' : 'App screenshot in light mode'}
                loading="eager"
                className="w-full rounded-2xl shadow-lg"
              />
            </div>
          ) : (
            <div className="w-full aspect-[16/10] rounded-xl border border-border bg-gradient-to-br from-[oklch(var(--accent)_/_0.15)] to-transparent grid place-items-center text-muted">
              App Screenshot Placeholder
            </div>
          )}
        </div>
      </div>
      {/* Benefits */}
      <div className="mx-auto max-w-7xl px-6 mt-10 grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
        <div className="rounded-2xl bg-card p-4 shadow-md">• Register protos once, reuse everywhere.</div>
        <div className="rounded-2xl bg-card p-4 shadow-md">• Typed requests with variable previews.</div>
        <div className="rounded-2xl bg-card p-4 shadow-md">• Environment-safe, team-ready collections.</div>
      </div>
      <div className="mx-auto max-w-7xl px-6 mt-4">
        <Link to="/roadmap" className="inline-flex items-center text-sm text-accent hover:underline">On the roadmap →</Link>
      </div>
    </section>
  );
};