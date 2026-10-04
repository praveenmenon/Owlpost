import { describe, expect, it, vi, beforeAll, beforeEach } from 'vitest';

describe('Phase 0 funnel analytics', () => {
  let trackAppOpened: (installId?: string) => void;
  let trackProtoLoaded: (installId: string, protoCount: number) => void;
  let trackRpcMethodSelected: (installId: string, methodName: string, collectionId?: string) => void;
  let trackFirstLaunch: (installId: string, appVersion: string) => void;
  let trackRequestCreation: (
    collectionId: string,
    method: string,
    hasProtoMessage: boolean,
    hasResponseType: boolean,
    hasErrorResponseType: boolean,
    source?: 'sidebar_plus' | 'modal'
  ) => void;
  let bootstrapSignedInDesktopAnalytics: (installId: string) => Promise<void>;
  let bootstrapGuestDesktopAnalytics: (installId: string, appVersion?: string) => Promise<void>;
  let trackWebAppOpened: () => void;
  let bootstrapWebsiteAnalytics: () => void;
  let trackDesktopLoginShown: () => void;
  let trackDesktopContinueAsGuest: () => void;
  let setAnalyticsAuthState: (state: 'guest' | 'signed_in' | 'web_anonymous') => void;
  let resetAnalyticsContextForTests: () => void;
  let getAnalyticsPageLocation: (pagePath?: string) => string;
  let getMarketingPageMeta: (pathname: string) => { page_type: 'marketing' | 'app'; content_group?: string };
  let DESKTOP_ANALYTICS_ORIGIN: string;

  beforeAll(async () => {
    (window as any).GA4_MEASUREMENT_ID = 'G-TEST123';
    (window as any).dh = {
      platform: 'desktop',
      getAppVersion: vi.fn().mockResolvedValue('1.2.3'),
    };
    const mod = await import('./analytics');
    trackAppOpened = mod.trackAppOpened;
    trackProtoLoaded = mod.trackProtoLoaded;
    trackRpcMethodSelected = mod.trackRpcMethodSelected;
    trackFirstLaunch = mod.trackFirstLaunch;
    trackRequestCreation = mod.trackRequestCreation;
    bootstrapSignedInDesktopAnalytics = mod.bootstrapSignedInDesktopAnalytics;
    bootstrapGuestDesktopAnalytics = mod.bootstrapGuestDesktopAnalytics;
    trackWebAppOpened = mod.trackWebAppOpened;
    bootstrapWebsiteAnalytics = mod.bootstrapWebsiteAnalytics;
    trackDesktopLoginShown = mod.trackDesktopLoginShown;
    trackDesktopContinueAsGuest = mod.trackDesktopContinueAsGuest;
    setAnalyticsAuthState = mod.setAnalyticsAuthState;
    resetAnalyticsContextForTests = mod.resetAnalyticsContextForTests;
    getAnalyticsPageLocation = mod.getAnalyticsPageLocation;
    getMarketingPageMeta = mod.getMarketingPageMeta;
    DESKTOP_ANALYTICS_ORIGIN = mod.DESKTOP_ANALYTICS_ORIGIN;
  });

  beforeEach(() => {
    (window as any).gtag = vi.fn();
    localStorage.removeItem('dh:analytics_opt_out');
    localStorage.removeItem('dh:milestone:first_launch');
    localStorage.removeItem('dh:milestone:first_request_created');
    localStorage.removeItem('dh:ga_client_id');
    (window as any).dh = {
      platform: 'desktop',
      getAppVersion: vi.fn().mockResolvedValue('1.2.3'),
    };
    resetAnalyticsContextForTests();
  });

  it('trackAppOpened sends install_id', () => {
    setAnalyticsAuthState('guest');
    trackAppOpened('install-abc');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'app_opened',
      expect.objectContaining({
        install_id: 'install-abc',
        platform: 'desktop',
        auth_state: 'guest',
      }),
    );
  });

  it('trackProtoLoaded sends proto_count', () => {
    trackProtoLoaded('install-abc', 2);
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'proto_loaded',
      expect.objectContaining({ install_id: 'install-abc', proto_count: 2 }),
    );
  });

  it('trackRpcMethodSelected sends method_name', () => {
    trackRpcMethodSelected('install-abc', 'demo.v1.UserService/Create', 'sample');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'rpc_method_selected',
      expect.objectContaining({
        install_id: 'install-abc',
        method_name: 'demo.v1.UserService/Create',
        collection_id: 'sample',
      }),
    );
  });

  it('trackFirstLaunch includes install_id when called after installId is known', () => {
    trackFirstLaunch('install-xyz', '1.0.0');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'app_first_launch',
      expect.objectContaining({
        install_id: 'install-xyz',
        app_version: '1.0.0',
      }),
    );
    expect((window as any).gtag).toHaveBeenCalledWith(
      'set',
      'user_properties',
      expect.objectContaining({ install_id: 'install-xyz' }),
    );
  });

  it('trackRequestCreation sends sidebar_plus source', () => {
    trackRequestCreation('col-1', 'unspecified', false, false, false, 'sidebar_plus');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'request_creation',
      expect.objectContaining({
        collection_id: 'col-1',
        method: 'unspecified',
        source: 'sidebar_plus',
      }),
    );
  });

  it('bootstrapSignedInDesktopAnalytics fires app_opened and sets user properties', async () => {
    await bootstrapSignedInDesktopAnalytics('install-signed');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'app_opened',
      expect.objectContaining({ install_id: 'install-signed', auth_state: 'signed_in' }),
    );
    expect((window as any).gtag).toHaveBeenCalledWith(
      'set',
      'user_properties',
      expect.objectContaining({
        install_id: 'install-signed',
        guest_mode: 'false',
        auth_state: 'signed_in',
      }),
    );
  });

  it('bootstrapGuestDesktopAnalytics fires first launch and app_opened once', async () => {
    await bootstrapGuestDesktopAnalytics('install-guest', '2.0.0');
    const appOpenedCalls = (window as any).gtag.mock.calls.filter(
      (c: unknown[]) => c[0] === 'event' && c[1] === 'app_opened',
    );
    expect(appOpenedCalls).toHaveLength(1);
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'app_first_launch',
      expect.objectContaining({ install_id: 'install-guest' }),
    );
  });

  it('trackWebAppOpened sets signed_in auth_state', () => {
    (window as any).dh = { platform: undefined };
    trackWebAppOpened();
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'app_opened',
      expect.objectContaining({ auth_state: 'signed_in', platform: 'web', client_surface: 'web_app' }),
    );
    (window as any).dh = { platform: 'desktop', getAppVersion: vi.fn().mockResolvedValue('1.2.3') };
  });

  it('desktop page_location uses the virtual https origin instead of app://', () => {
    (window as any).dh = { platform: 'desktop' };
    expect(getAnalyticsPageLocation('/app')).toBe(`${DESKTOP_ANALYTICS_ORIGIN}/app`);
    expect(getAnalyticsPageLocation('/home')).toBe(`${DESKTOP_ANALYTICS_ORIGIN}/home`);
  });

  it('desktop /home is an app login page, not marketing', () => {
    (window as any).dh = { platform: 'desktop' };
    expect(getMarketingPageMeta('/home')).toEqual({
      page_type: 'app',
      content_group: 'login',
    });
  });

  it('trackDesktopLoginShown records guest desktop_app', () => {
    (window as any).dh = { platform: 'desktop' };
    trackDesktopLoginShown();
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'desktop_login_shown',
      expect.objectContaining({
        auth_state: 'guest',
        platform: 'desktop',
        client_surface: 'desktop_app',
      }),
    );
  });

  it('trackDesktopContinueAsGuest records guest continuation', () => {
    (window as any).dh = { platform: 'desktop' };
    trackDesktopContinueAsGuest();
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'desktop_continue_as_guest',
      expect.objectContaining({
        auth_state: 'guest',
        platform: 'desktop',
        client_surface: 'desktop_app',
      }),
    );
  });

  it('bootstrapWebsiteAnalytics tags marketing visitors as web_anonymous', () => {
    (window as any).dh = { platform: undefined };
    bootstrapWebsiteAnalytics();
    expect((window as any).gtag).toHaveBeenCalledWith(
      'set',
      'user_properties',
      expect.objectContaining({
        auth_state: 'web_anonymous',
        client_surface: 'website',
        platform: 'web',
      }),
    );
    (window as any).dh = { platform: 'desktop', getAppVersion: vi.fn().mockResolvedValue('1.2.3') };
  });
});
