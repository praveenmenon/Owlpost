import React from 'react';
import { homeMarketing } from './homeMarketing';
import { homeSectionClass } from './homeSection';

type Mark = 'yes' | 'partial' | 'no';

interface ComparisonRow {
  feature: string;
  owlpost: Mark;
  postman: Mark;
  insomnia: Mark;
}

const rows: ComparisonRow[] = [
  { feature: 'Native protobuf registry & import resolution', owlpost: 'yes', postman: 'partial', insomnia: 'partial' },
  { feature: 'Schema-aware body editor from your .proto', owlpost: 'yes', postman: 'partial', insomnia: 'no' },
  { feature: 'All four gRPC streaming modes', owlpost: 'yes', postman: 'partial', insomnia: 'partial' },
  { feature: 'Local / guest mode, full client without sign-in', owlpost: 'yes', postman: 'partial', insomnia: 'partial' },
  { feature: 'MCP: AI agents run your saved requests', owlpost: 'yes', postman: 'partial', insomnia: 'no' },
  { feature: 'Localhost & private APIs from the OS network stack', owlpost: 'yes', postman: 'partial', insomnia: 'yes' },
  { feature: 'Free for individuals', owlpost: 'yes', postman: 'partial', insomnia: 'partial' },
];

const renderMark = (mark: Mark) => {
  switch (mark) {
    case 'yes':
      return <span style={{ color: '#4CC38A', fontWeight: 600 }}>✓</span>;
    case 'partial':
      return <span style={{ color: '#F59E0B' }} title="Partial or account-gated">◐</span>;
    case 'no':
      return <span style={{ color: homeMarketing.faint }}>✗</span>;
  }
};

export const Comparison: React.FC = () => {
  const owlCellBg = homeMarketing.accentSoft;
  return (
    <section id="compare" className={`px-8 py-24 ${homeSectionClass('right')}`}>
      <div className="mx-auto max-w-[1200px]">
        <h2 className="mb-0">
          Built for Protobuf, Not Retrofitted
        </h2>
        <p className="mt-5 text-[1.0625rem] leading-relaxed" style={{ color: homeMarketing.muted, maxWidth: '52ch' }}>
          See how Owlpost compares to general-purpose API clients.
        </p>

        <div
          className="mt-12 w-full overflow-x-auto rounded-2xl border"
          style={{ background: homeMarketing.appPanel, borderColor: homeMarketing.border }}
        >
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th
                  className="px-5 py-5 text-left text-[0.75rem] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: homeMarketing.muted }}
                >
                  Capability
                </th>
                <th
                  className="px-5 py-5 text-center text-[0.75rem] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: homeMarketing.accent, background: owlCellBg, borderTop: `3px solid ${homeMarketing.accent}` }}
                >
                  Owlpost
                </th>
                <th
                  className="px-5 py-5 text-center text-[0.75rem] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: homeMarketing.muted }}
                >
                  Postman
                </th>
                <th
                  className="px-5 py-5 text-center text-[0.75rem] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: homeMarketing.muted }}
                >
                  Insomnia
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.feature}>
                  <th
                    scope="row"
                    className="px-5 py-3.5 text-left text-[0.9375rem] font-medium"
                    style={{ color: homeMarketing.text, borderTop: `1px solid ${homeMarketing.border}` }}
                  >
                    {row.feature}
                  </th>
                  <td
                    className="px-5 py-3.5 text-center text-[0.95rem]"
                    style={{ background: owlCellBg, borderTop: `1px solid ${homeMarketing.border}` }}
                  >
                    {renderMark(row.owlpost)}
                  </td>
                  <td className="px-5 py-3.5 text-center text-[0.95rem]" style={{ borderTop: `1px solid ${homeMarketing.border}` }}>
                    {renderMark(row.postman)}
                  </td>
                  <td className="px-5 py-3.5 text-center text-[0.95rem]" style={{ borderTop: `1px solid ${homeMarketing.border}` }}>
                    {renderMark(row.insomnia)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
