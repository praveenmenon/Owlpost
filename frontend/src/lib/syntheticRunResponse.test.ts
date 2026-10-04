import { describe, expect, it } from 'vitest';
import {
  buildSyntheticCancelledResponse,
  buildSyntheticClientFailureResponse,
  buildSyntheticGrpcRunResponse,
  classifyClientFailure,
  grpcStatusForClientFailure,
  httpStatusForClientFailure,
} from './syntheticRunResponse';

describe('syntheticRunResponse', () => {
  it('builds gRPC cancelled response with status 1', () => {
    const res = buildSyntheticCancelledResponse({ isGrpc: true, durationMs: 120, isProtobuf: true });
    expect(res.grpcStatus).toBe(1);
    expect(res.status).toBe(499);
    expect(res.decoded).toBe('Cancelled by user');
    expect(res.__meta.durationMs).toBe(120);
    expect(res.__meta.isProtobuf).toBe(true);
  });

  it('builds HTTP cancelled response without grpcStatus', () => {
    const res = buildSyntheticCancelledResponse({ isGrpc: false, durationMs: 50 });
    expect(res.grpcStatus).toBeUndefined();
    expect(res.status).toBe(499);
  });

  it('classifies connection failures as unavailable and timeouts as deadline', () => {
    expect(classifyClientFailure('ECONNREFUSED')).toBe('unavailable');
    expect(classifyClientFailure('ERR_CONNECTION_TIMED_OUT')).toBe('deadline');
    expect(grpcStatusForClientFailure('unavailable')).toBe(14);
    expect(grpcStatusForClientFailure('deadline')).toBe(4);
    expect(httpStatusForClientFailure('unavailable')).toBe(503);
    expect(httpStatusForClientFailure('deadline')).toBe(504);
  });

  it('maps gRPC client failures to synthetic responses', () => {
    const res = buildSyntheticClientFailureResponse({
      isGrpc: true,
      rawMessage: 'ECONNREFUSED',
      displayMessage: 'Connection refused',
      durationMs: 200,
      isProtobuf: true,
    });
    expect(res.grpcStatus).toBe(14);
    expect(res.status).toBe(503);
    expect(res.grpcMessage).toBe('Connection refused');
  });

  it('maps HTTP client failures without grpcStatus', () => {
    const res = buildSyntheticClientFailureResponse({
      isGrpc: false,
      rawMessage: 'ETIMEDOUT',
      displayMessage: 'Request timed out.',
      durationMs: 300,
    });
    expect(res.grpcStatus).toBeUndefined();
    expect(res.status).toBe(504);
  });

  it('uses grpcCodeToHttpLike for arbitrary gRPC codes', () => {
    const res = buildSyntheticGrpcRunResponse({
      grpcStatus: 12,
      message: 'Not implemented',
      durationMs: 10,
    });
    expect(res.grpcStatus).toBe(12);
    expect(res.status).toBe(501);
  });
});
