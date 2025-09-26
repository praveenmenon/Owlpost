import React from 'react';
import { Link } from 'react-router-dom';
import { Monitor } from 'lucide-react';

interface PlatformInfo {
  name: string;
  logoPath: string;
  path: string;
}

const platforms: PlatformInfo[] = [
  { name: 'macOS', logoPath: '/assets/datahopper_logo/mac/mac_brand.svg', path: '/download/mac' },
  { name: 'Windows', logoPath: '/assets/datahopper_logo/win/windows_brand.svg', path: '/download/windows' },
  { name: 'Linux', logoPath: '/assets/datahopper_logo/linux/linux_brand.svg', path: '/download/linux' },
];

export const DesktopDownload: React.FC = () => {
  const detectPlatform = (): string => {
    const userAgent = navigator.userAgent.toLowerCase();
    if (userAgent.includes('mac')) return '/download/mac';
    if (userAgent.includes('win')) return '/download/windows';
    if (userAgent.includes('linux')) return '/download/linux';
    return '/download'; // fallback to generic download page
  };

  const handlePlatformClick = () => {
    // Detect user's platform and redirect accordingly
    const detectedPath = detectPlatform();
    window.location.href = detectedPath;
  };

  return (
    <section className="bg-bg text-fg">
      <div className="mx-auto max-w-7xl px-6 py-12">
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-2 mb-4">
            <Monitor className="h-6 w-6 text-accent" />
            <h2 className="text-2xl md:text-3xl font-bold">Download Desktop App</h2>
          </div>
          <p className="text-muted text-lg max-w-2xl mx-auto">
            Get the full DataHopper experience with our native desktop application. 
            Available for all major platforms with automatic updates.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-4xl mx-auto">
          {platforms.map((platform) => (
            <button
              key={platform.name}
              onClick={handlePlatformClick}
              className="group relative p-6 rounded-2xl bg-card border border-border hover:border-accent/50 transition-all duration-200 hover:shadow-lg hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <div className="flex flex-col items-center text-center">
                <div className="h-16 w-16 rounded-xl bg-accent/10 flex items-center justify-center mb-4 group-hover:bg-accent/20 transition-colors">
                  <img 
                    src={platform.logoPath} 
                    alt={`${platform.name} logo`}
                    className="h-8 w-8"
                  />
                </div>
                <h3 className="text-lg font-semibold mb-2">{platform.name}</h3>
                <p className="text-sm text-muted mb-4">
                  {platform.name === 'macOS' && 'Apple Silicon & Intel'}
                  {platform.name === 'Windows' && 'Windows 10/11 support'}
                  {platform.name === 'Linux' && 'AppImage for all distributions'}
                </p>
              </div>
            </button>
          ))}
        </div>

        <div className="text-center mt-8">
          <Link 
            to="/download" 
            className="inline-flex items-center gap-2 text-sm text-muted hover:text-accent transition-colors"
          >
            View all download options →
          </Link>
        </div>
      </div>
    </section>
  );
};
