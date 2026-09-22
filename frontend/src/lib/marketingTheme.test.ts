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

  it('treats public website routes as marketing on web', () => {
    expect(isMarketingPath('/')).toBe(true);
    expect(isMarketingPath('/home')).toBe(true);
    expect(isMarketingPath('/features')).toBe(true);
    expect(isMarketingPath('/contact')).toBe(true);
    expect(isMarketingPath('/demo')).toBe(true);
    expect(isMarketingPath('/docs')).toBe(true);
    expect(isMarketingPath('/docs/getting-started')).toBe(true);
    expect(isMarketingPath('/download/mac')).toBe(true);
    expect(isMarketingPath('/features/')).toBe(true);
    expect(isMarketingPath('/app')).toBe(false);
    expect(isMarketingPath('/profile')).toBe(false);
  });

  // / and /home are the desktop welcome screen, so they must keep the app theme
  // and stay clear of the fixed .home-atmosphere overlay.
  it('does not treat desktop login routes as marketing', () => {
    setDesktop(true);
    expect(isMarketingPath('/')).toBe(false);
    expect(isMarketingPath('/home')).toBe(false);
    expect(isMarketingPath('/docs')).toBe(true);
    expect(isMarketingPath('/support')).toBe(true);
    expect(isMarketingPath('/app')).toBe(false);
  });
});
