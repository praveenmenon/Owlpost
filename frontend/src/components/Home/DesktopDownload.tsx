import React from 'react';
import { trackDownloadClick } from '../../analytics';
import { homeMarketing } from './homeMarketing';
import { homeSectionClass } from './homeSection';

interface PlatformInfo {
  name: string;
  icon: string;
  subtitle: string;
  available: boolean;
}

const platforms: PlatformInfo[] = [
  {
    name: 'macOS',
    icon: '/assets/owlpost_logo/mac/mac_brand.svg',
    subtitle: 'Apple Silicon & Intel',
    available: true,
  },
  {
    name: 'Windows',
    icon: '/assets/owlpost_logo/win/windows_brand.svg',
    subtitle: 'Windows 10 / 11',
    available: true,
  },
  {
    name: 'Linux',
    icon: '/assets/owlpost_logo/linux/linux_brand.svg',
    subtitle: 'All distributions',
    available: false,
  },
];

const handleDownload = (platform: string) => {
  const platformKey = platform === 'macOS' ? 'mac' : platform.toLowerCase() === 'windows' ? 'windows' : platform.toLowerCase() === 'linux' ? 'linux' : 'unknown';
  trackDownloadClick(platformKey as 'mac' | 'windows' | 'linux' | 'unknown', 'home_download_section');

  const platformPath = platform === 'macOS' ? 'mac' : platform.toLowerCase();
  window.location.href = `/download/${platformPath}`;
};

export const DesktopDownload: React.FC = () => {
  return (
    <section
      id="download"
      className={`py-32 px-8 text-center relative ${homeSectionClass('download')}`}
    >
      <div className="mx-auto max-w-[1200px] relative">
        <div className="text-center mb-16">
          <h2 className="mb-5">
            Ready to Simplify Protobuf Testing?
          </h2>
          <p
            className="text-[1.2rem] mb-10 max-w-[700px] mx-auto"
            style={{ color: homeMarketing.muted }}
          >
            Download Owlpost and start testing your APIs in under 2 minutes. Free forever for individuals.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-16">
          {platforms.map((platform) => (
            <div
              key={platform.name}
              className={`mkt-dl-card text-center p-10 rounded-[20px] ${
                platform.available ? 'mkt-dl-card--available' : 'mkt-dl-card--soon'
              }`}
            >
              {platform.available ? (
                <div className="mkt-dl-badge mkt-dl-badge--ok">✓ Available Now</div>
              ) : (
                <div className="mkt-dl-badge mkt-dl-badge--soon">Coming Q3 2026</div>
              )}
              <div className="mb-5 flex justify-center">
                <img
                  src={platform.icon}
                  alt={`${platform.name} logo`}
                  className="h-14 w-14"
                  style={platform.available ? undefined : { filter: 'grayscale(1) opacity(0.55)' }}
                />
              </div>
              <h3 className="text-[1.35rem] font-bold mb-1">{platform.name}</h3>
              <div className="mkt-dl-meta text-[0.9rem] mb-6">{platform.subtitle}</div>
              {platform.available ? (
                <button
                  type="button"
                  onClick={() => handleDownload(platform.name)}
                  className="mkt-dl-btn mkt-btn-primary inline-flex items-center justify-center gap-2"
                >
                  Download
                  <span aria-hidden>↓</span>
                </button>
              ) : (
                <div className="mkt-dl-soon-label">Coming soon</div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
