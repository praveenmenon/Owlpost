import { describe, it, expect, vi, afterEach } from 'vitest';
import { resolveWorkspaceBackend } from './workspaceBackend';

vi.mock('./config', () => ({
  isGuestLocalMode: vi.fn(),
}));

import { isGuestLocalMode } from './config';

describe('resolveWorkspaceBackend', () => {
  afterEach(() => vi.resetAllMocks());

  it('returns guest adapter when guest mode', () => {
    vi.mocked(isGuestLocalMode).mockReturnValue(true);
    const backend = resolveWorkspaceBackend();
    expect(backend.kind).toBe('guest');
    expect(isGuestLocalMode).toHaveBeenCalledTimes(1);
  });

  it('returns cloud adapter when not guest', () => {
    vi.mocked(isGuestLocalMode).mockReturnValue(false);
    const backend = resolveWorkspaceBackend();
    expect(backend.kind).toBe('cloud');
    expect(isGuestLocalMode).toHaveBeenCalledTimes(1);
  });

  it('calls isGuestLocalMode on every resolve', () => {
    vi.mocked(isGuestLocalMode).mockReturnValue(true);
    resolveWorkspaceBackend();
    resolveWorkspaceBackend();
    expect(isGuestLocalMode).toHaveBeenCalledTimes(2);
  });
});
