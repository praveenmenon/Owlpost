import { useEffect, useState } from 'react';
import { Download, RefreshCw, X, AlertCircle } from 'lucide-react';

interface UpdateInfo {
  version: string;
  releaseNotes?: string;
}

interface DownloadProgress {
  percent: number;
  bytesPerSecond: number;
  total: number;
  transferred: number;
}

interface PendingUpdate {
  version: string;
  downloadedAt: number;
  dismissedAt: number;
  dismissCount: number;
}

type UpdateState = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'error';

// Simple semver comparison: returns true if newVersion > currentVersion
function isNewerVersion(currentVersion: string, newVersion: string): boolean {
  const cleanCurrent = currentVersion.replace(/^v/, '');
  const cleanNew = newVersion.replace(/^v/, '');
  
  // Split version and prerelease parts
  const [currentBase, currentPre] = cleanCurrent.split('-');
  const [newBase, newPre] = cleanNew.split('-');
  
  // Compare base version (0.1.42 vs 0.1.41)
  const currentParts = currentBase.split('.').map(Number);
  const newParts = newBase.split('.').map(Number);
  
  for (let i = 0; i < Math.max(currentParts.length, newParts.length); i++) {
    const curr = currentParts[i] || 0;
    const newV = newParts[i] || 0;
    if (newV > curr) return true;
    if (newV < curr) return false;
  }
  
  // Base versions are equal - check prerelease
  // No prerelease (stable) > prerelease (dev/test)
  if (!currentPre && newPre) return false; // stable > prerelease
  if (currentPre && !newPre) return true;   // prerelease < stable
  if (currentPre && newPre && currentPre !== newPre) {
    // Both have prerelease - compare lexicographically
    return newPre > currentPre;
  }
  
  // Versions are identical
  return false;
}

