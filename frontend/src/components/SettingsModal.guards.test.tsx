import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsModal } from './SettingsModal';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type UpdateInfo = { version: string; releaseNotes?: string };

describe('SettingsModal ready-to-install guards', () => {
  let container: HTMLDivElement;
  let root: Root;
  let onUpdateNotAvailable: (() => void) | null = null;
  let onUpdateDownloaded: ((info: UpdateInfo) => void) | null = null;
  let onUpdateError: ((error: string) => void) | null = null;

  beforeEach(() => {
    localStorage.clear();
    onUpdateNotAvailable = null;
    onUpdateDownloaded = null;
    onUpdateError = null;

    // jsdom does not implement Element.scrollTo
    HTMLElement.prototype.scrollTo = vi.fn() as typeof HTMLElement.prototype.scrollTo;

    (window as Window & { dh?: unknown }).dh = {
      platform: 'desktop',
      getAppVersion: vi.fn(async () => '1.0.0'),
      getAutoDownloadUpdate: vi.fn(async () => true),
      setAutoDownloadUpdate: vi.fn(async () => undefined),
      checkForUpdates: vi.fn(async () => undefined),
      restartAndInstall: vi.fn(),
      onUpdateDownloaded: (cb: (info: UpdateInfo) => void) => {
        onUpdateDownloaded = cb;
        return () => {
          onUpdateDownloaded = null;
        };
      },
      onUpdateNotAvailable: (cb: () => void) => {
        onUpdateNotAvailable = cb;
        return () => {
          onUpdateNotAvailable = null;
        };
      },
      onUpdateError: (cb: (error: string) => void) => {
        onUpdateError = cb;
        return () => {
          onUpdateError = null;
        };
      },
      onUpdateChecking: () => () => {},
      onUpdateCheckQueued: () => () => {},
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

  async function openUpdateTabWithPendingDownload() {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <SettingsModal isOpen onClose={() => {}} />
        </MemoryRouter>,
      );
    });

    expect(onUpdateDownloaded).not.toBeNull();

    await act(async () => {
      onUpdateDownloaded!({ version: '1.2.3', releaseNotes: 'Fixes' });
    });

    const updateTab = Array.from(container.querySelectorAll('button')).find((btn) =>
      Array.from(btn.querySelectorAll('span')).some((span) => span.textContent === 'Update'),
    );
    expect(updateTab).toBeTruthy();

    await act(async () => {
      updateTab!.click();
    });

    expect(container.textContent).toContain('Version 1.2.3 is ready to install');
    expect(container.textContent).not.toContain("You're on the latest version");
  }

  it('does not show latest-version copy when update-not-available fires with pending update', async () => {
    await openUpdateTabWithPendingDownload();

    expect(onUpdateNotAvailable).not.toBeNull();

    await act(async () => {
      onUpdateNotAvailable?.();
    });

    expect(container.textContent).toContain('Version 1.2.3 is ready to install');
    expect(container.textContent).not.toContain("You're on the latest version");
  });

  it('does not show error copy when update-error fires with pending update', async () => {
    await openUpdateTabWithPendingDownload();

    expect(onUpdateError).not.toBeNull();

    await act(async () => {
      onUpdateError?.('network failed');
    });

    expect(container.textContent).toContain('Version 1.2.3 is ready to install');
    expect(container.textContent).not.toContain('network failed');
    expect(container.textContent).not.toContain("Couldn't check for updates");
  });
});
