import { describe, expect, it } from 'vitest';
import { canExportFixture } from './eligibility';

const base = {
  guestLocalMode: true,
  desktop: true,
  isGrpc: true,
  methodType: 'UNARY',
  isSampleCollection: false,
  protoMessage: 'orders.v1.CreateOrderRequest',
  url: 'https://orders.internal:443',
  rpcServer: 'orders.internal:443',
};

describe('canExportFixture', () => {
  it('allows unary gRPC in local desktop mode', () => {
    expect(canExportFixture(base)).toBe(true);
  });

  it('hides the action when signed in', () => {
    expect(canExportFixture({ ...base, guestLocalMode: false })).toBe(false);
  });

  it('hides the action on the web', () => {
    expect(canExportFixture({ ...base, desktop: false })).toBe(false);
  });

  it('hides the action for HTTP requests', () => {
    expect(canExportFixture({ ...base, isGrpc: false })).toBe(false);
  });

  it('hides the action for streaming RPCs', () => {
    expect(canExportFixture({ ...base, methodType: 'SERVER_STREAMING' })).toBe(false);
    expect(canExportFixture({ ...base, methodType: 'CLIENT_STREAMING' })).toBe(false);
    expect(canExportFixture({ ...base, methodType: 'BIDI_STREAMING' })).toBe(false);
  });

  it('hides the action for demo and sample requests', () => {
    expect(canExportFixture({ ...base, isSampleCollection: true })).toBe(false);
    expect(canExportFixture({ ...base, protoMessage: 'demo.v1.CreateUserRequest' })).toBe(false);
    expect(canExportFixture({ ...base, url: 'http://demo.local/demo.v1.UserService/CreateUser' })).toBe(false);
    expect(canExportFixture({ ...base, rpcServer: 'demo.local:50051' })).toBe(false);
  });
});
