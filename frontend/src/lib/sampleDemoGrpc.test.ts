import { describe, expect, it } from 'vitest';
import { resolveDemoGrpcRunUrl } from './sampleDemoGrpc';

describe('resolveDemoGrpcRunUrl', () => {
  it('leaves non-demo URLs unchanged', () => {
    expect(resolveDemoGrpcRunUrl('localhost:50051', 'rpc::demo.v1.UserService/StreamUsers')).toBe('localhost:50051');
  });

  it('leaves demo URLs that already include the method path', () => {
    const url = 'http://demo.local/demo.v1.UserService/StreamUsers';
    expect(resolveDemoGrpcRunUrl(url, 'rpc::demo.v1.UserService/GetUser')).toBe(url);
  });

  it('builds demo run URL from requestId for host-only demo.local targets', () => {
    expect(resolveDemoGrpcRunUrl('demo.local:50051', 'rpc::demo.v1.UserService/StreamUsers')).toBe(
      'http://demo.local/demo.v1.UserService/StreamUsers',
    );
    expect(resolveDemoGrpcRunUrl('http://demo.local:50051', 'rpc::demo.v1.UserService/StreamUsers')).toBe(
      'http://demo.local/demo.v1.UserService/StreamUsers',
    );
  });

  it('returns host-only URL unchanged when requestId is missing', () => {
    expect(resolveDemoGrpcRunUrl('demo.local:50051')).toBe('demo.local:50051');
  });
});
