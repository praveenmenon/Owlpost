import { describe, it, expect, vi, afterEach } from 'vitest';
import { resolveWorkspaceBackend } from './workspaceBackend';
import { createGuestWorkspaceBackend } from './workspaceBackend.guest';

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

describe('guest request mutations preserve seed metadata', () => {
  const sampleDoc = {
    version: 1,
    id: 'col-sample',
    name: 'Sample Collection',
    isSample: true,
    sampleSeedVersion: 2,
    demoEndpointPending: true,
    protoRoots: [] as string[],
    requests: [] as unknown[],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('createRequest keeps sampleSeedVersion when rewriting the collection file', async () => {
    const saveGuestCollection = vi.fn(async (c: Record<string, unknown>) => c);
    vi.stubGlobal('window', {
      dh: {
        listGuestCollections: async () => [{ ...sampleDoc }],
        saveGuestCollection,
      },
    });

    const backend = createGuestWorkspaceBackend();
    await backend.createRequest('col-sample', {
      name: 'Ping',
      method: 'GET',
      url: 'https://example.com',
    });

    expect(saveGuestCollection).toHaveBeenCalledTimes(1);
    const saved = saveGuestCollection.mock.calls[0][0] as Record<string, unknown>;
    expect(saved.sampleSeedVersion).toBe(2);
    expect(saved.demoEndpointPending).toBe(true);
    expect(saved.version).toBe(1);
    expect(Array.isArray(saved.requests) && (saved.requests as unknown[]).length).toBe(1);
  });

  it('updateCollection keeps sampleSeedVersion across Partial updates', async () => {
    const saveGuestCollection = vi.fn(async (c: Record<string, unknown>) => c);
    vi.stubGlobal('window', {
      dh: {
        listGuestCollections: async () => [{ ...sampleDoc }],
        saveGuestCollection,
      },
    });

    const backend = createGuestWorkspaceBackend();
    await backend.updateCollection('col-sample', { name: 'Renamed Sample' });

    const saved = saveGuestCollection.mock.calls[0][0] as Record<string, unknown>;
    expect(saved.name).toBe('Renamed Sample');
    expect(saved.sampleSeedVersion).toBe(2);
    expect(saved.demoEndpointPending).toBe(true);
  });
});
