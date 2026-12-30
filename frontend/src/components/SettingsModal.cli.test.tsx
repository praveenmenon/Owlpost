import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsModal } from './SettingsModal';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('SettingsModal CLI tab', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    HTMLElement.prototype.scrollTo = vi.fn() as typeof HTMLElement.prototype.scrollTo;

    (window as Window & { dh?: unknown }).dh = {
      platform: 'desktop',
      getAppVersion: vi.fn(async () => '1.0.0'),
      getCliInstallStatus: vi.fn(async () => ({
        state: 'not_installed',
        installedPath: null,
        conflictPath: null,
        pathHint: null,
        message: 'The owlpost command is not installed.',
        canInstall: true,
        canRepair: false,
        canUninstall: false,
        method: 'copy',
      })),
      installCliCommand: vi.fn(),
      repairCliCommand: vi.fn(),
      uninstallCliCommand: vi.fn(),
      onUpdateDownloaded: () => () => {},
      onUpdateNotAvailable: () => () => {},
      onUpdateError: () => () => {},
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

  it('offers install from the CLI tab', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <SettingsModal isOpen onClose={() => {}} />
        </MemoryRouter>,
      );
    });

    const cliTab = Array.from(container.querySelectorAll('button')).find((btn) =>
      Array.from(btn.querySelectorAll('span')).some((span) => span.textContent === 'CLI'),
    );
    expect(cliTab).toBeTruthy();

    await act(async () => {
      cliTab!.click();
    });

    expect(container.textContent).toContain('Install the owlpost command');
    expect(container.textContent).toContain('Install owlpost command');
  });
});
