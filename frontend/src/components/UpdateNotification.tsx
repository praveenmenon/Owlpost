import { useEffect, useRef, useState } from 'react';
import { Gift, AlertCircle } from 'lucide-react';

interface UpdateInfo {
  version: string;
  releaseNotes?: string;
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
  
  // Split version and prerelease parts (handle multiple dashes by joining the rest)
  const currentSplit = cleanCurrent.split('-');
  const newSplit = cleanNew.split('-');
  const currentBase = currentSplit[0];
  const currentPre = currentSplit.slice(1).join('-');
  const newBase = newSplit[0];
  const newPre = newSplit.slice(1).join('-');
  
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
    // Both have prerelease - extract any numeric suffix for comparison
    // e.g., "dev" vs "dev", "52" vs "53", "alpha.1" vs "alpha.2"
    const currentPreNum = parseInt(currentPre.match(/\d+/)?.[0] || '0', 10);
    const newPreNum = parseInt(newPre.match(/\d+/)?.[0] || '0', 10);
    
    // If both have numeric parts, compare numerically
    if (currentPreNum > 0 || newPreNum > 0) {
      return newPreNum > currentPreNum;
    }
    
    // Otherwise, compare lexicographically
    return newPre > currentPre;
  }
  
  // Versions are identical
  return false;
}

export function UpdateNotification() {
  const [updateState, setUpdateState] = useState<UpdateState>('idle');
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isVisible, setIsVisible] = useState<boolean>(false);
  const updateStateRef = useRef<UpdateState>(updateState);
  updateStateRef.current = updateState;

  // Check for pending updates on component mount
  useEffect(() => {
    const checkPendingUpdate = async () => {
      try {
        const pendingUpdateStr = localStorage.getItem('dh:pendingUpdate');
        if (!pendingUpdateStr) return;
        const pendingUpdate: PendingUpdate = JSON.parse(pendingUpdateStr);

        // Prefer runtime check via main process
        if (window.dh?.isUpdateNewer) {
          const newer = await window.dh.isUpdateNewer(pendingUpdate.version);
          if (newer) {
            setUpdateState('downloaded');
            setUpdateInfo({ version: pendingUpdate.version });
            setIsVisible(true);
          } else {
            localStorage.removeItem('dh:pendingUpdate');
          }
          return;
        }

        // Fallback to local comparison if desktop helpers are unavailable
        const currentVersion = '0.0.0';
        if (isNewerVersion(currentVersion, pendingUpdate.version)) {
          setUpdateState('downloaded');
          setUpdateInfo({ version: pendingUpdate.version });
          setIsVisible(true);
        } else {
          localStorage.removeItem('dh:pendingUpdate');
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

    const unsubscribeUpdateChecking = dh.onUpdateChecking(() => {
      // Don't hide Install Now during background re-checks
      if (updateStateRef.current === 'downloaded') {
        return;
      }
      setUpdateState('checking');
      setError(null);
      // Don't show UI during checking
      setIsVisible(false);
    });

    const unsubscribeUpdateAvailable = dh.onUpdateAvailable((info: UpdateInfo) => {
      // Don't hide Install Now during background re-checks
      if (updateStateRef.current === 'downloaded') {
        return;
      }
      setUpdateState('available');
      setUpdateInfo(info);
      setError(null);
      // Don't show UI when update is available, let it download silently
      setIsVisible(false);
    });

    const unsubscribeUpdateNotAvailable = dh.onUpdateNotAvailable(() => {
      // Don't clear Install Now if a later check reports no update
      if (updateStateRef.current === 'downloaded') {
        return;
      }
      setUpdateState('idle');
      setError(null);
      setIsVisible(false);
    });

    const unsubscribeDownloadProgress = dh.onDownloadProgress(() => {
      // Don't hide Install Now if a background re-check re-downloads
      if (updateStateRef.current === 'downloaded') {
        return;
      }
      setUpdateState('downloading');
      setError(null);
      // Don't show UI during download, let it happen silently
      setIsVisible(false);
    });

    const unsubscribeUpdateDownloaded = dh.onUpdateDownloaded(async (info: UpdateInfo) => {
      // Only show update if it's actually newer than current version
      let newer = false;
      try {
        if (window.dh?.isUpdateNewer) {
          newer = await window.dh.isUpdateNewer(info.version);
        } else {
          // Extremely defensive fallback (should not be used in desktop)
          newer = isNewerVersion('0.0.0', info.version);
        }
      } catch {
        newer = false;
      }

      if (!newer) {
        // Clear any stale pending update
        localStorage.removeItem('dh:pendingUpdate');
        return;
      }
      
      setUpdateState('downloaded');
      setUpdateInfo(info);
      setError(null);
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

    const unsubscribeUpdateError = dh.onUpdateError((errorMsg: string) => {
      // Never replace Install Now with an error toast
      if (updateStateRef.current === 'downloaded') {
        return;
      }
      setUpdateState('error');
      setError(errorMsg || "Couldn't check for updates. Check your connection and try again.");
      setIsVisible(true);
    });

    return () => {
      unsubscribeUpdateChecking();
      unsubscribeUpdateAvailable();
      unsubscribeUpdateNotAvailable();
      unsubscribeDownloadProgress();
      unsubscribeUpdateDownloaded();
      unsubscribeUpdateError();
    };
  }, []);

  const handleRestartAndInstall = () => {
    // Clear pending update since we're installing
    localStorage.removeItem('dh:pendingUpdate');
    // Pass update info so main process can save it for post-restart release notes modal
    window.dh?.restartAndInstall(updateInfo ? { 
      version: updateInfo.version, 
      releaseNotes: updateInfo.releaseNotes 
    } : undefined);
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

  if (!isVisible) {
    return null;
  }

  // Only show in desktop environment
  if (!window.dh) {
    return null;
  }

  return (
    <div className="fixed bottom-4 right-4 z-50 animate-in slide-in-from-bottom-2 fade-in duration-300">
      <div className="rounded-lg border border-border bg-card shadow-xl">
        {updateState === 'downloaded' && (
          <div className="flex items-center gap-3 px-4 py-3">
            <Gift className="h-5 w-5 text-accent flex-shrink-0" />
            <span className="text-sm text-fg whitespace-nowrap">
              New update available: v{updateInfo?.version}
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <button
                onClick={handleLater}
                className="px-3 py-1.5 text-sm rounded text-muted hover:text-fg hover:bg-accent/10 transition-colors"
              >
                Later
              </button>
              <button
                onClick={handleRestartAndInstall}
                className="px-4 py-1.5 text-sm font-medium rounded bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
              >
                Install Now
              </button>
            </div>
          </div>
        )}

        {updateState === 'error' && (
          <div className="flex items-center gap-3 px-4 py-3">
            <AlertCircle className="h-5 w-5 text-danger flex-shrink-0" />
            <span className="text-sm text-fg">
              {error || 'Failed to check for updates'}
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <button
                onClick={handleCheckForUpdates}
                className="px-3 py-1.5 text-sm rounded text-muted hover:text-fg hover:bg-accent/10 transition-colors"
              >
                Try Again
              </button>
              <button
                onClick={handleDismissError}
                className="px-4 py-1.5 text-sm font-medium rounded bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
