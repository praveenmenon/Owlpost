import { describe, expect, it } from 'vitest';
import type { MessageField } from './types';
import { isDemoURL } from './api';

describe('isDemoURL', () => {
  it('detects /api/demo paths', () => {
    expect(isDemoURL('/api/demo/users/user-123')).toBe(true);
    expect(isDemoURL('http://localhost/api/demo/users/list')).toBe(true);
  });

  it('detects virtual sample gRPC demo host', () => {
    expect(isDemoURL('http://demo.local/demo.v1.UserService/CreateUser')).toBe(true);
    expect(isDemoURL('http://demo.local/demo.v1.UserService/GetUser')).toBe(true);
  });

  it('rejects non-demo URLs', () => {
    expect(isDemoURL('localhost:50051')).toBe(false);
    expect(isDemoURL('https://example.com/api/collections')).toBe(false);
    expect(isDemoURL('')).toBe(false);
  });

  it('detects host-only demo.local gRPC targets', () => {
    expect(isDemoURL('demo.local:50051')).toBe(true);
    expect(isDemoURL('http://demo.local:50051')).toBe(true);
  });
});

describe('normalizeMessageFieldsResponse', () => {
  it('wraps bare sidecar array responses', async () => {
    const { normalizeMessageFieldsResponse } = await import('./api');
    const res = normalizeMessageFieldsResponse('demo.v1.CreateUserRequest', [
      { path: 'user.id', type: 'string' } as MessageField,
    ]);
    expect(res.fqn).toBe('demo.v1.CreateUserRequest');
    expect(res.fields).toHaveLength(1);
    expect(res.fields[0].path).toBe('user.id');
  });
});
