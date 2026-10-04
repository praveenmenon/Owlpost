/**
 * Canonical gRPC status codes (0–16) and names. Single source of truth for display and mapping.
 * @see https://grpc.io/docs/guides/status/
 */
export const GRPC_CODE_TO_NAME: Record<number, string> = {
  0: "OK",
  1: "CANCELLED",
  2: "UNKNOWN",
  3: "INVALID_ARGUMENT",
  4: "DEADLINE_EXCEEDED",
  5: "NOT_FOUND",
  6: "ALREADY_EXISTS",
  7: "PERMISSION_DENIED",
  8: "RESOURCE_EXHAUSTED",
  9: "FAILED_PRECONDITION",
  10: "ABORTED",
  11: "OUT_OF_RANGE",
  12: "UNIMPLEMENTED",
  13: "INTERNAL",
  14: "UNAVAILABLE",
  15: "DATA_LOSS",
  16: "UNAUTHENTICATED",
};

/** Human-readable description for each gRPC status code (for hover tooltips). */
export const GRPC_CODE_DESCRIPTION: Record<number, string> = {
  0: "In gRPC, 0 OK means the RPC completed successfully.",
  1: "In gRPC, 1 CANCELLED means the operation was cancelled, usually by the client.",
  2: "In gRPC, 2 UNKNOWN means an unspecified error occurred.",
  3: "In gRPC, 3 INVALID_ARGUMENT means the client sent invalid or malformed request data.",
  4: "In gRPC, 4 DEADLINE_EXCEEDED means the operation did not complete within the allowed time.",
  5: "In gRPC, 5 NOT_FOUND means the requested resource does not exist.",
  6: "In gRPC, 6 ALREADY_EXISTS means the resource the client tried to create already exists.",
  7: "In gRPC, 7 PERMISSION_DENIED means the caller does not have permission for this operation.",
  8: "In gRPC, 8 RESOURCE_EXHAUSTED means quota, rate limit, or server capacity was exceeded.",
  9: "In gRPC, 9 FAILED_PRECONDITION means the operation was rejected because the system is not in a required state.",
  10: "In gRPC, 10 ABORTED means the operation was aborted (e.g. due to a conflict).",
  11: "In gRPC, 11 OUT_OF_RANGE means an argument was outside the valid range.",
  12: "In gRPC, 12 UNIMPLEMENTED means the operation is not implemented or supported.",
  13: "In gRPC, 13 INTERNAL means an unexpected error occurred on the server.",
  14: "In gRPC, 14 UNAVAILABLE means the service is temporarily unreachable or overloaded.",
  15: "In gRPC, 15 DATA_LOSS means unrecoverable data loss or corruption.",
  16: "In gRPC, 16 UNAUTHENTICATED means the request does not have valid authentication credentials.",
};

/** Returns the official gRPC status name for a numeric code. Out-of-range codes return empty string. */
export function getGrpcStatusName(code: number): string {
  if (code in GRPC_CODE_TO_NAME) return GRPC_CODE_TO_NAME[code as keyof typeof GRPC_CODE_TO_NAME];
  return "(invalid gRPC code)";
}

/** True when code is a canonical gRPC status (0–16). */
export function isCanonicalGrpcStatus(code: number): boolean {
  return code in GRPC_CODE_TO_NAME;
}

/** Returns a display label like "0 OK", "14 UNAVAILABLE", or "17 (invalid gRPC code)". */
export function getGrpcStatusLabel(code: number): string {
  if (code in GRPC_CODE_TO_NAME) {
    return `${code} ${GRPC_CODE_TO_NAME[code as keyof typeof GRPC_CODE_TO_NAME]}`;
  }
  return `${code} (invalid gRPC code)`;
}

/** Returns a short description of the gRPC status code for tooltips. */
export function getGrpcStatusDescription(code: number): string {
  if (code in GRPC_CODE_DESCRIPTION) return GRPC_CODE_DESCRIPTION[code as keyof typeof GRPC_CODE_DESCRIPTION];
  return "Non-standard gRPC status code.";
}

/** Maps gRPC code to an HTTP-like status for coloring (success / 4xx / 5xx). */
export function grpcCodeToHttpLike(code: number): number {
  if (code === 0) return 200;
  if (code >= 3 && code <= 16) {
    const map: Record<number, number> = {
      3: 400,  // INVALID_ARGUMENT
      4: 504,  // DEADLINE_EXCEEDED
      5: 404,  // NOT_FOUND
      6: 409,  // ALREADY_EXISTS
      7: 403,  // PERMISSION_DENIED
      8: 429,  // RESOURCE_EXHAUSTED
      9: 400,  // FAILED_PRECONDITION
      10: 409, // ABORTED
      11: 400, // OUT_OF_RANGE
      12: 501, // UNIMPLEMENTED
      13: 500, // INTERNAL
      14: 503, // UNAVAILABLE
      15: 500, // DATA_LOSS
      16: 401, // UNAUTHENTICATED
    };
    return map[code] ?? 500;
  }
  // 1 CANCELLED, 2 UNKNOWN
  return code === 1 ? 499 : 500;
}

/** Alias used by the run pipeline when mapping gRPC codes to HTTP-like status. */
export const grpcStatusToHttp = grpcCodeToHttpLike;
