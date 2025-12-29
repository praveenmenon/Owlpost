import React from 'react';
import { Link } from 'react-router-dom';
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
      <div className="mx-auto max-w-7xl px-6 py-12 lg:py-20">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
          {cards.map((c, i) => (
            <Link key={i} to="/docs#features" className="block rounded-2xl bg-card p-5 shadow-md hover:shadow-lg transition-all duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50">
              <div className="h-10 w-10 rounded-md bg-accent/20 text-accent flex items-center justify-center mb-4">
                <c.icon className="h-5 w-5" />
              </div>
              <div className="text-base font-semibold">{c.title}</div>
              <div className="text-sm text-muted mt-1">{c.body}</div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
};