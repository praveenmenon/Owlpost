import React from 'react';

export const Demo: React.FC = () => {
  const hasHero = true;
  return (
    <section id="demo" className="bg-bg text-fg">
      <div className="mx-auto max-w-7xl px-6 py-14">
        <div className="rounded-xl border border-border p-4 bg-card">
          {hasHero ? (
            <picture>
              <source srcSet="/assets/app-hero-dark.png" media="(prefers-color-scheme: dark)" />
              <img src="/assets/app-hero.png" alt="App screenshot" className="w-full rounded-lg border border-border" />
            </picture>
          ) : (
            <div className="w-full aspect-[16/9] rounded-lg border border-border bg-gradient-to-br from-[oklch(var(--accent)_/_0.15)] to-transparent grid place-items-center text-muted">
              App Screenshot Placeholder
            </div>
          )}
          <div className="mt-4 flex items-center justify-between">
            <div className="text-xs text-muted">Decoded Protobuf • Request Collections • Dependency Insights</div>
            <a href="#/demo" className="px-3 py-2 rounded bg-accent text-accent-contrast">Play Demo</a>
          </div>
        </div>
      </div>
    </section>
  );
};


