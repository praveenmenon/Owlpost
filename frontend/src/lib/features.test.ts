import { describe, expect, it, beforeEach } from 'vitest';
import { isJsonBodyModeEnabled } from './features';

describe('isJsonBodyModeEnabled', () => {
  beforeEach(() => {
    localStorage.removeItem('dh:feature:jsonBodyMode');
  });

  it('defaults to enabled', () => {
    expect(isJsonBodyModeEnabled()).toBe(true);
  });

  it('can be disabled with local storage switch', () => {
    localStorage.setItem('dh:feature:jsonBodyMode', '0');
    expect(isJsonBodyModeEnabled()).toBe(false);
  });
});

