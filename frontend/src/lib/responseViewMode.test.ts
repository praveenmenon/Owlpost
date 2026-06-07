import { describe, expect, it } from 'vitest';
import { deriveResponseViewMode } from './responseViewMode';

describe('deriveResponseViewMode', () => {
  it('uses httpJson for JSON content-type and decoded body', () => {
    expect(
      deriveResponseViewMode({
        response: {
          headers: { 'content-type': 'application/json' },
          decoded: '{\n  "ok": true\n}',
          raw: '{"ok":true}',
        },
      }),
    ).toBe('httpJson');
  });

  it('uses protobuf for gRPC requests', () => {
    expect(
      deriveResponseViewMode({
        response: { headers: { 'content-type': 'application/json' }, decoded: '{}' },
        isGrpcRequest: true,
      }),
    ).toBe('protobuf');
  });

  it('uses protobuf for base64 raw wire format', () => {
    expect(
      deriveResponseViewMode({
        response: { raw: 'base64:abc', headers: {} },
      }),
    ).toBe('protobuf');
  });

  it('prefers explicit responseFormat tag', () => {
    expect(
      deriveResponseViewMode({
        response: { headers: { 'content-type': 'application/json' }, decoded: '{}' },
        responseFormat: 'protobuf',
      }),
    ).toBe('protobuf');
  });

  it('uses httpJson when responseFormat is json even if body failed to parse', () => {
    expect(
      deriveResponseViewMode({
        response: {
          headers: { 'content-type': 'application/json' },
          decodeError: 'Unexpected token',
          raw: '{not json',
        },
        responseFormat: 'json',
      }),
    ).toBe('httpJson');
  });
});
