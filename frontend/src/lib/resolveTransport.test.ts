import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { resolveStreamOpenTransport, resolveUnaryTransport } from './resolveTransport';
import { resetConfigCachesForTests, setGuestLocalMode } from './config';

describe('resolveUnaryTransport', () => {
  beforeEach(() => {
    resetConfigCachesForTests();
    vi.stubGlobal('window', {
      dh: { platform: 'desktop', sidecarBase: 'http://127.0.0.1:12345' },
    });
    setGuestLocalMode(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('routes desktop RPC to desktop-grpc', () => {
    expect(
      resolveUnaryTransport({
        resolvedUrl: 'localhost:50051',
        isRpcRequest: true,
        isDesktopApp: true,
        hasGrpcInvoke: true,
        isDemoUrl: false,
        hasClientStreamMessages: false,
      })
    ).toBe('desktop-grpc');
  });

  it('routes demo client-stream batch on desktop to desktop-grpc', () => {
    expect(
      resolveUnaryTransport({
        resolvedUrl: 'http://demo.local/BatchCreateUsers',
        isRpcRequest: true,
        methodType: 'CLIENT_STREAMING',
        hasClientStreamMessages: true,
        isDesktopApp: true,
        hasGrpcInvoke: true,
        isDemoUrl: true,
      })
    ).toBe('desktop-grpc');
  });

  it('routes demo unary to sidecar when preferred', () => {
    expect(
      resolveUnaryTransport({
        resolvedUrl: 'http://demo.local/GetUser',
        isRpcRequest: true,
        isDesktopApp: true,
        hasGrpcInvoke: false,
        isDemoUrl: true,
        hasClientStreamMessages: false,
        preferSidecarDemo: true,
      })
    ).toBe('demo-sidecar');
  });

  it('routes demo unary to cloud when sidecar not preferred', () => {
    expect(
      resolveUnaryTransport({
        resolvedUrl: 'http://demo.local/GetUser',
        isRpcRequest: true,
        isDesktopApp: false,
        hasGrpcInvoke: false,
        isDemoUrl: true,
        hasClientStreamMessages: false,
        preferSidecarDemo: false,
      })
    ).toBe('demo-cloud');
  });

  it('routes web RPC to cloud-http', () => {
    expect(
      resolveUnaryTransport({
        resolvedUrl: 'https://api.example.com/rpc',
        isRpcRequest: true,
        isDesktopApp: false,
        hasGrpcInvoke: false,
        isDemoUrl: false,
        hasClientStreamMessages: false,
      })
    ).toBe('cloud-http');
  });

  it('routes desktop non-RPC to desktop-http', () => {
    expect(
      resolveUnaryTransport({
        resolvedUrl: 'https://httpbin.org/get',
        isRpcRequest: false,
        isDesktopApp: true,
        hasGrpcInvoke: false,
        isDemoUrl: false,
        hasClientStreamMessages: false,
      })
    ).toBe('desktop-http');
  });
});

describe('resolveStreamOpenTransport', () => {
  it('returns desktop kind with injected demoMockViaSidecar', () => {
    expect(resolveStreamOpenTransport({ preferSidecarDemo: true })).toEqual({
      kind: 'desktop',
      demoMockViaSidecar: true,
    });
    expect(resolveStreamOpenTransport({ preferSidecarDemo: false })).toEqual({
      kind: 'desktop',
      demoMockViaSidecar: false,
    });
  });
});
