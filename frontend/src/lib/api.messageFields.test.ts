import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './apiError';
import { SidecarClientError } from './sidecarClient';

const { loadGuestSidecarProtosForCollectionNow, sidecarFetch } = vi.hoisted(() => ({
  loadGuestSidecarProtosForCollectionNow: vi.fn(async () => {}),
  sidecarFetch: vi.fn(),
}));

vi.mock('./config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./config')>();
  return {
    ...actual,
    isGuestLocalMode: () => true,
    getSidecarBase: () => 'http://127.0.0.1:9999',
  };
});

vi.mock('./guestSidecar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./guestSidecar')>();
  return {
    ...actual,
    loadGuestSidecarProtosForCollectionNow,
  };
});

vi.mock('./sidecarClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sidecarClient')>();
  return {
    ...actual,
    sidecarFetch,
  };
});

describe('protoApi.getMessageFields guest unknown FQN', () => {
  beforeEach(() => {
    loadGuestSidecarProtosForCollectionNow.mockClear();
    sidecarFetch.mockReset();
  });

  it('fails fast with the message, collection, and compiled-proto hint', async () => {
    sidecarFetch.mockRejectedValue(new SidecarClientError(404, 'message not found: demo.v1.CreateUserRequest'));
    const { protoApi } = await import('./api');
    try {
      await protoApi.getMessageFields(
        'demo.v1.CreateUserRequest',
        '85b07612-c1ff-4395-a9db-9c73d47f81df',
        'local collection 1 (imported)',
      );
      expect.unreachable('expected getMessageFields to reject');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.status).toBe(404);
      expect(apiErr.message).toContain('demo.v1.CreateUserRequest');
      expect(apiErr.message).toContain('local collection 1 (imported)');
      expect(apiErr.message).not.toContain('85b07612-c1ff-4395-a9db-9c73d47f81df');
      expect(apiErr.message).toMatch(/compiled protos/i);
    }
    expect(loadGuestSidecarProtosForCollectionNow).toHaveBeenCalledWith(
      '85b07612-c1ff-4395-a9db-9c73d47f81df',
    );
    expect(sidecarFetch).toHaveBeenCalledTimes(1);
  });

  it('does not remap sidecar-unavailable errors', async () => {
    sidecarFetch.mockRejectedValue(new SidecarClientError(503, 'Local sidecar is not running'));
    const { protoApi } = await import('./api');
    await expect(protoApi.getMessageFields('demo.v1.CreateUserRequest', 'col-imported')).rejects.toBeInstanceOf(ApiError);
    await expect(protoApi.getMessageFields('demo.v1.CreateUserRequest', 'col-imported')).rejects.toThrow(
      'Local sidecar is not running',
    );
  });
});
