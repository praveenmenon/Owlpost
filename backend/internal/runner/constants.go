package runner

// Default request timeout (seconds). Used when a request does not specify a timeout.
// 5 minutes; keep in sync with frontend/desktop defaults.
const DefaultRequestTimeoutSec = 300

// DefaultRequestTimeoutMs is DefaultRequestTimeoutSec in milliseconds (for DB/API fields that store ms).
const DefaultRequestTimeoutMs = DefaultRequestTimeoutSec * 1000
