import React from 'react';
import { Package, PenSquare, Zap } from 'lucide-react';

const valueProps = [
  {
    icon: 'package',
    title: 'Register Once, Use Everywhere',
    description: 'Upload your .proto files to the registry and reuse them across all your collections. No more manual setup for each request.',
  },
  {
    icon: 'square-pen',
    title: 'Visual Message Builder',
    description: 'Build protobuf messages with a clean, schema-aware editor. See field types, handle nested objects, and catch errors in real-time.',
  },
  {
    icon: 'zap',
    title: 'Zero Config Required',
    description: 'Download, open, and start testing. No plugins to install, no complex setup. It just works out of the box.',
  },
];

const renderIcon = (iconType: string) => {
  const iconClass = 'w-7 h-7';
  const iconColor = '#a1a1aa';

  switch (iconType) {
    case 'package':
      return <Package className={iconClass} style={{ stroke: iconColor }} strokeWidth={1.75} />;
    case 'square-pen':
      return <PenSquare className={iconClass} style={{ stroke: iconColor }} strokeWidth={1.75} />;
    case 'zap':
      return <Zap className={iconClass} style={{ stroke: iconColor }} strokeWidth={1.75} />;
    default:
      return null;
  }
};

export const ValueProps: React.FC = () => {
  return (
    <section
      className="py-24 px-8"
      style={{
        background: '#111113',
        borderTop: '1px solid #27272a',
      }}
    >
      <div className="mx-auto max-w-[1000px] grid grid-cols-1 md:grid-cols-3 gap-12">
        {valueProps.map((prop, index) => (
          <div key={index} className="text-center">
            <div
              className="w-16 h-16 mx-auto mb-5 rounded-2xl flex items-center justify-center"
              style={{
                background: 'linear-gradient(135deg, rgba(34, 167, 242, 0.15), rgba(13, 115, 119, 0.15))',
              }}
            >
              {renderIcon(prop.icon)}
            </div>
            <h3 className="text-[1.15rem] font-bold mb-2.5">{prop.title}</h3>
            <p className="text-[#a1a1aa] text-[0.95rem] leading-relaxed">{prop.description}</p>
          </div>
        ))}
      </div>
    </section>
  );
};