export function UpdateNotification() {
  const [updateState, setUpdateState] = useState<UpdateState>('idle');
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isVisible, setIsVisible] = useState<boolean>(false);

  // Check for pending updates on component mount
  useEffect(() => {
    const checkPendingUpdate = () => {
      try {
        const pendingUpdateStr = localStorage.getItem('dh:pendingUpdate');
        if (pendingUpdateStr) {
          const pendingUpdate: PendingUpdate = JSON.parse(pendingUpdateStr);
          
          // Get current app version (for desktop builds)
          const currentVersion = import.meta.env.VITE_APP_VERSION || '0.0.0';
          
          // Only show update if it's actually newer than current version
          if (isNewerVersion(currentVersion, pendingUpdate.version)) {
            setUpdateState('downloaded');
            setUpdateInfo({ version: pendingUpdate.version });
            setIsVisible(true);
          } else {
            // Clear stale pending update that's not newer than current version
            console.log('Clearing stale pending update:', {
              current: currentVersion,
              pending: pendingUpdate.version
            });
            localStorage.removeItem('dh:pendingUpdate');
          }
        }
      } catch (error) {
        console.error('Error checking pending update:', error);
      }
    };

    checkPendingUpdate();
  }, []);

  useEffect(() => {
    if (!window.dh) return;

    const { dh } = window;

    dh.onUpdateChecking(() => {
      setUpdateState('checking');
      setIsVisible(true);
    });

    dh.onUpdateAvailable((info: UpdateInfo) => {
      setUpdateState('available');
      setUpdateInfo(info);
      setIsVisible(true);
    });

    dh.onUpdateNotAvailable(() => {
      setUpdateState('idle');
      setIsVisible(false);
    });

    dh.onDownloadProgress((progress: DownloadProgress) => {
      setUpdateState('downloading');
      setDownloadProgress(progress);
      setIsVisible(true);
    });

    dh.onUpdateDownloaded((info: UpdateInfo) => {
      // Get current app version to verify this is actually a newer version
      const currentVersion = import.meta.env.VITE_APP_VERSION || '0.0.0';
      
      // Only show update if it's actually newer than current version
      if (!isNewerVersion(currentVersion, info.version)) {
        console.log('Ignoring downloaded update (not newer than current):', {
          current: currentVersion,
          downloaded: info.version
        });
        // Clear any stale pending update
        localStorage.removeItem('dh:pendingUpdate');
        return;
      }
      
      setUpdateState('downloaded');
      setUpdateInfo(info);
      setIsVisible(true);
      
      // Store pending update info for persistence across restarts
      const pendingUpdate: PendingUpdate = {
        version: info.version,
        downloadedAt: Date.now(),
        dismissedAt: 0,
        dismissCount: 0
      };
      localStorage.setItem('dh:pendingUpdate', JSON.stringify(pendingUpdate));
    });

    dh.onUpdateError((errorMsg: string) => {
      setUpdateState('error');
      setError(errorMsg);
      setIsVisible(true);
    });

    return () => {
      dh.removeAllUpdateListeners();
    };
  }, []);

  const handleRestartAndInstall = () => {
    // Clear pending update since we're installing
    localStorage.removeItem('dh:pendingUpdate');
    window.dh?.restartAndInstall();
  };

  const handleLater = () => {
    // Hide banner for current session but keep update info for next restart
    setIsVisible(false);
    
    // Update pending update info with dismissal details
    try {
      const pendingUpdateStr = localStorage.getItem('dh:pendingUpdate');
      if (pendingUpdateStr) {
        const pendingUpdate: PendingUpdate = JSON.parse(pendingUpdateStr);
        pendingUpdate.dismissedAt = Date.now();
        pendingUpdate.dismissCount = (pendingUpdate.dismissCount || 0) + 1;
        localStorage.setItem('dh:pendingUpdate', JSON.stringify(pendingUpdate));
      }
    } catch (error) {
      console.error('Error updating pending update info:', error);
    }
  };

  const handleCheckForUpdates = () => {
    window.dh?.checkForUpdates();
  };

  const handleDismissError = () => {
    setUpdateState('idle');
    setError(null);
    setIsVisible(false);
  };

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const formatSpeed = (bytesPerSecond: number): string => {
    return formatBytes(bytesPerSecond) + '/s';
  };

  if (!isVisible) {
    return null;
  }

  // Only show in desktop environment
  if (!window.dh) {
    return null;
  }

  return (
    <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
      <div className="pointer-events-auto rounded-md border border-border bg-card px-4 py-3 shadow-lg max-w-md w-full mx-4">
        {updateState === 'checking' && (
          <div className="flex items-center space-x-3">
            <RefreshCw className="h-4 w-4 text-accent animate-spin" />
            <span className="text-sm text-fg">Checking for updates...</span>
          </div>
        )}

        {updateState === 'available' && (
          <div className="flex items-center space-x-3">
            <Download className="h-4 w-4 text-accent" />
            <div className="flex-1">
              <div className="text-sm font-medium text-fg">
                Update Available: v{updateInfo?.version}
              </div>
              <div className="text-xs text-muted">
                Downloading in the background...
              </div>
            </div>
          </div>
        )}

        {updateState === 'downloading' && downloadProgress && (
          <div className="space-y-2">
            <div className="flex items-center space-x-3">
              <Download className="h-4 w-4 text-accent" />
              <div className="flex-1">
                <div className="text-sm font-medium text-fg">
                  Downloading Update...
                </div>
                <div className="text-xs text-muted">
                  {formatSpeed(downloadProgress.bytesPerSecond)} • {formatBytes(downloadProgress.transferred)} / {formatBytes(downloadProgress.total)}
                </div>
              </div>
            </div>
            <div className="w-full bg-border rounded-full h-2">
              <div 
                className="bg-accent h-2 rounded-full transition-all duration-300" 
                style={{ width: `${Math.round(downloadProgress.percent)}%` }}
              />
            </div>
            <div className="text-xs text-muted text-center">
              {Math.round(downloadProgress.percent)}%
            </div>
          </div>
        )}

        {updateState === 'downloaded' && (
          <div className="space-y-3">
            <div className="flex items-start space-x-3">
              <RefreshCw className="h-4 w-4 text-accent mt-0.5" />
              <div className="flex-1">
                <div className="text-sm font-medium text-fg">
                  Update Ready: v{updateInfo?.version}
                </div>
                <div className="text-xs text-muted">
                  Restart the app to install the update
                </div>
              </div>
              <button
                onClick={handleLater}
                className="p-1 rounded hover:bg-accent/10 transition-colors"
                title="Remind me later"
              >
                <X className="h-3 w-3 text-muted" />
              </button>
            </div>
            <div className="flex space-x-2">
              <button
                onClick={handleRestartAndInstall}
                className="flex-1 px-3 py-1.5 text-xs font-medium rounded bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
              >
                Restart & Install
              </button>
              <button
                onClick={handleLater}
                className="px-3 py-1.5 text-xs font-medium rounded border border-border text-fg hover:bg-accent/10 transition-colors"
              >
                Later
              </button>
            </div>
          </div>
        )}

        {updateState === 'error' && (
          <div className="space-y-3">
            <div className="flex items-start space-x-3">
              <AlertCircle className="h-4 w-4 text-danger mt-0.5" />
              <div className="flex-1">
                <div className="text-sm font-medium text-fg">
                  Update Error
                </div>
                <div className="text-xs text-muted">
                  {error || 'Failed to check for updates'}
                </div>
              </div>
              <button
                onClick={handleDismissError}
                className="p-1 rounded hover:bg-accent/10 transition-colors"
                title="Dismiss"
              >
                <X className="h-3 w-3 text-muted" />
              </button>
            </div>
            <div className="flex space-x-2">
              <button
                onClick={handleCheckForUpdates}
                className="flex-1 px-3 py-1.5 text-xs font-medium rounded border border-border text-fg hover:bg-accent/10 transition-colors"
              >
                Try Again
              </button>
              <button
                onClick={handleDismissError}
                className="px-3 py-1.5 text-xs font-medium rounded text-muted hover:text-fg transition-colors"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {updateState === 'idle' && (
          <div className="flex items-center space-x-3">
            <RefreshCw className="h-4 w-4 text-muted" />
            <div className="flex-1">
              <div className="text-sm text-fg">
                Check for Updates
              </div>
            </div>
            <button
              onClick={handleCheckForUpdates}
              className="px-3 py-1.5 text-xs font-medium rounded border border-border text-fg hover:bg-accent/10 transition-colors"
            >
              Check Now
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
