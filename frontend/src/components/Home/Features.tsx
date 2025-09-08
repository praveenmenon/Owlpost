import React from 'react';
import { BookOpen, Boxes, Braces, PanelRightOpen } from 'lucide-react';

const cards = [
  { icon: Braces, title: 'Proto Registry', body: 'Register and manage your Protobuf files seamlessly.' },
  { icon: Boxes, title: 'Collections & Requests', body: 'Organize your gRPC requests like Postman—purpose-built for Protobuf.' },
  { icon: BookOpen, title: 'Environments & Variables', body: 'Swap configs safely across dev/staging/prod.' },
  { icon: PanelRightOpen, title: 'Response Viewer', body: 'Decode Protobuf → JSON with headers and raw views.' },
];

export const Features: React.FC = () => {
  return (
    <section id="features" className="bg-bg text-fg">
      <div className="mx-auto max-w-7xl px-6 py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
          {cards.map((c, i) => (
            <div key={i} className="rounded-2xl border border-border bg-card p-5 shadow-sm hover:shadow-md transition-shadow">
              <div className="h-10 w-10 rounded-md bg-accent/20 text-accent flex items-center justify-center mb-4">
                <c.icon className="h-5 w-5" />
              </div>
              <div className="text-base font-semibold">{c.title}</div>
              <div className="text-sm text-muted mt-1">{c.body}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};


