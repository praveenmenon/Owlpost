import { describe, expect, it } from 'vitest';
import { formatURLHost, hostFromResolvedUrl } from './sendGuard';

describe('hostFromResolvedUrl', () => {
  it('does not double-bracket IPv6', () => {
    expect(hostFromResolvedUrl('https://[::1]/v1')).toBe('[::1]');
    expect(hostFromResolvedUrl('https://[::1]:8443/v1')).toBe('[::1]:8443');
    expect(formatURLHost(new URL('https://api.example.com:443/v1'))).toBe('api.example.com');
  });
});
