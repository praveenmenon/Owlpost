import { describe, expect, it } from 'vitest';
import {
  buildGrpcMethodUrl,
  extractGrpcServerBaseFromSavedUrl,
  formatGrpcMethodLabel,
  parseGrpcEndpoint,
} from './grpcEndpoint';

describe('parseGrpcEndpoint', () => {
  it('parses full method from URL with scheme', () => {
    expect(parseGrpcEndpoint('http://localhost:50051/rpctest.RpcTestService/UnaryEcho')).toEqual({
      fullMethod: 'rpctest.RpcTestService/UnaryEcho',
    });
  });

  it('parses full method when scheme is missing', () => {
    expect(parseGrpcEndpoint('localhost:50051/rpctest.RpcTestService/UnaryEcho')).toEqual({
      fullMethod: 'rpctest.RpcTestService/UnaryEcho',
    });
  });

  it('rejects host-only URLs', () => {
    expect(() => parseGrpcEndpoint('localhost:50051')).toThrow(/must include method path/i);
  });

  it('rejects invalid URLs', () => {
    expect(() => parseGrpcEndpoint('http://bad host/package.Service/Method')).toThrow(/invalid/i);
  });
});

describe('buildGrpcMethodUrl', () => {
  it('builds URL from server base and full method', () => {
    expect(buildGrpcMethodUrl('http://localhost:50051', { fullMethod: 'pkg.Service/Method' })).toBe(
      'http://localhost:50051/pkg.Service/Method'
    );
  });

  it('uses httpUri when available', () => {
    expect(buildGrpcMethodUrl('http://localhost:50051', { fullMethod: 'pkg.Service/Method', httpUri: '/v1/users/get' })).toBe(
      'http://localhost:50051/v1/users/get'
    );
  });

  it('returns path-only URL when server base is missing', () => {
    expect(buildGrpcMethodUrl('', { fullMethod: 'pkg.Service/Method' })).toBe('/pkg.Service/Method');
  });
});

describe('extractGrpcServerBaseFromSavedUrl', () => {
  it('preserves variable placeholder casing in the server base', () => {
    const saved =
      'http://{{RPCURL}}/rpctest.RpcTestService/UnaryEcho';
    const path = '/rpctest.RpcTestService/UnaryEcho';
    expect(extractGrpcServerBaseFromSavedUrl(saved, path)).toBe('http://{{RPCURL}}');
  });

  it('preserves spaced variable placeholder casing via host detection', () => {
    expect(extractGrpcServerBaseFromSavedUrl('http://{{ RPCURL }}/pkg.Service/Method')).toBe(
      'http://{{ RPCURL }}',
    );
  });

  it('still parses literal host URLs via URL origin', () => {
    expect(
      extractGrpcServerBaseFromSavedUrl(
        'http://localhost:50051/rpctest.RpcTestService/UnaryEcho',
        '/rpctest.RpcTestService/UnaryEcho',
      ),
    ).toBe('http://localhost:50051');
  });
});

describe('formatGrpcMethodLabel', () => {
  it('formats service and method names', () => {
    expect(formatGrpcMethodLabel({ serviceName: 'RpcTestService', methodName: 'UnaryEcho' })).toBe(
      'RpcTestService.UnaryEcho'
    );
  });
});
