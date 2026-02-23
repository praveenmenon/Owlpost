import React from 'react';

type ComparisonValue = 'yes' | 'partial' | 'no';

interface ComparisonRow {
  feature: string;
  datahopper: ComparisonValue | string;
  postman: ComparisonValue | string;
  insomnia: ComparisonValue | string;
  highlight?: boolean;
}

const rows: ComparisonRow[] = [
  {
    feature: 'Native Protobuf Support',
    datahopper: 'Built-in',
    postman: 'partial',
    insomnia: 'partial',
    highlight: true,
  },
  {
    feature: 'Proto Registry',
    datahopper: 'Built-in',
    postman: 'no',
    insomnia: 'no',
    highlight: true,
  },
  {
    feature: 'Schema-Aware Editor',
    datahopper: 'Auto-generated fields',
    postman: 'no',
    insomnia: 'no',
    highlight: true,
  },
  {
    feature: 'Automatic gRPC Discovery',
    datahopper: 'Built-in',
    postman: 'no',
    insomnia: 'no',
    highlight: true,
  },
  {
    feature: 'Server Streaming',
    datahopper: 'Built-in',
    postman: 'partial',
    insomnia: 'no',
    highlight: true,
  },
  {
    feature: 'Client + Bidi Streaming',
    datahopper: 'Built-in',
    postman: 'no',
    insomnia: 'no',
    highlight: true,
  },
  {
    feature: 'Native gRPC Execution (No proxy)',
    datahopper: 'yes',
    postman: 'no',
    insomnia: 'no',
    highlight: true,
  },
  {
    feature: 'Environment Variables',
    datahopper: 'yes',
    postman: 'yes',
    insomnia: 'yes',
  },
];

const renderValue = (value: ComparisonValue | string) => {
  if (value === 'yes') {
    return <span className="text-[#22c55e] font-semibold">✓</span>;
  }
  if (value === 'partial') {
    return <span className="text-[#f97316]">⚠</span>;
  }
  if (value === 'no') {
    return <span className="text-[#71717a]">✗</span>;
  }
  return <span className="text-[#22c55e] font-semibold">✓ {value}</span>;
};

export const Comparison: React.FC = () => {
  return (
    <section id="compare" className="py-24 px-8">
      <div className="mx-auto max-w-[1000px]">
        <div className="text-center mb-12">
          <h2
            className="text-[2.75rem] font-extrabold mb-4 tracking-[-0.02em]"
            style={{ fontSize: 'clamp(2rem, 5vw, 2.75rem)' }}
          >
            Built for Protobuf, Not Retrofitted
          </h2>
          <p className="text-[1.15rem] text-[#a1a1aa] max-w-[600px] mx-auto">
            See how Owlpost compares to general-purpose API clients.
          </p>
        </div>

        <div
          className="w-full rounded-2xl overflow-hidden border mt-12"
          style={{
            background: '#161618',
            borderColor: '#27272a',
          }}
        >
          <table className="w-full border-collapse">
            <thead style={{ background: '#1c1c1f' }}>
              <tr>
                <th className="px-7 py-5 text-left font-semibold text-[0.9rem] text-fg border-b border-[#27272a]">
                  Feature
                </th>
                <th
                  className="px-7 py-5 text-left font-semibold text-[0.9rem] border-b border-[#27272a]"
                  style={{ color: '#22A7F2' }}
                >
                  Owlpost
                </th>
                <th className="px-7 py-5 text-left font-semibold text-[0.9rem] text-[#a1a1aa] border-b border-[#27272a]">
                  Postman
                </th>
                <th className="px-7 py-5 text-left font-semibold text-[0.9rem] text-[#a1a1aa] border-b border-[#27272a]">
                  Insomnia
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr
                  key={index}
                  className="transition-all duration-200"
                  style={
                    row.highlight
                      ? {
                          background: 'rgba(34, 167, 242, 0.06)',
                        }
                      : {}
                  }
                  onMouseEnter={(e) => {
                    if (row.highlight) {
                      e.currentTarget.style.background = 'rgba(34, 167, 242, 0.1)';
                    } else {
                      e.currentTarget.style.background = 'rgba(34, 167, 242, 0.03)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (row.highlight) {
                      e.currentTarget.style.background = 'rgba(34, 167, 242, 0.06)';
                    } else {
                      e.currentTarget.style.background = 'transparent';
                    }
                  }}
                >
                  <td className="px-7 py-5 text-[0.95rem] border-b border-[#27272a]">{row.feature}</td>
                  <td className="px-7 py-5 text-[0.95rem] border-b border-[#27272a]">{renderValue(row.datahopper)}</td>
                  <td className="px-7 py-5 text-[0.95rem] border-b border-[#27272a]">{renderValue(row.postman)}</td>
                  <td className="px-7 py-5 text-[0.95rem] border-b border-[#27272a]">{renderValue(row.insomnia)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
