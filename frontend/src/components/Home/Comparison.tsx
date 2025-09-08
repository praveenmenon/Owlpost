import React from 'react';

export const Comparison: React.FC = () => {
  return (
    <section className="bg-bg text-fg">
      <div className="mx-auto max-w-7xl px-6 py-14">
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="min-w-full text-sm">
            <thead className="bg-card">
              <tr className="text-left">
                <th className="px-4 py-3 border-b border-border">Feature</th>
                <th className="px-4 py-3 border-b border-border">DataHopper</th>
                <th className="px-4 py-3 border-b border-border">Postman</th>
                <th className="px-4 py-3 border-b border-border">Insomnia</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border">
                <td className="px-4 py-3">gRPC/Protobuf native</td>
                <td className="px-4 py-3"><img src="/assets/icon-ok.svg" alt="Yes" width={16} height={16} /></td>
                <td className="px-4 py-3"><img src="/assets/icon-warn.svg" alt="Partial" width={16} height={16} /></td>
                <td className="px-4 py-3"><img src="/assets/icon-warn.svg" alt="Partial" width={16} height={16} /></td>
              </tr>
              <tr className="border-b border-border">
                <td className="px-4 py-3">Proto registry</td>
                <td className="px-4 py-3"><img src="/assets/icon-ok.svg" alt="Yes" width={16} height={16} /></td>
                <td className="px-4 py-3"><img src="/assets/icon-x.svg" alt="No" width={16} height={16} /></td>
                <td className="px-4 py-3"><img src="/assets/icon-x.svg" alt="No" width={16} height={16} /></td>
              </tr>
              <tr className="border-b border-border">
                <td className="px-4 py-3">Environment variables</td>
                <td className="px-4 py-3"><img src="/assets/icon-ok.svg" alt="Yes" width={16} height={16} /></td>
                <td className="px-4 py-3"><img src="/assets/icon-ok.svg" alt="Yes" width={16} height={16} /></td>
                <td className="px-4 py-3"><img src="/assets/icon-ok.svg" alt="Yes" width={16} height={16} /></td>
              </tr>
              <tr>
                <td className="px-4 py-3">Lightweight & Fast</td>
                <td className="px-4 py-3"><img src="/assets/icon-ok.svg" alt="Yes" width={16} height={16} /></td>
                <td className="px-4 py-3"><img src="/assets/icon-warn.svg" alt="Partial" width={16} height={16} /></td>
                <td className="px-4 py-3"><img src="/assets/icon-warn.svg" alt="Partial" width={16} height={16} /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};


