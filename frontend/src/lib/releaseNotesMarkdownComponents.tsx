import React from 'react';

type MarkdownCodeProps = {
  className?: string;
  children?: React.ReactNode;
};

/** Shared ReactMarkdown component map for release notes (inline + fenced code). */
export function createReleaseNotesMarkdownComponents(compact = false) {
  const heading1 = compact ? 'text-sm' : 'text-base';
  const heading2 = compact ? 'text-sm' : 'text-sm';
  const body = compact ? 'text-sm text-muted' : 'text-muted';
  const inlineCode = compact ? 'text-[11px]' : 'text-xs';

  return {
    h1: ({ children }: { children?: React.ReactNode }) => (
      <h1 className={`${heading1} font-semibold text-fg mt-2 first:mt-0`}>{children}</h1>
    ),
    h2: ({ children }: { children?: React.ReactNode }) => (
      <h2 className={`${heading2} font-semibold text-fg mt-2 first:mt-0`}>{children}</h2>
    ),
    h3: ({ children }: { children?: React.ReactNode }) => (
      <h3 className={`${heading2} font-semibold text-fg mt-2 first:mt-0`}>{children}</h3>
    ),
    p: ({ children }: { children?: React.ReactNode }) => (
      <p className={`${body} leading-relaxed mt-1 first:mt-0`}>{children}</p>
    ),
    ul: ({ children }: { children?: React.ReactNode }) => (
      <ul className="mt-1 pl-4 list-disc text-muted space-y-0.5">{children}</ul>
    ),
    ol: ({ children }: { children?: React.ReactNode }) => (
      <ol className="mt-1 pl-5 list-decimal text-muted space-y-0.5">{children}</ol>
    ),
    li: ({ children }: { children?: React.ReactNode }) => (
      <li className="text-sm leading-relaxed">{children}</li>
    ),
    a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
      <a href={href} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2 hover:text-accent/80">
        {children}
      </a>
    ),
    code: ({ className, children }: MarkdownCodeProps) => {
      const hasLang = typeof className === 'string' && className.startsWith('language-');
      if (hasLang) {
        return (
          <code className={`block w-full overflow-x-auto rounded-md border border-border bg-bg px-3 py-2 font-mono ${inlineCode} text-fg`}>
            {children}
          </code>
        );
      }
      return (
        <code className={`px-1 py-0.5 rounded-sm bg-accent/10 font-mono ${inlineCode} text-fg`}>
          {children}
        </code>
      );
    },
    pre: ({ children }: { children?: React.ReactNode }) => <pre className="mt-2">{children}</pre>,
    blockquote: ({ children }: { children?: React.ReactNode }) => (
      <blockquote className="mt-2 border-l-2 border-border pl-3 text-muted">{children}</blockquote>
    ),
    hr: () => <hr className="my-3 border-border" />,
    table: ({ children }: { children?: React.ReactNode }) => (
      <div className="mt-2 overflow-x-auto">
        <table className="w-full border-collapse text-muted">{children}</table>
      </div>
    ),
    th: ({ children }: { children?: React.ReactNode }) => (
      <th className="border-b border-border px-2 py-1 text-left text-fg">{children}</th>
    ),
    td: ({ children }: { children?: React.ReactNode }) => (
      <td className="border-b border-border px-2 py-1">{children}</td>
    ),
  };
}

export const releaseNotesMarkdownComponents = createReleaseNotesMarkdownComponents(true);
export const pendingUpdateMarkdownComponents = createReleaseNotesMarkdownComponents(false);
export const releaseNotesModalMarkdownComponents = createReleaseNotesMarkdownComponents(false);
