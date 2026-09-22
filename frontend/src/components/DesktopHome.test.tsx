import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopHome } from './DesktopHome';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../platform/transport', () => ({
  crossFetch: vi.fn(),
}));

vi.mock('../lib/auth', () => ({
  loginViaBackend: vi.fn(),
  signupViaBackend: vi.fn(),
}));

vi.mock('../lib/authMode', () => ({
  setAuthMode: vi.fn(),
}));

vi.mock('../analytics', () => ({
  trackDesktopLoginShown: vi.fn(),
  trackDesktopContinueAsGuest: vi.fn(),
}));

import { crossFetch } from '../platform/transport';
import { loginViaBackend } from '../lib/auth';
import { setAuthMode } from '../lib/authMode';
import { trackDesktopContinueAsGuest, trackDesktopLoginShown } from '../analytics';
import { resetConfigCachesForTests } from '../lib/config';

function LocationProbe({ onPath }: { onPath: (pathname: string) => void }) {
  const location = useLocation();
  onPath(location.pathname);
  return <div data-testid="workspace">workspace</div>;
}

describe('DesktopHome', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    resetConfigCachesForTests();
    vi.mocked(crossFetch).mockReset();
    vi.mocked(loginViaBackend).mockReset();
    vi.mocked(setAuthMode).mockReset();
    vi.mocked(setAuthMode).mockResolvedValue(undefined);
    vi.mocked(trackDesktopLoginShown).mockReset();
    vi.mocked(trackDesktopContinueAsGuest).mockReset();
    (window as any).dh = { platform: 'desktop', os: 'linux', apiBase: '' };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    delete (window as any).dh;
  });

  it('stays on the login screen when the user is not authenticated', async () => {
    vi.mocked(crossFetch).mockResolvedValue({
      ok: true,
      json: async () => ({ authenticated: false }),
    } as Response);

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route path="/home" element={<DesktopHome />} />
            <Route path="/app" element={<div data-testid="workspace">workspace</div>} />
          </Routes>
        </MemoryRouter>,
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('h1')?.textContent).toBe('Welcome to Owlpost');
    expect(trackDesktopLoginShown).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="workspace"]')).toBeNull();
  });

  it('does not auto-redirect to /app when /me fails', async () => {
    vi.mocked(crossFetch).mockRejectedValue(new Error('offline'));

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route path="/home" element={<DesktopHome />} />
            <Route path="/app" element={<div data-testid="workspace">workspace</div>} />
          </Routes>
        </MemoryRouter>,
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('h1')?.textContent).toBe('Welcome to Owlpost');
    expect(container.querySelector('[data-testid="workspace"]')).toBeNull();
  });

  it('redirects to /app when already authenticated', async () => {
    vi.mocked(crossFetch).mockResolvedValue({
      ok: true,
      json: async () => ({ authenticated: true, user: { sub: 'auth0|1' } }),
    } as Response);

    let pathname = '/home';
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route path="/home" element={<DesktopHome />} />
            <Route path="/app" element={<LocationProbe onPath={(p) => { pathname = p; }} />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(pathname).toBe('/app');
    expect(trackDesktopLoginShown).not.toHaveBeenCalled();
  });

  it('Skip for now goes to /app, persists local mode, and records the event', async () => {
    vi.mocked(crossFetch).mockResolvedValue({
      ok: true,
      json: async () => ({ authenticated: false }),
    } as Response);

    let pathname = '/home';
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route path="/home" element={<DesktopHome />} />
            <Route path="/app" element={<LocationProbe onPath={(p) => { pathname = p; }} />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    const skipBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Skip for now',
    );
    expect(skipBtn).toBeTruthy();

    await act(async () => {
      skipBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(trackDesktopContinueAsGuest).toHaveBeenCalledTimes(1);
    expect(setAuthMode).toHaveBeenCalledWith('local');
    expect(pathname).toBe('/app');
  });
});
