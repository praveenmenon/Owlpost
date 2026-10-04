import { useEffect, useRef, useState } from 'react';
import { Gift, AlertCircle } from 'lucide-react';
import {
  clearPendingUpdateToast,
  createPendingUpdateToast,
  isNewerVersion,
  readPendingUpdateToast,
  recordPendingUpdateDismiss,
  writePendingUpdateToast,
} from '../lib/pendingUpdateToast';

interface UpdateInfo {
  version: string;
  releaseNotes?: string;
}

type UpdateState = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'error';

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
        const pendingUpdate = readPendingUpdateToast();
        if (!pendingUpdate) return;

        // Prefer runtime check via main process
        if (window.dh?.isUpdateNewer) {
          const newer = await window.dh.isUpdateNewer(pendingUpdate.version);
          if (newer) {
            setUpdateState('downloaded');
            setUpdateInfo({ version: pendingUpdate.version });
            setIsVisible(true);
          } else {
            clearPendingUpdateToast();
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
          clearPendingUpdateToast();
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
        clearPendingUpdateToast();
        return;
      }
      
      setUpdateState('downloaded');
      setUpdateInfo(info);
      setError(null);
      setIsVisible(true);
      
      writePendingUpdateToast(createPendingUpdateToast(info.version));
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
    clearPendingUpdateToast();
    // Pass update info so main process can save it for post-restart release notes modal
    window.dh?.restartAndInstall(updateInfo ? { 
      version: updateInfo.version, 
      releaseNotes: updateInfo.releaseNotes 
    } : undefined);
  };

  const handleLater = () => {
    // Hide banner for current session but keep update info for next restart
    setIsVisible(false);
    
    try {
      const pendingUpdate = readPendingUpdateToast();
      if (pendingUpdate) {
        writePendingUpdateToast(recordPendingUpdateDismiss(pendingUpdate));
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
                className="px-3 py-1.5 text-sm rounded-sm text-muted hover:text-fg hover:bg-accent/10 transition-colors"
              >
                Later
              </button>
              <button
                onClick={handleRestartAndInstall}
                className="px-4 py-1.5 text-sm font-medium rounded-sm bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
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
                className="px-3 py-1.5 text-sm rounded-sm text-muted hover:text-fg hover:bg-accent/10 transition-colors"
              >
                Try Again
              </button>
              <button
                onClick={handleDismissError}
                className="px-4 py-1.5 text-sm font-medium rounded-sm bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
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
