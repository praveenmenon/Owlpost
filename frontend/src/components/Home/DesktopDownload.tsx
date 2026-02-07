import React from 'react';
import { trackDownloadClick } from '../../analytics';

interface PlatformInfo {
  name: string;
  icon: string;
  subtitle: string;
  version: string;
  size: string;
  format: string;
  available: boolean;
}

const platforms: PlatformInfo[] = [
  {
    name: 'macOS',
    icon: '/assets/datahopper_logo/mac/mac_brand.svg',
    subtitle: 'Apple Silicon & Intel',
    version: 'v0.2.0',
    size: '~85 MB',
    format: 'Universal Binary',
    available: true,
  },
  {
    name: 'Windows',
    icon: '/assets/datahopper_logo/win/windows_brand.svg',
    subtitle: 'Windows 10 / 11',
    version: 'v0.2.0',
    size: '~90 MB',
    format: 'Installer',
    available: false,
  },
  {
    name: 'Linux',
    icon: '/assets/datahopper_logo/linux/linux_brand.svg',
    subtitle: 'All distributions',
    version: 'v0.2.0',
    size: '~85 MB',
    format: 'AppImage',
    available: false,
  },
];

const handleDownload = (platform: string) => {
  // Track download click
  const platformKey = platform === 'macOS' ? 'mac' : platform.toLowerCase() === 'windows' ? 'windows' : platform.toLowerCase() === 'linux' ? 'linux' : 'unknown';
  trackDownloadClick(platformKey as 'mac' | 'windows' | 'linux' | 'unknown', 'home');
  
  // Navigate to download page for the specific platform
  const platformPath = platform === 'macOS' ? 'mac' : platform.toLowerCase();
  window.location.href = `/download/${platformPath}`;
};

export const DesktopDownload: React.FC = () => {
  return (
    <section
      id="download"
      className="py-32 px-8 text-center relative"
      style={{
        background: '#111113',
        borderTop: '1px solid #27272a',
      }}
    >
      <div
        className="absolute top-0 left-1/2 transform -translate-x-1/2 w-full max-w-[800px] h-[400px] pointer-events-none"
        style={{
          background: 'radial-gradient(ellipse at center, rgba(34, 167, 242, 0.12), transparent 70%)',
        }}
      />
      <div className="mx-auto max-w-[1000px] relative">
        <div className="text-center mb-16">
          <div
            className="text-[0.85rem] font-semibold mb-4 uppercase tracking-[1.5px]"
            style={{ color: '#22A7F2' }}
          >
            Download
          </div>
          <h2
            className="text-[3rem] font-extrabold mb-5 tracking-[-0.02em]"
            style={{ fontSize: 'clamp(2rem, 5vw, 3rem)' }}
          >
            Ready to Simplify Protobuf Testing?
          </h2>
          <p className="text-[#a1a1aa] text-[1.2rem] mb-10 max-w-[700px] mx-auto">
            Download Owlpost and start testing your APIs in under 2 minutes. Free forever for individuals.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-16">
          {platforms.map((platform) => (
            <div
              key={platform.name}
              className={`text-center p-10 rounded-[20px] transition-all ${platform.available ? 'hover:border-[#22A7F2] hover:-translate-y-1' : ''}`}
              style={{
                background: '#161618',
                border: '1px solid #27272a',
                boxShadow: '0 0 0 rgba(34, 167, 242, 0)',
                opacity: platform.available ? 1 : 0.6,
              }}
              onMouseEnter={platform.available ? (e) => {
                e.currentTarget.style.boxShadow = '0 20px 40px -12px rgba(34, 167, 242, 0.15)';
              } : undefined}
              onMouseLeave={platform.available ? (e) => {
                e.currentTarget.style.boxShadow = '0 0 0 rgba(34, 167, 242, 0)';
              } : undefined}
            >
              {platform.available ? (
                <div
                  className="mb-5 inline-block rounded-md px-3 py-1.5 text-xs font-semibold"
                  style={{
                    background: 'rgba(16, 185, 129, 0.15)',
                    color: '#10b981',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                  }}
                >
                  ✓ Available Now
                </div>
              ) : (
                <div
                  className="mb-5 inline-block rounded-md px-3 py-1.5 text-xs font-semibold"
                  style={{
                    background: 'rgba(251, 191, 36, 0.15)',
                    color: '#fbbf24',
                    border: '1px solid rgba(251, 191, 36, 0.3)',
                  }}
                >
                  Coming Q2 2026
                </div>
              )}
              <div className="mb-5 flex justify-center">
                <img
                  src={platform.icon}
                  alt={`${platform.name} logo`}
                  className="h-14 w-14"
                  style={platform.available ? undefined : { filter: 'grayscale(1) brightness(0.7)' }}
                />
              </div>
              <h3 className="text-[1.35rem] font-bold mb-1">{platform.name}</h3>
              <div className="text-[#71717a] text-[0.9rem] mb-6">{platform.subtitle}</div>
              {platform.available ? (
                <button
                  onClick={() => handleDownload(platform.name)}
                  className="w-full bg-[#22A7F2] text-white px-7 py-3.5 rounded-[10px] font-semibold text-[0.95rem] inline-flex items-center justify-center gap-2 transition-all hover:bg-[#1a8ed4]"
                >
                  Download
                  <span>↓</span>
                </button>
              ) : (
                <div style={{ color: '#a0a0a0' }}>Coming soon</div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
