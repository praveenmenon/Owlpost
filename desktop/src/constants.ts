/**
 * Default request timeout in milliseconds (5 minutes).
 * Used when a request does not specify a timeout. Keep in sync with backend/frontend defaults.
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 300_000;

/** Max time to wait for gRPC channel connect before failing (unreachable hosts). */
export const GRPC_CONNECT_TIMEOUT_MS = 15_000;
