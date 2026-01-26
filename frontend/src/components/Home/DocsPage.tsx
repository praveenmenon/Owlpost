import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';

export const DocsPage: React.FC = () => {
  const isDesktop = Boolean((window as any).dh?.platform === 'desktop');

  useEffect(() => {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);
  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="border-b border-border bg-bg">
        <div className="mx-auto max-w-7xl px-6 py-4 flex items-center justify-between">
          <Link
            to={isDesktop ? '/app' : '/home'}
            aria-label="Owlpost"
            className="flex items-center"
          >
            <img
              src="/assets/datahopper_logo/owlpost_logo_256x256.png"
              srcSet={[
                '/assets/datahopper_logo/owlpost_logo_128x128.png 128w',
                '/assets/datahopper_logo/owlpost_logo_256x256.png 256w',
                '/assets/datahopper_logo/owlpost_logo_512x512.png 512w',
                '/assets/datahopper_logo/owlpost_logo_1024x1024.png 1024w',
              ].join(', ')}
              sizes="40px"
              alt=""
              className="h-10 w-10"
            />
          </Link>
          {/* Open App removed per request */}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-12">
        <h1 className="text-3xl md:text-5xl font-bold mb-3">Docs</h1>
        <p className="text-base md:text-lg text-muted mb-10">Feature reference and release notes for Owlpost.</p>

        {/* Table of contents removed per request */}
        {/* Features */}
        <section id="features" className="mb-14">
          <h2 className="text-2xl font-semibold mb-4">Features</h2>
          <div className="space-y-6 text-base">
            <div className="card p-4">
              <h3 className="font-semibold mb-1">Proto Registry</h3>
              <p>Register/replace/delete .proto files, with import resolution and dependency checks.</p>
            </div>
            <div className="card p-4">
              <h3 className="font-semibold mb-1">Collections & Requests</h3>
              <p>Organize API calls, configure request/response message types, headers, and Dot‑Path bodies.</p>
            </div>
            <div className="card p-4">
              <h3 className="font-semibold mb-1">Environments & Variables</h3>
              <p>Define variables per environment and collection. Interpolation everywhere with live preview.</p>
            </div>
            <div className="card p-4">
              <h3 className="font-semibold mb-1">Response Viewer</h3>
              <p>Decoded Protobuf → JSON, raw output, and headers — with graceful error handling.</p>
            </div>
            <div className="card p-4">
              <h3 className="font-semibold mb-1">Auth0 Login</h3>
              <p>Universal Login with secure cookie sessions; first‑party dev proxy for reliable callbacks.</p>
            </div>
          </div>
        </section>

        {/* Release Notes */}
        <section id="releases" className="mb-14">
          <h2 className="text-2xl font-semibold mb-4">Release Notes</h2>
          <div className="space-y-4 text-base">
            <div className="card p-4">
              <div className="text-xs text-muted mb-1">v0.2.0</div>
              <ul className="list-disc pl-5 space-y-1">
                <li>Added landing page, profile modal, and in‑app Docs.</li>
                <li>Auth0 session stability (Vite proxy, SameSite handling) and login return to <span className="font-mono">#/app</span>.</li>
                <li>Icons, dark theme defaults, and performance tweaks.</li>
              </ul>
            </div>
            <div className="card p-4">
              <div className="text-xs text-muted mb-1">v0.1.0</div>
              <ul className="list-disc pl-5 space-y-1">
                <li>Initial release with registry, collections/requests, environments, and response viewer.</li>
              </ul>
            </div>
          </div>
        </section>

        {/* Shortcuts */}
        <section id="shortcuts" className="mb-14">
          <h2 className="text-2xl font-semibold mb-4">Keyboard Shortcuts</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-base">
            <div className="card p-3"><span className="font-mono">⌘/Ctrl + Enter</span> — Send request</div>
            <div className="card p-3"><span className="font-mono">⌘/Ctrl + S</span> — Save changes</div>
            <div className="card p-3"><span className="font-mono">/</span> — Focus search/filter</div>
            <div className="card p-3"><span className="font-mono">Esc</span> — Dismiss dialogs/dropdowns</div>
          </div>
        </section>

        {/* Shortcuts retained; troubleshooting removed per focus on features */}
      </main>

      <footer className="border-t border-border bg-bg">
        <div className="mx-auto max-w-7xl px-6 py-6 text-xs text-muted">Docs • Owlpost</div>
      </footer>
    </div>
  );
};