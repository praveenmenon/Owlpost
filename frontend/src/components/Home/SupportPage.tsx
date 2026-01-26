import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ExternalLink, Copy, Check } from 'lucide-react';

type SupportDiag = {
  appVersion: string;
  platform: 'desktop' | 'web';
  os: string;
  userAgent: string;
  route: string;
};

const GITHUB_ISSUE_CHOOSER = 'https://github.com/praveenmenon/Datahopper/issues/new/choose';

export const SupportPage: React.FC = () => {
  const navigate = useNavigate();
  const mainRef = useRef<HTMLElement | null>(null);
  const [appVersion, setAppVersion] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!window.dh?.getAppVersion) return;
      try {
        const v = await window.dh.getAppVersion();
        if (mounted) setAppVersion(v);
      } catch {
        // ignore
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const diag: SupportDiag = useMemo(() => {
    const platform: 'desktop' | 'web' = window.dh?.platform === 'desktop' ? 'desktop' : 'web';
    const route = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    return {
      appVersion: appVersion || (platform === 'desktop' ? 'unknown' : 'web'),
      platform,
      os: navigator.platform,
      userAgent: navigator.userAgent,
      route,
    };
  }, [appVersion]);

  const diagnosticMarkdown = useMemo(() => {
    const title = 'Diagnostics';
    return [
      `## ${title}`,
      '',
      `- Version: ${diag.appVersion}`,
      `- Platform: ${diag.platform}`,
      `- OS: ${diag.os}`,
      `- User Agent: ${diag.userAgent}`,
      `- Route: ${diag.route}`,
      '',
      '## What happened?',
      '',
      '<Describe what you expected vs what happened. Include steps to reproduce.>',
    ].join('\n');
  }, [diag]);

  const openExternal = useCallback(async (url: string) => {
    try {
      if (window.dh?.openExternal) {
        await window.dh.openExternal(url);
        return;
      }
    } catch {
      // fall through
    }
    try {
      window.open(url, '_blank', 'noreferrer');
    } catch {
      // ignore
    }
  }, []);

  const handleCopyDiagnostics = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(diagnosticMarkdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      return;
    } catch {
      // ignore and fall back
    }

    try {
      const textArea = document.createElement('textarea');
      textArea.value = diagnosticMarkdown;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }, [diagnosticMarkdown]);

  const faqs = useMemo(
    () =>
      [
        {
          q: "I can't log in / I'm stuck on the login screen.",
          a: 'Try restarting the app. If you are on Desktop, ensure you are online and your system clock is correct. If the problem persists, report an issue and include what you see on the login screen.',
        },
        {
          q: 'My .proto upload fails or imports are missing.',
          a: 'Make sure you upload all dependent .proto files together (or register them globally first). Use the dependency check panel in the Proto Registry to see missing imports.',
        },
        {
          q: "I don't see message types in dropdowns.",
          a: 'Confirm your protos are registered in the correct scope (Global vs Collection). Then reopen the request or reselect the collection to refresh message types.',
        },
        {
          q: 'Why does GET/HEAD clear my request body?',
          a: 'GET and HEAD requests typically do not have bodies. Owlpost keeps behavior consistent with common HTTP clients.',
        },
        {
          q: 'My variables are not resolving.',
          a: 'Check the Variables Preview panel. Variables resolve in this order: Environment variables, then Collection variables, then fallbacks.',
        },
        {
          q: 'The desktop app says it is up to date, but I expected an update.',
          a: 'Updates can take a few minutes to propagate. Try again later. If it continues, report an issue and include your current version.',
        },
        {
          q: 'I found a bug or have a feature request.',
          a: 'Use “Open GitHub issue” below. Please include steps to reproduce and paste diagnostics.',
        },
      ] as const,
    []
  );

  return (
    <div className="h-screen min-h-0 bg-bg text-fg flex flex-col">
      <header data-support-header="1" className="border-b border-border bg-bg flex-shrink-0">
        <div className="mx-auto max-w-7xl px-6 py-4 flex items-center justify-between">
          <Link
            to="/home"
            onClick={(e) => {
              if (window.dh?.platform === 'desktop') {
                e.preventDefault();
                navigate('/app');
              }
            }}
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

          {window.dh?.platform === 'desktop' && (
            <button
              type="button"
              onClick={() => {
                navigate('/app');
              }}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
            >
              Back to app
            </button>
          )}
        </div>
      </header>

      <main ref={mainRef} className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto max-w-7xl px-6 py-12">
          <h1 className="text-3xl md:text-5xl font-bold mb-3">Support</h1>
          <p className="text-base md:text-lg text-muted mb-10">
            Quick answers, troubleshooting tips, and a fast path to report issues.
          </p>

          <section className="mb-14">
            <h2 className="text-2xl font-semibold mb-4">FAQ</h2>
            <div className="space-y-3">
              {faqs.map((f) => (
                <details key={f.q} className="card p-4">
                  <summary className="cursor-pointer font-medium text-fg">{f.q}</summary>
                  <div className="pt-2 text-sm text-muted">{f.a}</div>
                </details>
              ))}
            </div>
          </section>

          <section className="mb-14">
            <h2 className="text-2xl font-semibold mb-4">Report an issue</h2>
            <div className="card p-5 space-y-4">
              <p className="text-sm text-muted">
                For bugs and feature requests, we use GitHub Issues. Please paste diagnostics and avoid including secrets
                (tokens, passwords, private URLs).
              </p>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => openExternal(GITHUB_ISSUE_CHOOSER)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
                >
                  <ExternalLink className="h-4 w-4" />
                  Open GitHub issue
                </button>

                <button
                  type="button"
                  onClick={handleCopyDiagnostics}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md border border-border hover:bg-accent/5 transition-colors"
                >
                  {copied ? <Check className="h-4 w-4 text-success-fg" /> : <Copy className="h-4 w-4" />}
                  {copied ? 'Copied' : 'Copy diagnostic info'}
                </button>
              </div>

              <div className="text-xs text-muted">
                Current: <span className="text-fg">{diag.platform === 'desktop' ? `Desktop ${diag.appVersion}` : 'Web'}</span>
              </div>
            </div>
          </section>
        </div>
      </main>

      <footer className="border-t border-border bg-bg flex-shrink-0">
        <div className="mx-auto max-w-7xl px-6 py-6 text-xs text-muted">Support • Owlpost</div>
      </footer>
    </div>
  );
};


