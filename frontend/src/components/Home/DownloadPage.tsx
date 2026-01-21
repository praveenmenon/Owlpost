import React from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, Download, Monitor, Cpu, HardDrive } from 'lucide-react';
import { trackDownloadClick } from '../../analytics';

interface DownloadOption {
  id: string;
  name: string;
  description: string;
  size: string;
  url?: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface PlatformDownloads {
  [key: string]: DownloadOption[];
}

const downloads: PlatformDownloads = {
  mac: [
    {
      id: 'apple-silicon',
      name: 'Apple Silicon (M1/M2/M3)',
      description: 'Optimized for Apple Silicon Macs',
      size: '~85 MB',
      icon: Cpu,
    },
    {
      id: 'intel',
      name: 'Intel x64',
      description: 'Compatible with Intel-based Macs',
      size: '~85 MB',
      icon: HardDrive,
    },
  ],
  windows: [
    {
      id: 'windows',
      name: 'Windows Installer',
      description: 'Windows 10/11 (64-bit)',
      size: '~75 MB',
      icon: Monitor,
    },
  ],
  linux: [
    {
      id: 'appimage',
      name: 'AppImage',
      description: 'Universal Linux package',
      size: '~80 MB',
      icon: Monitor,
    },
  ],
};

export const DownloadPage: React.FC = () => {
  const { platform } = useParams<{ platform: string }>();
  
  const platformDownloads = platform ? downloads[platform] : [];
  const platformTitle = platform ? platform.charAt(0).toUpperCase() + platform.slice(1) : 'Download';
  
  const handleDownload = async (downloadId: string) => {
    try {
      // Fetch latest release info via our backend (handles private repo token)
      const { crossFetch } = await import('../../platform/transport');
      const { getApiBase } = await import('../../lib/config');
      const base = getApiBase();
      const response = await crossFetch(`${base}/api/releases/latest`, { credentials: 'include' });
      if (!response.ok) throw new Error('latest release fetch failed');
      const release = await response.json() as any;
      const version = (release.version || '').toString();
      
      // Construct GitHub Release URLs
      // Download through backend which proxies private GitHub assets
      let assetName = '';
      
      if (platform === 'mac') {
        if (downloadId === 'apple-silicon') {
          // For Apple Silicon, we need the arm64 build
          assetName = `DataHopper-${version}-arm64.dmg`;
        } else if (downloadId === 'intel') {
          // For Intel, we need the x64 build  
          assetName = `DataHopper-${version}-x64.dmg`;
        }
      } else if (platform === 'windows') {
        assetName = `DataHopper-Setup-${version}.exe`;
      } else if (platform === 'linux') {
        assetName = `DataHopper-${version}.AppImage`;
      }
      
      if (assetName) {
        // Track download click
        const platformKey = platform === 'mac' ? 'mac' : platform === 'windows' ? 'windows' : platform === 'linux' ? 'linux' : 'unknown';
        trackDownloadClick(platformKey as 'mac' | 'windows' | 'linux' | 'unknown', 'download_page');
        
        const downloadUrl = `/api/releases/download?name=${encodeURIComponent(assetName)}`;
        window.open(downloadUrl, '_blank');
      } else {
        alert(`Download not available for ${platform}/${downloadId}`);
      }
    } catch (error) {
      console.error('Failed to fetch release info:', error);
      alert('Unable to fetch download information. Please try again later.');
    }
  };

  return (
    <div className="min-h-screen bg-bg text-fg">
      <div className="mx-auto max-w-4xl px-6 py-12">
        {/* Header */}
        <div className="mb-8">
          <Link 
            to="/" 
            className="inline-flex items-center gap-2 text-sm text-muted hover:text-accent transition-colors mb-6"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </Link>
          
          <div className="text-center">
            <h1 className="text-3xl md:text-4xl font-bold mb-4">
              Download DataHopper for {platformTitle}
            </h1>
            <p className="text-lg text-muted max-w-2xl mx-auto">
              Get the full DataHopper experience with our native desktop application. 
              Fast, secure, and automatically updated.
            </p>
          </div>
        </div>

        {/* App Screenshot */}
        <div className="mb-12">
          <div className="relative max-w-2xl mx-auto">
            <img
              src="/assets/app-hero-dark.png"
              alt="DataHopper Desktop App"
              className="w-full rounded-2xl shadow-2xl border border-border"
            />
            <div className="absolute inset-0 rounded-2xl bg-gradient-to-t from-black/20 to-transparent" />
          </div>
        </div>

        {/* Download Options */}
        {platform && platformDownloads.length > 0 ? (
          <div className="space-y-6">
            <h2 className="text-xl font-semibold text-center mb-8">
              Choose your download option
            </h2>
            
            <div className="grid gap-4">
              {platformDownloads.map((download) => {
                const Icon = download.icon;
                return (
                  <div
                    key={download.id}
                    className="flex items-center justify-between p-6 rounded-2xl bg-card border border-border hover:border-accent/50 transition-all duration-200"
                  >
                    <div className="flex items-center gap-4">
                      <div className="h-12 w-12 rounded-lg bg-accent/10 text-accent flex items-center justify-center">
                        <Icon className="h-6 w-6" />
                      </div>
                      <div>
                        <h3 className="font-semibold">{download.name}</h3>
                        <p className="text-sm text-muted">{download.description}</p>
                      </div>
                    </div>
                    
                    <button
                      onClick={() => handleDownload(download.id)}
                      className="flex items-center gap-2 px-6 py-3 bg-accent text-accent-contrast rounded-lg hover:bg-accent/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                    >
                      <Download className="h-4 w-4" />
                      Download
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* Platform selector for generic /download route */
          <div className="text-center">
            <h2 className="text-xl font-semibold mb-8">Select your platform</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-2xl mx-auto">
              <Link
                to="/download/mac"
                className="p-6 rounded-2xl bg-card border border-border hover:border-accent/50 transition-all duration-200 hover:shadow-lg hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <div className="text-center">
                  <div className="h-12 w-12 rounded-lg bg-accent/10 flex items-center justify-center mx-auto mb-3">
                    <img 
                      src="/assets/datahopper_logo/mac/mac_brand.svg" 
                      alt="macOS logo"
                      className="h-6 w-6"
                    />
                  </div>
                  <h3 className="font-semibold mb-2">macOS</h3>
                  <p className="text-sm text-muted">Apple Silicon & Intel</p>
                </div>
              </Link>
              
              <Link
                to="/download/windows"
                className="p-6 rounded-2xl bg-card border border-border hover:border-accent/50 transition-all duration-200 hover:shadow-lg hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <div className="text-center">
                  <div className="h-12 w-12 rounded-lg bg-accent/10 flex items-center justify-center mx-auto mb-3">
                    <img 
                      src="/assets/datahopper_logo/win/windows_brand.svg" 
                      alt="Windows logo"
                      className="h-6 w-6"
                    />
                  </div>
                  <h3 className="font-semibold mb-2">Windows</h3>
                  <p className="text-sm text-muted">Windows 10/11</p>
                </div>
              </Link>
              
              <Link
                to="/download/linux"
                className="p-6 rounded-2xl bg-card border border-border hover:border-accent/50 transition-all duration-200 hover:shadow-lg hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <div className="text-center">
                  <div className="h-12 w-12 rounded-lg bg-accent/10 flex items-center justify-center mx-auto mb-3">
                    <img 
                      src="/assets/datahopper_logo/linux/linux_brand.svg" 
                      alt="Linux logo"
                      className="h-6 w-6"
                    />
                  </div>
                  <h3 className="font-semibold mb-2">Linux</h3>
                  <p className="text-sm text-muted">AppImage</p>
                </div>
              </Link>
            </div>
          </div>
        )}

        {/* Features */}
        <div className="mt-16 pt-12 border-t border-border">
          <h2 className="text-xl font-semibold text-center mb-8">Why choose DataHopper Desktop?</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="text-center">
              <div className="h-12 w-12 rounded-lg bg-accent/10 text-accent flex items-center justify-center mx-auto mb-4">
                <Download className="h-6 w-6" />
              </div>
              <h3 className="font-semibold mb-2">Auto-Updates</h3>
              <p className="text-sm text-muted">Always get the latest features and security updates automatically</p>
            </div>
            
            <div className="text-center">
              <div className="h-12 w-12 rounded-lg bg-accent/10 text-accent flex items-center justify-center mx-auto mb-4">
                <Monitor className="h-6 w-6" />
              </div>
              <h3 className="font-semibold mb-2">Native Performance</h3>
              <p className="text-sm text-muted">Optimized for your platform with native system integration</p>
            </div>
            
            <div className="text-center">
              <div className="h-12 w-12 rounded-lg bg-accent/10 text-accent flex items-center justify-center mx-auto mb-4">
                <HardDrive className="h-6 w-6" />
              </div>
              <h3 className="font-semibold mb-2">Offline Ready</h3>
              <p className="text-sm text-muted">Work with your protos even when you're not connected to the internet</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};