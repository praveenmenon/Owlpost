package runner

// Default request timeout (seconds). Used when a request does not specify a timeout.
// 5 minutes; keep in sync with frontend/desktop defaults.
const DefaultRequestTimeoutSec = 300

// DefaultGrpcConnectTimeoutSec is the max wait for gRPC channel connect before failing.
// Keep in sync with desktop GRPC_CONNECT_TIMEOUT_MS (15_000).
const DefaultGrpcConnectTimeoutSec = 15

// DefaultRequestTimeoutMs is DefaultRequestTimeoutSec in milliseconds (for DB/API fields that store ms).
const DefaultRequestTimeoutMs = DefaultRequestTimeoutSec * 1000
