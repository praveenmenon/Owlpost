/**
 * Default request timeout in seconds (5 minutes).
 * Used when a request does not specify a timeout. Keep in sync with backend/desktop defaults.
 */
export const DEFAULT_REQUEST_TIMEOUT_SECONDS = 300;

/**
 * Maximum allowed request timeout in seconds (1 hour).
 * Upper bound for the configurable timeout field in the UI.
 */
export const MAX_REQUEST_TIMEOUT_SECONDS = 3600;

/** Standalone CLI archives until the bundled `owlpost` command lands. */
export const STANDALONE_CLI_DOWNLOAD_URL = 'https://github.com/praveenmenon/Owlpost/releases';
