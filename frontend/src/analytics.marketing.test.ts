import { describe, expect, it, vi, beforeEach } from 'vitest';

describe('Marketing analytics', () => {
  beforeEach(() => {
    (window as any).GA4_MEASUREMENT_ID = 'G-TEST123';
    (window as any).gtag = vi.fn();
    localStorage.removeItem('dh:analytics_opt_out');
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
