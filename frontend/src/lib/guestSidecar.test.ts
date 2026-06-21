import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import {
  isDemoProtoMessage,
  preferSidecarForDemoMocks,
  shouldUseSidecarCodec,
} from './guestSidecar';
import { resetConfigCachesForTests, setGuestLocalMode } from './config';

describe('guestSidecar demo helpers', () => {
  beforeEach(() => {
    resetConfigCachesForTests();
    vi.stubGlobal('window', {
      dh: { platform: 'desktop', sidecarBase: 'http://127.0.0.1:12345' },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('isDemoProtoMessage matches demo.v1 types only', () => {
    expect(isDemoProtoMessage('demo.v1.UserProfile')).toBe(true);
    expect(isDemoProtoMessage('other.v1.User')).toBe(false);
    expect(isDemoProtoMessage(undefined)).toBe(false);
  });

  it('preferSidecarForDemoMocks is true in guest mode when sidecar is up', () => {
    setGuestLocalMode(true);
    expect(preferSidecarForDemoMocks()).toBe(true);
  });

  it('preferSidecarForDemoMocks is false in guest mode when sidecar is down', () => {
    setGuestLocalMode(true);
    vi.stubGlobal('window', { dh: { platform: 'desktop', sidecarBase: '' } });
    expect(preferSidecarForDemoMocks()).toBe(false);
  });

  it('preferSidecarForDemoMocks is true on signed-in desktop when sidecar is up', () => {
    setGuestLocalMode(false);
    expect(preferSidecarForDemoMocks()).toBe(true);
  });

  it('preferSidecarForDemoMocks is false on signed-in desktop when collectionId is set', () => {
    setGuestLocalMode(false);
    expect(preferSidecarForDemoMocks('col-123')).toBe(false);
  });

  it('preferSidecarForDemoMocks stays true in guest mode even with collectionId', () => {
    setGuestLocalMode(true);
    expect(preferSidecarForDemoMocks('local-col-1')).toBe(true);
  });

  it('preferSidecarForDemoMocks is false on web', () => {
    vi.stubGlobal('window', { dh: undefined });
    expect(preferSidecarForDemoMocks()).toBe(false);
  });

  it('shouldUseSidecarCodec routes demo.v1 through sidecar on signed-in desktop', () => {
    setGuestLocalMode(false);
    expect(shouldUseSidecarCodec('demo.v1.ListUsersRequest')).toBe(true);
    expect(shouldUseSidecarCodec('myapp.v1.Request')).toBe(false);
  });

  it('shouldUseSidecarCodec uses sidecar for all types in guest mode when sidecar is up', () => {
    setGuestLocalMode(true);
    expect(shouldUseSidecarCodec('myapp.v1.Request')).toBe(true);
  });

  it('shouldUseSidecarCodec falls back when guest sidecar is down', () => {
    setGuestLocalMode(true);
    vi.stubGlobal('window', { dh: { platform: 'desktop', sidecarBase: '' } });
    expect(shouldUseSidecarCodec('demo.v1.ListUsersRequest')).toBe(false);
  });
});
