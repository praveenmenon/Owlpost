import React from 'react';
import { Check, X, Triangle } from 'lucide-react';

export const Comparison: React.FC = () => {
  return (
    <section id="comparison" className="bg-bg text-fg">
      <div className="mx-auto max-w-7xl px-6 py-12 lg:py-20">
        <div className="mb-3 text-xs text-muted flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <Check className="h-3.5 w-3.5 text-success" /> Native
          </span>
          <span className="inline-flex items-center gap-1" title="Partial support; may require plugins or manual steps">
            <Triangle className="h-3.5 w-3.5 text-warning" /> Partial
          </span>
          <span className="inline-flex items-center gap-1">
            <X className="h-3.5 w-3.5 text-danger" /> Not supported
          </span>
        </div>

        <div className="overflow-x-auto rounded-2xl shadow-md">
          <table className="min-w-full text-sm">
            <thead className="bg-card">
              <tr className="text-left">
                <th className="border-b border-border px-4 py-3 font-semibold">Feature</th>
                <th className="border-b border-border px-4 py-3">DataHopper</th>
                <th className="border-b border-border px-4 py-3">Postman</th>
                <th className="border-b border-border px-4 py-3">Insomnia</th>
              </tr>
            </thead>
            <tbody className="[&>tr>td]:py-2.5">
              <tr className="border-b border-border">
                <td className="px-4 font-medium">gRPC/Protobuf native</td>
                <td className="px-4" aria-label="Native"><Check className="h-4 w-4 text-success" /></td>
                <td className="px-4" title="Partial support" aria-label="Partial"><Triangle className="h-4 w-4 text-warning" /></td>
                <td className="px-4" title="Partial support" aria-label="Partial"><Triangle className="h-4 w-4 text-warning" /></td>
              </tr>
              <tr className="border-b border-border">
                <td className="px-4 font-medium">Proto registry</td>
                <td className="px-4" aria-label="Native"><Check className="h-4 w-4 text-success" /></td>
                <td className="px-4" aria-label="Not supported"><X className="h-4 w-4 text-danger" /></td>
                <td className="px-4" aria-label="Not supported"><X className="h-4 w-4 text-danger" /></td>
              </tr>
              <tr className="border-b border-border">
                <td className="px-4 font-medium">Environment variables</td>
                <td className="px-4" aria-label="Native"><Check className="h-4 w-4 text-success" /></td>
                <td className="px-4" aria-label="Native"><Check className="h-4 w-4 text-success" /></td>
                <td className="px-4" aria-label="Native"><Check className="h-4 w-4 text-success" /></td>
              </tr>
              <tr>
                <td className="px-4 font-medium">Lightweight & Fast</td>
                <td className="px-4" aria-label="Native"><Check className="h-4 w-4 text-success" /></td>
                <td className="px-4" title="Partial support" aria-label="Partial"><Triangle className="h-4 w-4 text-warning" /></td>
                <td className="px-4" title="Partial support" aria-label="Partial"><Triangle className="h-4 w-4 text-warning" /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
