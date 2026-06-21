import { describe, expect, it, vi, beforeAll, beforeEach } from 'vitest';

describe('Phase 0 funnel analytics', () => {
  let trackAppOpened: (installId: string) => void;
  let trackProtoLoaded: (installId: string, protoCount: number) => void;
  let trackRpcMethodSelected: (installId: string, methodName: string, collectionId?: string) => void;

  beforeAll(async () => {
    (window as any).GA4_MEASUREMENT_ID = 'G-TEST123';
    (window as any).dh = { platform: 'desktop' };
    const mod = await import('./analytics');
    trackAppOpened = mod.trackAppOpened;
    trackProtoLoaded = mod.trackProtoLoaded;
    trackRpcMethodSelected = mod.trackRpcMethodSelected;
  });

  beforeEach(() => {
    (window as any).gtag = vi.fn();
    localStorage.removeItem('dh:analytics_opt_out');
  });

  it('trackAppOpened sends install_id', () => {
    trackAppOpened('install-abc');
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'app_opened',
      expect.objectContaining({ install_id: 'install-abc', platform: 'desktop' }),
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
});
