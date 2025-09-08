import React from 'react';
import { onLogin } from '../../lib/auth';

const H1 = 'Test and manage your Protobuf APIs with ease';
const SUB = 'DataHopper is the modern gRPC client with collections, environments, and a proto registry — Built by developers, for developers.';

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
            <button className="px-4 py-2 rounded bg-accent text-accent-contrast focus-visible:ring-2 focus-visible:ring-accent/50" onClick={onLogin}>
              Get Started Free
            </button>
            <a href="#demo" className="px-4 py-2 rounded border border-border hover:bg-accent/10">
              View Demo
            </a>
          </div>
          <div className="mt-8 flex items-center gap-4 text-xs text-muted">
            <span>gRPC-native</span>
            <span>•</span>
            <span>Proto Registry</span>
            <span>•</span>
            <span>Fast</span>
            <span>•</span>
            <span>Dark & Light themes</span>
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
                alt="App screenshot"
                className="w-full rounded-xl border border-border"
              />
            </div>
          ) : (
            <div className="w-full aspect-[16/10] rounded-xl border border-border bg-gradient-to-br from-[oklch(var(--accent)_/_0.15)] to-transparent grid place-items-center text-muted">
              App Screenshot Placeholder
            </div>
          )}
        </div>
      </div>
    </section>
  );
};


