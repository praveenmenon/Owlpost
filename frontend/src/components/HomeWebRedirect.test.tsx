import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HomeWebRedirect } from './HomeWebRedirect';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function LocationProbe({ onLocation }: { onLocation: (loc: ReturnType<typeof useLocation>) => void }) {
  const location = useLocation();
  onLocation(location);
  return <div data-testid="home-root">home</div>;
}

describe('HomeWebRedirect', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('preserves hash when redirecting /home to /', async () => {
    let pathname = '';
    let hash = '';

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/home#features']}>
          <Routes>
            <Route path="/home" element={<HomeWebRedirect />} />
            <Route
              path="/"
              element={
                <LocationProbe
                  onLocation={(loc) => {
                    pathname = loc.pathname;
                    hash = loc.hash;
                  }}
                />
              }
            />
          </Routes>
        </MemoryRouter>,
      );
    });

    expect(pathname).toBe('/');
    expect(hash).toBe('#features');
    expect(container.querySelector('[data-testid="home-root"]')).not.toBeNull();
  });

  it('preserves search and hash when redirecting /home to /', async () => {
    let pathname = '';
    let search = '';
    let hash = '';

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/home?ref=nav#download']}>
          <Routes>
            <Route path="/home" element={<HomeWebRedirect />} />
            <Route
              path="/"
              element={
                <LocationProbe
                  onLocation={(loc) => {
                    pathname = loc.pathname;
                    search = loc.search;
                    hash = loc.hash;
                  }}
                />
              }
            />
          </Routes>
        </MemoryRouter>,
      );
    });

    expect(pathname).toBe('/');
    expect(search).toBe('?ref=nav');
    expect(hash).toBe('#download');
  });
});
