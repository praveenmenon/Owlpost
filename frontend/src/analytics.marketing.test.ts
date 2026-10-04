import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

describe('Marketing analytics', () => {
  const originalDh = (window as any).dh;

  beforeEach(() => {
    (window as any).GA4_MEASUREMENT_ID = 'G-TEST123';
    (window as any).gtag = vi.fn();
    (window as any).dh = undefined;
    localStorage.removeItem('dh:analytics_opt_out');
  });

  afterEach(() => {
    (window as any).dh = originalDh;
  });

  it('getMarketingPageMeta maps marketing routes', async () => {
    const { getMarketingPageMeta } = await import('./analytics');
    expect(getMarketingPageMeta('/')).toEqual({
      page_type: 'marketing',
      content_group: 'home',
    });
    expect(getMarketingPageMeta('/home')).toEqual({
      page_type: 'marketing',
      content_group: 'home',
    });
    expect(getMarketingPageMeta('/contact')).toEqual({
      page_type: 'marketing',
      content_group: 'contact',
    });
    expect(getMarketingPageMeta('/docs')).toEqual({
      page_type: 'marketing',
      content_group: 'docs',
    });
    expect(getMarketingPageMeta('/download/mac')).toEqual({
      page_type: 'marketing',
      content_group: 'download',
    });
    expect(getMarketingPageMeta('/app')).toEqual({ page_type: 'app' });
  });

  it('getMarketingPageMeta treats desktop /home as app login', async () => {
    const previousDh = (window as any).dh;
    (window as any).dh = { platform: 'desktop' };
    const { getMarketingPageMeta, resetAnalyticsContextForTests } = await import('./analytics');
    resetAnalyticsContextForTests();
    expect(getMarketingPageMeta('/home')).toEqual({
      page_type: 'app',
      content_group: 'login',
    });
    expect(getMarketingPageMeta('/')).toEqual({ page_type: 'app', content_group: 'login' });
    (window as any).dh = previousDh;
  });

  it('trackMarketingCTAClick sends cta_type and location', async () => {
    const { trackMarketingCTAClick } = await import('./analytics');
    trackMarketingCTAClick('compare', 'header', '/#compare');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'marketing_cta_click',
      expect.objectContaining({
        cta_type: 'compare',
        location: 'header',
        link_target: '/#compare',
        event_category: 'Marketing',
      }),
    );
  });

  it('trackPageView includes content_group on marketing pages', async () => {
    const { trackPageView } = await import('./analytics');
    trackPageView('/contact', 'Contact Us - Owlpost');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'page_view',
      expect.objectContaining({
        page_path: '/contact',
        page_type: 'marketing',
        content_group: 'contact',
        client_surface: 'website',
      }),
    );
  });

  it('trackPageView updates sticky page_location for auto-collected events', async () => {
    const { trackPageView } = await import('./analytics');
    trackPageView('/docs', 'Documentation - Owlpost');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'set',
      expect.objectContaining({
        page_location: expect.stringContaining('/docs'),
        client_surface: 'website',
      }),
    );
  });

  it('trackPageView classifies web /app as web_app in sticky context', async () => {
    const { trackPageView } = await import('./analytics');
    trackPageView('/app', 'Owlpost App');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'set',
      expect.objectContaining({
        page_location: expect.stringContaining('/app'),
        client_surface: 'web_app',
      }),
    );
  });

  it('trackContactFormSubmit omits PII', async () => {
    const { trackContactFormSubmit } = await import('./analytics');
    trackContactFormSubmit('success', 'Enterprise / Sales');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'contact_form_submit',
      expect.objectContaining({
        outcome: 'success',
        inquiry_type: 'Enterprise / Sales',
      }),
    );
    const payload = (window as any).gtag.mock.calls.at(-1)?.[2];
    expect(payload).not.toHaveProperty('email');
    expect(payload).not.toHaveProperty('name');
  });
});
