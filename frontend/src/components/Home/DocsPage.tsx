import React, { useEffect, useCallback, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { LOGO_SRC, LOGO_SRCSET } from '../../lib/logo';
import { Footer } from './Footer';
import { AiAgentsMcpDocsSection, MCP_NAV_ITEMS } from './AiAgentsMcpDocsSection';

function scrollToHash(hash: string) {
  if (!hash || hash === '#') return;
  const id = hash.replace(/^#/, '');
  const el = document.getElementById(id);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

type NavItem = {
  id: string;
  label: string;
  nested?: boolean;
};

const DOCS_NAV: NavItem[] = [
  { id: 'features', label: 'Features' },
  { id: 'ai-agents-mcp', label: 'AI agents (MCP)' },
  ...MCP_NAV_ITEMS.map((item) => ({ id: item.id, label: item.label, nested: true })),
  { id: 'releases', label: 'Release Notes' },
];

const SCROLL_SPY_IDS = DOCS_NAV.map((item) => item.id);

const MOBILE_NAV = [
  { id: 'features', label: 'Features' },
  { id: 'ai-agents-mcp', label: 'MCP' },
  { id: 'releases', label: 'Release Notes' },
];

function NavLink({
  item,
  activeId,
  onNavigate,
}: {
  item: NavItem;
  activeId: string | null;
  onNavigate: (id: string) => void;
}) {
  const isActive = activeId === item.id;
  return (
    <a
      href={`#${item.id}`}
      onClick={(e) => {
        e.preventDefault();
        onNavigate(item.id);
      }}
      className={`block py-1.5 border-l-2 transition-colors ${
        item.nested ? 'pl-4 text-sm' : 'pl-3 text-sm font-medium'
      } ${
        isActive
          ? 'border-accent text-accent'
          : 'border-transparent text-muted hover:text-fg'
      }`}
    >
      {item.label}
    </a>
  );
}

export const DocsPage: React.FC = () => {
  const isDesktop = Boolean((window as any).dh?.platform === 'desktop');
  const [activeId, setActiveId] = useState<string | null>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);

  const handleNavigate = useCallback((id: string) => {
    scrollToHash(`#${id}`);
    window.history.replaceState(null, '', `#${id}`);
    setActiveId(id);
  }, []);

  const handleHashScroll = useCallback(() => {
    scrollToHash(window.location.hash);
    const id = window.location.hash.replace(/^#/, '');
    if (id) setActiveId(id);
  }, []);

  useEffect(() => {
    if (window.location.hash) {
      handleHashScroll();
    } else {
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        window.scrollTo(0, 0);
      }
    }
    window.addEventListener('hashchange', handleHashScroll);
    return () => window.removeEventListener('hashchange', handleHashScroll);
  }, [handleHashScroll]);

  useEffect(() => {
    const visible = new Map<string, number>();

    observerRef.current = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          visible.set(entry.target.id, entry.intersectionRatio);
        }
        let bestId: string | null = null;
        let bestRatio = 0;
        for (const id of SCROLL_SPY_IDS) {
          const ratio = visible.get(id) ?? 0;
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestId = id;
          }
        }
        if (bestId && bestRatio > 0) {
          setActiveId(bestId);
        }
      },
      { rootMargin: '-20% 0px -60% 0px', threshold: [0, 0.1, 0.25, 0.5] },
    );

    for (const id of SCROLL_SPY_IDS) {
      const el = document.getElementById(id);
      if (el) observerRef.current.observe(el);
    }

    return () => observerRef.current?.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-fg">
      <header className="border-b border-border bg-[#0a0a0b]">
        <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between">
          <Link
            to={isDesktop ? '/app' : '/home'}
            aria-label="Owlpost"
            className="flex items-center font-bold text-xl text-fg no-underline"
          >
            <img
              src={LOGO_SRC}
              srcSet={LOGO_SRCSET}
              sizes="48px"
              alt=""
              className="h-12 w-12"
            />
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-8 py-12">
        <div className="flex gap-8 lg:gap-12">
          <nav
            aria-label="Docs sections"
            className="hidden md:block w-48 lg:w-52 shrink-0 sticky top-24 self-start max-h-[calc(100vh-6rem)] overflow-y-auto"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-muted mb-3 pl-3">On this page</p>
            <div className="space-y-0.5">
              {DOCS_NAV.map((item) => (
                <NavLink key={item.id} item={item} activeId={activeId} onNavigate={handleNavigate} />
              ))}
            </div>
          </nav>

          <div className="flex-1 min-w-0 max-w-3xl">
            <h1 className="text-3xl md:text-5xl font-bold mb-3">Docs</h1>
            <p className="text-base md:text-lg text-muted mb-4">
              Feature reference and release notes for Owlpost.
            </p>

            <nav aria-label="Docs sections (mobile)" className="md:hidden flex flex-wrap gap-2 mb-8">
              {MOBILE_NAV.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    handleNavigate(item.id);
                  }}
                  className="text-sm px-3 py-1.5 rounded-md border border-border text-muted hover:text-fg hover:border-accent/50"
                >
                  {item.label}
                </a>
              ))}
            </nav>

            <section id="features" className="scroll-mt-24 mb-14">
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
                <div className="card p-4">
                  <h3 className="font-semibold mb-1">
                    <a href="#ai-agents-mcp" className="text-accent hover:underline">
                      AI agents (MCP)
                    </a>
                  </h3>
                  <p>
                    Connect <strong>Cursor</strong>, <strong>Claude Desktop</strong>, <strong>VS Code</strong>,{' '}
                    <strong>Claude Code</strong>, <strong>Codex</strong>, <strong>Kiro</strong>, or{' '}
                    <strong>Copilot CLI</strong> to local collections via MCP (desktop only). Copy from Settings → AI agent.
                  </p>
                </div>
              </div>
            </section>

            <AiAgentsMcpDocsSection isDesktop={isDesktop} />

            <section id="releases" className="scroll-mt-24 mb-14">
              <h2 className="text-2xl font-semibold mb-4">Release Notes</h2>
              <div className="space-y-4 text-base">
                <div className="card p-4">
                  <div className="text-xs text-muted mb-1">AI agents (MCP)</div>
                  <ul className="list-disc pl-5 space-y-1">
                    <li>Settings → AI agent: copy MCP config or CLI command for 7 supported clients.</li>
                    <li>Env bridge syncs active environment variables while OwlPost desktop is open.</li>
                    <li>In-app MCP docs at <span className="font-mono">/docs#ai-agents-mcp</span>.</li>
                  </ul>
                </div>
                <div className="card p-4">
                  <div className="text-xs text-muted mb-1">v0.1.45</div>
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
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};
