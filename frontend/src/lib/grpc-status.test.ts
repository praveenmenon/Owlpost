import { describe, expect, it } from 'vitest';
import {
  GRPC_CODE_TO_NAME,
  getGrpcStatusDescription,
  getGrpcStatusLabel,
  getGrpcStatusName,
  grpcCodeToHttpLike,
  grpcStatusToHttp,
} from './grpc-status';

describe('grpc-status', () => {
  const httpExpectations: Record<number, number> = {
    0: 200,
    1: 499,
    2: 500,
    3: 400,
    4: 504,
    5: 404,
    6: 409,
    7: 403,
    8: 429,
    9: 400,
    10: 409,
    11: 400,
    12: 501,
    13: 500,
    14: 503,
    15: 500,
    16: 401,
  };

  it('defines all 17 canonical gRPC codes', () => {
    expect(Object.keys(GRPC_CODE_TO_NAME)).toHaveLength(17);
    for (let code = 0; code <= 16; code++) {
      expect(GRPC_CODE_TO_NAME[code]).toBeTruthy();
      expect(getGrpcStatusDescription(code)).toMatch(/^In gRPC,/);
    }
  });

  it('maps each canonical code to the expected HTTP-like status', () => {
    for (let code = 0; code <= 16; code++) {
      expect(grpcCodeToHttpLike(code)).toBe(httpExpectations[code]);
      expect(grpcStatusToHttp(code)).toBe(httpExpectations[code]);
    }
  });

  it('labels canonical codes as "N NAME"', () => {
    expect(getGrpcStatusLabel(0)).toBe('0 OK');
    expect(getGrpcStatusLabel(14)).toBe('14 UNAVAILABLE');
    expect(getGrpcStatusName(2)).toBe('UNKNOWN');
  });

  it('labels out-of-range codes without reusing UNKNOWN', () => {
    expect(getGrpcStatusLabel(17)).toBe('17 (invalid gRPC code)');
    expect(getGrpcStatusName(17)).toBe('(invalid gRPC code)');
    expect(getGrpcStatusDescription(17)).toBe('Non-standard gRPC status code.');
    expect(grpcCodeToHttpLike(17)).toBe(500);
  });
});
