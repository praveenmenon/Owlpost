import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateNotification } from './UpdateNotification';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type UpdateInfo = { version: string; releaseNotes?: string };

describe('UpdateNotification ready-to-install guards', () => {
  let container: HTMLDivElement;
  let root: Root;
  let onUpdateChecking: (() => void) | null = null;
  let onUpdateAvailable: ((info: UpdateInfo) => void) | null = null;
  let onUpdateNotAvailable: (() => void) | null = null;
  let onUpdateDownloaded: ((info: UpdateInfo) => void) | null = null;
  let onUpdateError: ((error: string) => void) | null = null;
  let onDownloadProgress: (() => void) | null = null;

  beforeEach(() => {
    localStorage.clear();
    onUpdateChecking = null;
    onUpdateAvailable = null;
    onUpdateNotAvailable = null;
    onUpdateDownloaded = null;
    onUpdateError = null;
    onDownloadProgress = null;

    (window as Window & { dh?: unknown }).dh = {
      isUpdateNewer: vi.fn(async () => true),
      checkForUpdates: vi.fn(),
      restartAndInstall: vi.fn(),
      onUpdateChecking: (cb: () => void) => {
        onUpdateChecking = cb;
        return () => {
          onUpdateChecking = null;
        };
      },
      onUpdateAvailable: (cb: (info: UpdateInfo) => void) => {
        onUpdateAvailable = cb;
        return () => {
          onUpdateAvailable = null;
        };
      },
      onUpdateNotAvailable: (cb: () => void) => {
        onUpdateNotAvailable = cb;
        return () => {
          onUpdateNotAvailable = null;
        };
      },
      onDownloadProgress: (cb: () => void) => {
        onDownloadProgress = cb;
        return () => {
          onDownloadProgress = null;
        };
      },
      onUpdateDownloaded: (cb: (info: UpdateInfo) => void) => {
        onUpdateDownloaded = cb;
        return () => {
          onUpdateDownloaded = null;
        };
      },
      onUpdateError: (cb: (error: string) => void) => {
        onUpdateError = cb;
        return () => {
          onUpdateError = null;
        };
      },
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    delete (window as Window & { dh?: unknown }).dh;
    localStorage.clear();
  });

  async function mountAndDownloadUpdate() {
    await act(async () => {
      root.render(<UpdateNotification />);
    });

    expect(onUpdateDownloaded).not.toBeNull();

    await act(async () => {
      await onUpdateDownloaded!({ version: '1.2.3' });
    });

    expect(container.textContent).toContain('Install Now');
    expect(container.textContent).toContain('v1.2.3');
  }

  it('keeps Install Now visible when a background check starts while downloaded', async () => {
    await mountAndDownloadUpdate();

    await act(async () => {
      onUpdateChecking?.();
    });

    expect(container.textContent).toContain('Install Now');
    expect(container.textContent).toContain('v1.2.3');
  });

  it('keeps Install Now visible when update-available fires while downloaded', async () => {
    await mountAndDownloadUpdate();

    await act(async () => {
      onUpdateAvailable?.({ version: '1.2.3' });
    });

    expect(container.textContent).toContain('Install Now');
  });

  it('keeps Install Now visible when update-not-available fires while downloaded', async () => {
    await mountAndDownloadUpdate();

    await act(async () => {
      onUpdateNotAvailable?.();
    });

    expect(container.textContent).toContain('Install Now');
  });

  it('keeps Install Now visible when update-error fires while downloaded', async () => {
    await mountAndDownloadUpdate();

    await act(async () => {
      onUpdateError?.('network failed');
    });

    expect(container.textContent).toContain('Install Now');
    expect(container.textContent).not.toContain('network failed');
  });

  it('keeps Install Now visible when download-progress fires while downloaded', async () => {
    await mountAndDownloadUpdate();

    await act(async () => {
      onDownloadProgress?.();
    });

    expect(container.textContent).toContain('Install Now');
  });
});
