import React from 'react';

export function DocsProseSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border-b border-border/50 pb-8 mb-8 last:border-0">
      <h3 className="text-lg font-semibold text-fg mb-3">{title}</h3>
      {children}
    </section>
  );
}

export function DocsStepsSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border-b border-border/50 pb-8 mb-8">
      <h3 className="text-lg font-semibold text-fg mb-3">{title}</h3>
      {children}
    </section>
  );
}

export function DocsTroubleSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 pb-4">
      <h3 className="text-lg font-semibold text-fg mb-4">{title}</h3>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

export function DocsTroubleItem({ problem, fix }: { problem: string; fix: React.ReactNode }) {
  return (
    <div>
      <p className="font-medium text-fg">{problem}</p>
      <p className="text-sm text-muted mt-1">{fix}</p>
    </div>
  );
}
