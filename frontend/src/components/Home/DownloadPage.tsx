import React, { useEffect } from 'react';
import { useParams, Link, Navigate } from 'react-router-dom';
import { Download, Monitor, Cpu, HardDrive } from 'lucide-react';
import { trackDownloadClick } from '../../analytics';
import { SEO } from '../SEO';
import { LOGO_SRC, LOGO_SRCSET } from '../../lib/logo';
import { Footer } from './Footer';

type LatestReleaseAsset = {
  id: number;
  name: string;
  size: number;
};

type LatestReleaseResponse = {
  version: string;
  tag: string;
  assets: LatestReleaseAsset[];
};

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

const AVAILABLE_PLATFORMS = ['mac', 'windows'] as const;

export const DownloadPage: React.FC = () => {
  const { platform } = useParams<{ platform: string }>();
  const isDesktop = Boolean((window as any).dh?.platform === 'desktop');

  useEffect(() => {
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { window.scrollTo(0, 0); }
  }, []);

  if (platform && !AVAILABLE_PLATFORMS.includes(platform as any)) {
    return <Navigate to="/download" replace />;
  }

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
      const release = (await response.json()) as LatestReleaseResponse;
      const version = String(release.version || '').trim();

      const assets = Array.isArray(release.assets) ? release.assets : [];

      const pickAssetName = (): string | undefined => {
        if (!platform) return undefined;

        if (platform === 'mac') {
          const arch = downloadId === 'apple-silicon' ? 'arm64' : 'x64';
          // Prefer the dmg for the selected arch.
          return (
            assets.find((a) => a.name.endsWith(`-${arch}.dmg`))?.name ??
            assets.find((a) => a.name.includes(`-${arch}.`) && a.name.endsWith('.dmg'))?.name ??
            assets.find((a) => a.name.endsWith('.dmg'))?.name
          );
        }

        if (platform === 'windows') {
          // electron-builder artifactName: Owlpost-${version}-${arch}.${ext}
          // Prefer x64 exe, then any exe.
          return (
            assets.find((a) => a.name.endsWith('-x64.exe'))?.name ??
            assets.find((a) => a.name.endsWith('.exe'))?.name
          );
        }

        if (platform === 'linux') {
          // Prefer x64 AppImage, then any AppImage.
          return (
            assets.find((a) => a.name.endsWith('-x64.AppImage'))?.name ??
            assets.find((a) => a.name.endsWith('.AppImage'))?.name
          );
        }

        return undefined;
      };

      const assetName = pickAssetName();
      
      if (assetName) {
        // Track download click
        const platformKey = platform === 'mac' ? 'mac' : platform === 'windows' ? 'windows' : platform === 'linux' ? 'linux' : 'unknown';
        trackDownloadClick(platformKey as 'mac' | 'windows' | 'linux' | 'unknown', 'download_page');
        
        const downloadUrl = `${base}/api/releases/download?name=${encodeURIComponent(assetName)}`;
        window.open(downloadUrl, '_blank');
      } else {
        alert(`Download not available for ${platform}/${downloadId}${version ? ` (v${version})` : ''}`);
      }
    } catch (error) {
      console.error('Failed to fetch release info:', error);
      alert('Unable to fetch download information. Please try again later.');
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-fg">
      <SEO
        title={`Download Owlpost for ${platformTitle} - Free Protobuf/gRPC API Client`}
        description={`Download Owlpost, the free desktop app for testing Protobuf and gRPC APIs, on ${platform ? platformTitle : 'macOS, Windows, and Linux'}.`}
        path={platform ? `/download/${platform}` : '/download'}
      />
      <header className="border-b border-border bg-[#0a0a0b]">
        <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between">
          <Link
            to={isDesktop ? '/app' : '/home'}
            aria-label="Owlpost"
            className="flex items-center font-bold text-xl text-fg no-underline"
          >
            <img
              src={LOGO_SRC}
              srcSet={LOGO_SRCSET}
              sizes="48px"
              alt=""
              className="h-12 w-12"
            />
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-8 py-12">
        <div className="text-center mb-12">
          <h1 className="text-3xl md:text-4xl font-bold mb-4">
            Download Owlpost for {platformTitle}
          </h1>
          <p className="text-lg text-muted max-w-2xl mx-auto">
            Get the full Owlpost experience with our native desktop application.
            Fast, secure, and automatically updated.
          </p>
        </div>

        {/* App Screenshot */}
        <div className="mb-12">
          <div className="relative max-w-2xl mx-auto">
            <img
              src="/assets/app-hero-dark.png"
              alt="Owlpost Desktop App"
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
                  <div
                    className="mb-3 inline-block rounded-md px-3 py-1.5 text-xs font-semibold"
                    style={{
                      background: 'rgba(16, 185, 129, 0.15)',
                      color: '#10b981',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                    }}
                  >
                    ✓ Available Now
                  </div>
                  <div className="h-12 w-12 rounded-lg bg-accent/10 flex items-center justify-center mx-auto mb-3">
                    <img
                      src="/assets/owlpost_logo/mac/mac_brand.svg"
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
                  <div
                    className="mb-3 inline-block rounded-md px-3 py-1.5 text-xs font-semibold"
                    style={{
                      background: 'rgba(16, 185, 129, 0.15)',
                      color: '#10b981',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                    }}
                  >
                    ✓ Available Now
                  </div>
                  <div className="h-12 w-12 rounded-lg bg-accent/10 flex items-center justify-center mx-auto mb-3">
                    <img
                      src="/assets/owlpost_logo/win/windows_brand.svg"
                      alt="Windows logo"
                      className="h-6 w-6"
                    />
                  </div>
                  <h3 className="font-semibold mb-2">Windows</h3>
                  <p className="text-sm text-muted">Windows 10/11</p>
                </div>
              </Link>

              <div
                className="p-6 rounded-2xl bg-card border border-border transition-all duration-200 cursor-default"
                style={{ opacity: 0.6 }}
              >
                <div className="text-center">
                  <div
                    className="mb-3 inline-block rounded-md px-3 py-1.5 text-xs font-semibold"
                    style={{
                      background: 'rgba(251, 191, 36, 0.15)',
                      color: '#fbbf24',
                      border: '1px solid rgba(251, 191, 36, 0.3)',
                    }}
                  >
                    Coming Q3 2026
                  </div>
                  <div className="h-12 w-12 rounded-lg bg-accent/10 flex items-center justify-center mx-auto mb-3">
                    <img
                      src="/assets/owlpost_logo/linux/linux_brand.svg"
                      alt="Linux logo"
                      className="h-6 w-6"
                      style={{ filter: 'grayscale(1) brightness(0.7)' }}
                    />
                  </div>
                  <h3 className="font-semibold mb-2">Linux</h3>
                  <p className="text-sm text-muted">AppImage</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Features */}
        <div className="mt-16 pt-12 border-t border-border">
          <h2 className="text-xl font-semibold text-center mb-8">Why choose Owlpost Desktop?</h2>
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
      </main>
      <Footer />
    </div>
  );
};