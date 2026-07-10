import React, { useEffect, useCallback, useState, useRef } from 'react';
import { SEO } from '../SEO';
import { CannyPageLayout } from './CannyPageLayout';
import { AiAgentsMcpDocsSection, MCP_NAV_ITEMS } from './AiAgentsMcpDocsSection';
import { scrollToPageTop } from '../../lib/scrollRestoration';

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

/** Fixed header (~88px) + a little breathing room */
const DOCS_SPY_OFFSET_PX = 120;

function docsScrollContainer(mainEl: HTMLElement | null): HTMLElement | Window {
  if (mainEl && mainEl.scrollHeight > mainEl.clientHeight + 2) return mainEl;
  return window;
}

function pickActiveDocsSection(): string {
  let active = SCROLL_SPY_IDS[0];
  for (const id of SCROLL_SPY_IDS) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (el.getBoundingClientRect().top <= DOCS_SPY_OFFSET_PX) active = id;
  }
  return active;
}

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
  activeId: string;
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
  const [activeId, setActiveId] = useState<string>(() =>
    window.location.hash.replace(/^#/, '') || 'features',
  );
  const mainRef = useRef<HTMLElement>(null);
  const hashNavLockRef = useRef(false);
  const releaseHashNavLockRef = useRef<(() => void) | null>(null);

  const releaseHashNavLock = useCallback(() => {
    releaseHashNavLockRef.current?.();
    releaseHashNavLockRef.current = null;
    hashNavLockRef.current = false;
  }, []);

  const beginHashNavigation = useCallback((id: string) => {
    releaseHashNavLock();
    hashNavLockRef.current = true;
    setActiveId(id);

    const scrollEl = docsScrollContainer(mainRef.current);
    let debounceTimer: ReturnType<typeof setTimeout>;
    let maxTimer: ReturnType<typeof setTimeout>;

    const finish = () => {
      if (!hashNavLockRef.current) return;
      scrollEl.removeEventListener('scroll', onScroll);
      scrollEl.removeEventListener('scrollend', finish);
      clearTimeout(debounceTimer);
      clearTimeout(maxTimer);
      hashNavLockRef.current = false;
      releaseHashNavLockRef.current = null;
      setActiveId(pickActiveDocsSection());
    };

    const onScroll = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(finish, 100);
    };

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    scrollEl.addEventListener('scrollend', finish, { once: true });
    maxTimer = setTimeout(finish, 1000);

    releaseHashNavLockRef.current = finish;
  }, [releaseHashNavLock]);

  const scrollToSection = useCallback((id: string) => {
    beginHashNavigation(id);
    scrollToHash(`#${id}`);
  }, [beginHashNavigation]);

  const handleNavigate = useCallback((id: string) => {
    scrollToSection(id);
    window.history.replaceState(null, '', `#${id}`);
  }, [scrollToSection]);

  const handleHashScroll = useCallback(() => {
    const id = window.location.hash.replace(/^#/, '');
    if (!id) return;
    scrollToSection(id);
  }, [scrollToSection]);

  useEffect(() => {
    if (window.location.hash) {
      handleHashScroll();
    } else {
      scrollToPageTop();
      setActiveId('features');
    }

    window.addEventListener('hashchange', handleHashScroll);
    return () => {
      window.removeEventListener('hashchange', handleHashScroll);
      releaseHashNavLock();
    };
  }, [handleHashScroll, releaseHashNavLock]);

  useEffect(() => {
    const mainEl = mainRef.current;
    const scrollEl = docsScrollContainer(mainEl);
    const syncActive = () => {
      if (hashNavLockRef.current) return;
      setActiveId(pickActiveDocsSection());
    };

    if (!window.location.hash) syncActive();
    scrollEl.addEventListener('scroll', syncActive, { passive: true });
    window.addEventListener('resize', syncActive);
    return () => {
      scrollEl.removeEventListener('scroll', syncActive);
      window.removeEventListener('resize', syncActive);
    };
  }, []);

  return (
    <>
      <SEO
        title="Documentation - Owlpost"
        description="Guides and reference docs for testing Protobuf and gRPC APIs with Owlpost, including MCP and AI agent setup."
        path="/docs"
      />
      <CannyPageLayout mainRef={mainRef} headerDataAttr={{ 'data-docs-header': '1' }}>
      <div className="flex gap-8 lg:gap-12">
        <nav
          aria-label="Docs sections"
          className="hidden md:block w-48 lg:w-52 shrink-0 sticky top-6 self-start max-h-[calc(100vh-10rem)] overflow-y-auto custom-scrollbar"
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-muted mb-3 pl-3">On this page</p>
          <div className="space-y-0.5">
            {DOCS_NAV.map((item) => (
              <NavLink key={item.id} item={item} activeId={activeId} onNavigate={handleNavigate} />
            ))}
          </div>
        </nav>

        <div className="flex-1 min-w-0">
          <h1 className="mkt-page-title mb-3">Docs</h1>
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

          <section id="features" className="scroll-mt-8 mb-14">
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

          <section id="releases" className="scroll-mt-8 mb-14">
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
    </CannyPageLayout>
    </>
  );
};
