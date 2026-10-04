import React, { Component, useEffect, type ReactNode } from 'react';
import { SEO } from '../SEO';
import { CannyPageLayout } from './CannyPageLayout';
import { CannyFeedbackSection } from './CannyFeedbackSection';
import { useCannyPage } from './useCannyPage';

/** Catches errors in the Canny section so FAQ and header still render */
class CannySectionErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state: { hasError: boolean } = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-lg border border-border bg-card p-6 text-center">
          <p className="text-sm text-muted mb-4">
            Feedback board is temporarily unavailable. You can still browse the FAQ above or email owlpostapp@gmail.com.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

const FAQ_ITEMS = [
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
] as const;

const FAQ_JSONLD = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: FAQ_ITEMS.map((f) => ({
    '@type': 'Question',
    name: f.q,
    acceptedAnswer: { '@type': 'Answer', text: f.a },
  })),
};

/** Isolated so any throw in useCannyPage or Canny widget is caught by CannySectionErrorBoundary */
function SupportCannySection(): React.ReactElement {
  const canny = useCannyPage('/support');
  return <CannyFeedbackSection {...canny} widgetWrapperClassName="bg-bg" />;
}

export const SupportPage: React.FC = () => {
  useEffect(() => {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);

  return (
    <CannyPageLayout headerDataAttr={{ 'data-support-header': '1' }}>
      <SEO
        title="Support & FAQ - Owlpost"
        description="Troubleshooting tips and answers to common questions about Owlpost, the desktop Protobuf/gRPC API client."
        path="/support"
        structuredData={FAQ_JSONLD}
      />
      <h1 className="text-3xl md:text-5xl font-bold mb-3">Support</h1>
      <p className="text-base md:text-lg text-muted mb-10">
        Quick answers, troubleshooting tips, and a fast path to report issues.
      </p>

      <section className="mb-14">
        <h2 className="text-2xl font-semibold mb-4">FAQ</h2>
        <div className="space-y-3">
          {FAQ_ITEMS.map((f) => (
            <details key={f.q} className="card p-4">
              <summary className="cursor-pointer font-medium text-fg">{f.q}</summary>
              <div className="pt-2 text-sm text-muted">{f.a}</div>
            </details>
          ))}
        </div>
      </section>

      <section className="mb-14">
        <h2 className="text-2xl font-semibold mb-4">Contact & Feedback</h2>
        <p className="text-base md:text-lg text-muted mb-6">
          Share your feedback, report bugs, or request new features. Your input
          helps us make Owlpost better.
        </p>

        <CannySectionErrorBoundary>
          <SupportCannySection />
        </CannySectionErrorBoundary>
      </section>
    </CannyPageLayout>
  );
};
