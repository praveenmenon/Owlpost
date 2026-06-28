import React, { useState, useEffect } from 'react';
import { FileEdit, FolderTree, FileCode, Braces, AppWindow, Bot } from 'lucide-react';

const features = [
  {
    icon: 'folder-tree',
    title: 'Proto Registry',
    description: 'A central home for all your .proto files. Register at the global or collection level, and Owlpost handles imports and dependencies automatically.',
    bullets: [
      'Automatic import resolution',
      'Collection-scoped protos',
      'One-click replace and delete',
      'Schema validation on upload',
    ],
  },
  {
    icon: 'edit',
    title: 'Smart Request Editor',
    description: 'Build protobuf messages visually with a schema-aware editor that knows your message types and generates fields automatically.',
    bullets: [
      'Dynamic field alignment',
      'Nested message support',
      'Oneof & map type handling',
      'Real-time type hints',
    ],
  },
  {
    icon: 'file-braces',
    title: 'Beautiful Response Viewer',
    description: 'See decoded protobuf responses as formatted JSON with syntax highlighting, collapsible sections, and timestamp formatting.',
    bullets: [
      'Automatic protobuf decoding',
      'Search & filter responses',
      'Copy values on hover',
      'Raw view fallback',
    ],
  },
  {
    icon: 'braces',
    title: 'Environments & Variables',
    description: 'Switch between dev, staging, and production with one click. Use variables in URLs, headers, and request bodies with real-time preview.',
    bullets: [
      '{{variable}} interpolation',
      'Live resolved preview',
      'Color-coded status',
      'Collection-scoped variables',
    ],
  },
  {
    icon: 'bot',
    title: 'AI Agents (MCP)',
    description: 'Connect Cursor, Claude Desktop, VS Code, Claude Code, Codex, Kiro, or Copilot CLI to your local collections. Copy config from Settings — no API key required.',
    bullets: [
      'Seven supported MCP clients',
      'Env bridge syncs active environment',
      'List and run saved requests by name',
      'Desktop-only stdio sidecar',
    ],
  },
];

const largeFeature = {
  icon: 'app-window',
  title: 'Designed for Developer Comfort',
  description: 'Multiple themes including light, dark, and custom "Sky" themes. Keyboard shortcuts, minimap navigation, and a clean interface that stays out of your way.',
  bullets: [
    '5 beautiful themes (Dark, Light, Sky Sand, Sky Ember, Auto)',
    'Keyboard shortcuts for power users',
    'Minimap for large messages',
    'Collapsible sections and search',
    'Native desktop performance',
  ],
};

const themeImages = [
  '/assets/app-hero-dark.png',
  '/assets/app-hero-light.png',
  '/app-hero-sky-sand.png',
  '/app-hero-sky-ember.png',
];

const renderIcon = (iconType: string) => {
  const iconClass = 'w-6 h-6';
  const iconColor = '#a1a1aa';

  switch (iconType) {
    case 'folder-tree':
      return <FolderTree className={iconClass} style={{ stroke: iconColor }} strokeWidth={1.75} />;
    case 'edit':
      return <FileEdit className={iconClass} style={{ stroke: iconColor }} strokeWidth={1.75} />;
    case 'file-braces':
      return <FileCode className={iconClass} style={{ stroke: iconColor }} strokeWidth={1.75} />;
    case 'braces':
      return <Braces className={iconClass} style={{ stroke: iconColor }} strokeWidth={1.75} />;
    case 'bot':
      return <Bot className={iconClass} style={{ stroke: iconColor }} strokeWidth={1.75} />;
    case 'app-window':
      return <AppWindow className={iconClass} style={{ stroke: iconColor }} strokeWidth={1.75} />;
    default:
      return null;
  }
};

export const Features: React.FC = () => {
  const [currentThemeIndex, setCurrentThemeIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentThemeIndex((prev) => (prev + 1) % themeImages.length);
    }, 3000); // Change image every 3 seconds

    return () => clearInterval(interval);
  }, []);

  return (
    <section id="features" className="py-24 px-8">
      <div className="mx-auto max-w-[1200px]">
        <div className="text-center mb-16">
          <h2
            className="text-[2.75rem] font-extrabold mb-4 tracking-[-0.02em]"
            style={{ fontSize: 'clamp(2rem, 5vw, 2.75rem)' }}
          >
            Everything You Need for Protobuf
          </h2>
          <p className="text-[1.15rem] text-[#a1a1aa] max-w-[600px] mx-auto">
            Purpose-built for Protocol Buffers. Not an afterthought bolted onto a REST client.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-16">
          {features.map((feature, index) => (
            <div
              key={index}
              className="p-10 rounded-[20px] transition-all hover:border-[#3f3f46] hover:-translate-y-1"
              style={{
                background: '#161618',
                border: '1px solid #27272a',
              }}
            >
              <div
                className="w-14 h-14 rounded-[14px] flex items-center justify-center mb-6"
                style={{
                  background: 'linear-gradient(135deg, rgba(34, 167, 242, 0.15), rgba(13, 115, 119, 0.15))',
                }}
              >
                {renderIcon(feature.icon)}
              </div>
              <h3 className="text-[1.35rem] font-bold mb-3">{feature.title}</h3>
              <p className="text-[#a1a1aa] text-base leading-relaxed mb-5">{feature.description}</p>
              <ul className="list-none">
                {feature.bullets.map((bullet, i) => (
                  <li key={i} className="flex items-start gap-3 py-2 text-[#a1a1aa] text-[0.95rem]">
                    <span className="text-[#22c55e] font-semibold flex-shrink-0">✓</span>
                    {bullet}
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {/* Large full-width card */}
          <div
            className="md:col-span-2 p-10 rounded-[20px] transition-all hover:border-[#3f3f46] hover:-translate-y-1 grid grid-cols-1 md:grid-cols-[1fr_1.2fr] gap-12 items-center"
            style={{
              background: '#161618',
              border: '1px solid #27272a',
            }}
          >
            <div>
              <div
                className="w-14 h-14 rounded-[14px] flex items-center justify-center mb-6"
                style={{
                  background: 'linear-gradient(135deg, rgba(34, 167, 242, 0.15), rgba(13, 115, 119, 0.15))',
                }}
              >
                {renderIcon(largeFeature.icon)}
              </div>
              <h3 className="text-[1.35rem] font-bold mb-3">{largeFeature.title}</h3>
              <p className="text-[#a1a1aa] text-base leading-relaxed mb-5">{largeFeature.description}</p>
              <ul className="list-none">
                {largeFeature.bullets.map((bullet, i) => (
                  <li key={i} className="flex items-start gap-3 py-2 text-[#a1a1aa] text-[0.95rem]">
                    <span className="text-[#22c55e] font-semibold flex-shrink-0">✓</span>
                    {bullet}
                  </li>
                ))}
              </ul>
            </div>
            <div
              className="bg-[#1c1c1f] rounded-xl p-6 border border-[#27272a] relative overflow-hidden"
            >
              <div className="relative w-full" style={{ aspectRatio: '16/10' }}>
                {themeImages.map((src, index) => (
                  <img
                    key={src}
                    src={src}
                    alt={`Owlpost ${index === 0 ? 'Dark' : index === 1 ? 'Light' : index === 2 ? 'Sky Sand' : 'Sky Ember'} Theme`}
                    className={`absolute inset-0 w-full h-full object-contain rounded-lg transition-opacity duration-1000 ${
                      index === currentThemeIndex ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
