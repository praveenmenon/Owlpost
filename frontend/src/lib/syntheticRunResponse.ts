import type { RunResponse } from './types';
import { grpcCodeToHttpLike } from './grpc-status';
import { stripIpcErrorWrapper } from './requestErrorMessage';

export type ClientFailureKind = 'unavailable' | 'deadline' | 'unknown';

type SyntheticRunMeta = {
  durationMs: number;
  networkDurationMs: number;
  isProtobuf?: boolean;
};

export type SyntheticRunResponse = RunResponse & { __meta: SyntheticRunMeta };

/** Classify a client-side runtime failure from raw error text. */
export function classifyClientFailure(rawMessage: string): ClientFailureKind {
  const core = stripIpcErrorWrapper(rawMessage);
  if (/ERR_CONNECTION_TIMED_OUT|ETIMEDOUT|timed out|timeout|deadline|DEADLINE_EXCEEDED|aborted/i.test(core)) {
    return 'deadline';
  }
  if (
    /ERR_CONNECTION_REFUSED|ECONNREFUSED|connection refused|ERR_NAME_NOT_RESOLVED|ENOTFOUND|getaddrinfo|ERR_ADDRESS_UNREACHABLE|EHOSTUNREACH|network unreachable|ERR_CERT|certificate|SSL|TLS|UNAVAILABLE|unavailable|Could not resolve|Host unreachable|Secure connection failed|Connection failed/i.test(
      core,
    )
  ) {
    return 'unavailable';
  }
  return 'unknown';
}

export function grpcStatusForClientFailure(kind: ClientFailureKind): number {
  switch (kind) {
    case 'deadline':
      return 4;
    case 'unavailable':
      return 14;
    default:
      return 2;
  }
}

export function httpStatusForClientFailure(kind: ClientFailureKind): number {
  switch (kind) {
    case 'deadline':
      return 504;
    case 'unavailable':
      return 503;
    default:
      return 500;
  }
}

export function buildSyntheticGrpcRunResponse(opts: {
  grpcStatus: number;
  message: string;
  durationMs: number;
  isProtobuf?: boolean;
}): SyntheticRunResponse {
  const { grpcStatus, message, durationMs, isProtobuf } = opts;
  return {
    status: grpcCodeToHttpLike(grpcStatus),
    grpcStatus,
    grpcMessage: message,
    decoded: message,
    headers: { 'Content-Type': 'application/grpc' },
    networkDurationMs: durationMs,
    __meta: {
      durationMs,
      networkDurationMs: durationMs,
      isProtobuf: !!isProtobuf,
    },
  };
}

export function buildSyntheticHttpRunResponse(opts: {
  status: number;
  message: string;
  durationMs: number;
}): SyntheticRunResponse {
  const { status, message, durationMs } = opts;
  return {
    status,
    decoded: message,
    headers: {},
    networkDurationMs: durationMs,
    __meta: {
      durationMs,
      networkDurationMs: durationMs,
    },
  };
}

export function buildSyntheticCancelledResponse(opts: {
  isGrpc: boolean;
  durationMs: number;
  isProtobuf?: boolean;
}): SyntheticRunResponse {
  const cancelMessage = 'Cancelled by user';
  if (opts.isGrpc) {
    return buildSyntheticGrpcRunResponse({
      grpcStatus: 1,
      message: cancelMessage,
      durationMs: opts.durationMs,
      isProtobuf: opts.isProtobuf,
    });
  }
  return buildSyntheticHttpRunResponse({
    status: 499,
    message: cancelMessage,
    durationMs: opts.durationMs,
  });
}

export function buildSyntheticClientFailureResponse(opts: {
  isGrpc: boolean;
  rawMessage: string;
  displayMessage: string;
  durationMs: number;
  isProtobuf?: boolean;
}): SyntheticRunResponse {
  const kind = classifyClientFailure(opts.rawMessage);
  if (opts.isGrpc) {
    return buildSyntheticGrpcRunResponse({
      grpcStatus: grpcStatusForClientFailure(kind),
      message: opts.displayMessage,
      durationMs: opts.durationMs,
      isProtobuf: opts.isProtobuf,
    });
  }
  return buildSyntheticHttpRunResponse({
    status: httpStatusForClientFailure(kind),
    message: opts.displayMessage,
    durationMs: opts.durationMs,
  });
}
