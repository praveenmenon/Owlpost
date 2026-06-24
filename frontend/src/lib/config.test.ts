import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import {
  getSidecarBase,
  isGuestLocalMode,
  resetConfigCachesForTests,
  setGuestLocalMode,
} from './config';

describe('guest desktop config', () => {
  const originalDh = (window as any).dh;

  beforeEach(() => {
    resetConfigCachesForTests();
    (window as any).dh = { guestLocalMode: false, sidecarBase: '' };
    setGuestLocalMode(false);
  });

  afterEach(() => {
    (window as any).dh = originalDh;
  });

  it('isGuestLocalMode reflects setGuestLocalMode module state', () => {
    expect(isGuestLocalMode()).toBe(false);
    setGuestLocalMode(true);
    expect(isGuestLocalMode()).toBe(true);
    setGuestLocalMode(false);
    expect(isGuestLocalMode()).toBe(false);
  });

  it('getSidecarBase reads from preload sidecarBase', () => {
    (window as any).dh.sidecarBase = 'http://127.0.0.1:59120';
    expect(getSidecarBase()).toBe('http://127.0.0.1:59120');
  });

  it('getSidecarBase strips trailing slash', () => {
    (window as any).dh.sidecarBase = 'http://127.0.0.1:59120/';
    expect(getSidecarBase()).toBe('http://127.0.0.1:59120');
  });
});
