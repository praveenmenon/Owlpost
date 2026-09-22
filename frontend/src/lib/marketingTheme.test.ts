import { describe, expect, it, afterEach } from 'vitest';
import { isMarketingPath } from './marketingTheme';

describe('isMarketingPath', () => {
  const originalDh = (window as any).dh;

  afterEach(() => {
    (window as any).dh = originalDh;
  });

  it('treats public website routes as marketing on web', () => {
    (window as any).dh = undefined;
    expect(isMarketingPath('/')).toBe(true);
    expect(isMarketingPath('/home')).toBe(true);
    expect(isMarketingPath('/features')).toBe(true);
    expect(isMarketingPath('/docs')).toBe(true);
    expect(isMarketingPath('/download/mac')).toBe(true);
    expect(isMarketingPath('/app')).toBe(false);
    expect(isMarketingPath('/profile')).toBe(false);
  });

  it('does not treat desktop login routes as marketing', () => {
    (window as any).dh = { platform: 'desktop' };
    expect(isMarketingPath('/')).toBe(false);
    expect(isMarketingPath('/home')).toBe(false);
    expect(isMarketingPath('/docs')).toBe(true);
    expect(isMarketingPath('/app')).toBe(false);
  });
});
