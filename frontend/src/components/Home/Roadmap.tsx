import React from 'react';

export const Roadmap: React.FC = () => {
  return (
    <section className="bg-bg text-fg">
      <div className="mx-auto max-w-7xl px-6 py-16 text-center">
        <div className="text-lg font-semibold">Now: local disk workspace and opening proto folders from disk. Later (2027): import, server reflection, a CLI, and collections in Git.</div>
        <a href="https://github.com/praveenmenon/Owlpost/releases" target="_blank" rel="noreferrer" className="inline-block mt-4 px-panel py-row rounded-sm border border-border hover:bg-accent/10">
          Follow updates
        </a>
      </div>
    </section>
  );
};
