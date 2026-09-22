import { describe, expect, it, afterEach } from 'vitest';
import { isMarketingPath } from './marketingTheme';

function setDesktop(enabled: boolean) {
  if (enabled) {
    (window as unknown as { dh?: unknown }).dh = { platform: 'desktop' };
  } else {
    delete (window as unknown as { dh?: unknown }).dh;
  }
}

describe('isMarketingPath', () => {
  afterEach(() => setDesktop(false));

  it('treats public routes as marketing on the web', () => {
    for (const path of ['/', '/home', '/features', '/contact', '/demo', '/docs/getting-started']) {
      expect(isMarketingPath(path)).toBe(true);
    }
  });

  it('ignores a trailing slash', () => {
    expect(isMarketingPath('/features/')).toBe(true);
  });

  it('never treats app routes as marketing', () => {
    expect(isMarketingPath('/app')).toBe(false);
    expect(isMarketingPath('/profile')).toBe(false);
  });

  // /home is the desktop welcome screen, so it must keep the app theme and stay
  // clear of the fixed .home-atmosphere overlay that marketing pages render.
  it('excludes /home from marketing routes in the desktop app', () => {
    setDesktop(true);
    expect(isMarketingPath('/home')).toBe(false);
  });

  it('still treats other public routes as marketing in the desktop app', () => {
    setDesktop(true);
    expect(isMarketingPath('/support')).toBe(true);
    expect(isMarketingPath('/docs')).toBe(true);
  });
});
