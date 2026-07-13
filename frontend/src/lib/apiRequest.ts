import { getApiBase } from './config';
import { crossFetch } from '../platform/transport';
import { trackAPIRequestExecution, trackRequestError, trackRateLimitExceeded } from '../analytics';

export class ApiError extends Error {
  dependencyCheck?: import('./types').ProtoDependencyCheck;

  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

// Fallback list for inferring rate-limit kind when the backend response doesn't include `limit_kind`
// (e.g., 429s from CDNs, proxies, or third-party services). For first-party 429s, we prefer
// the backend's `limit_kind` field (see rate-limit handling in apiRequest). Keep this in sync
// with backend/internal/httpapi/ratelimit.go if you need the fallback to be accurate.
const EXPENSIVE_ENDPOINTS = [
  '/api/run',
  '/api/demo/grpc/client-stream',
  '/api/demo/grpc/server-stream',
  '/api/demo/grpc/bidi-chunk',
  '/api/encode',
  '/api/decode',
  '/api/protobufs/register',
  '/api/protobufs/register/upload',
  '/api/protobufs/register/collection',
  '/api/protobufs/validate',
];

// Fallback inference for unstructured 429 responses; prefer errorData.limit_kind when available.
function inferRateLimitKind(endpoint: string): 'global' | 'auth' | 'expensive' {
  // Strip query string and hash, then trailing slash
  const pathNorm = endpoint.split(/[?#]/)[0].replace(/\/$/, '');
  if (pathNorm.includes('/login') || pathNorm.includes('/callback') || pathNorm === '/me' || pathNorm.endsWith('/me')) {
    return 'auth';
  }
  if (EXPENSIVE_ENDPOINTS.includes(pathNorm)) {
    return 'expensive';
  }
  return 'global';
}

export async function apiRequest<T = any>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const base = getApiBase();
  const url = `${base}${endpoint}`;
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, any> = {
    ...(isForm ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };

  // Fail fast if a request hangs (helps avoid infinite spinners)
  const controller = new AbortController();
  const timeoutMs = 15000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const startTime = performance.now();

  try {
    const response = await crossFetch(url, {
      ...options,
      headers,
      // Send cookies for session-based auth
      credentials: 'include',
      signal: controller.signal,
    });

    const duration = Math.round(performance.now() - startTime);

    if (!response.ok) {
      // Try to parse as JSON to check if it's a structured error response
      let errorData: any = null;
      const errorText = await response.text();
      try {
        errorData = JSON.parse(errorText);
      } catch {
        // Not JSON, treat as plain text error
      }

      const errorType = response.status === 429 ? 'RATE_LIMIT' : 'HTTP_ERROR';
      // Track failed API request
      trackAPIRequestExecution(
        options.method || 'GET',
        endpoint,
        false, // success = false
        duration,
        response.status,
        errorType,
      );

      // Track detailed error information
      trackRequestError(
        options.method || 'GET',
        url,
        errorType,
        `HTTP ${response.status}: ${errorText}`,
        duration,
        response.status,
      );

      // If this is a structured error response (from /api/encode with errorResponseType),
      // attach it to the error so the caller can handle it
      const apiError = new ApiError(response.status, errorText || `HTTP ${response.status}`);
      if (errorData && errorData.isError && errorData.decoded) {
        (apiError as any).isErrorResponse = true;
        (apiError as any).decodedError = errorData.decoded;
        (apiError as any).errorBodyBase64 = errorData.bodyBase64;
      }
      if (errorData && errorData.dependencyCheck && typeof errorData.dependencyCheck === 'object') {
        apiError.dependencyCheck = errorData.dependencyCheck;
      }
      // Rate limit (429): user-friendly message, retry_after, and dedicated analytics.
      // Handle both structured (JSON with limit_kind) and unstructured (CDN/proxy) 429 responses.
      if (response.status === 429) {
        let retryAfter: number | undefined;
        // Prefer structured response, fall back to Retry-After header
        if (errorData && typeof errorData.retry_after_seconds === 'number') {
          retryAfter = errorData.retry_after_seconds;
        } else {
          const headerVal = response.headers.get('Retry-After');
          if (headerVal) {
            const parsed = parseInt(headerVal, 10);
            if (!isNaN(parsed)) {
              retryAfter = parsed;
            }
          }
        }
        (apiError as any).retryAfterSeconds = retryAfter;
        const retryMsg = retryAfter != null && retryAfter > 0
          ? `Too many requests; please try again in ${retryAfter} second${retryAfter === 1 ? '' : 's'}.`
          : 'Too many requests; please try again later.';
        apiError.message = retryMsg;
        const limitKind = (errorData && typeof errorData.limit_kind === 'string' && errorData.limit_kind)
          ? errorData.limit_kind
          : inferRateLimitKind(endpoint);
        trackRateLimitExceeded(
          limitKind,
          endpoint,
          retryAfter,
          options.method || 'GET',
        );
      }
      throw apiError;
    }

    // Track successful API request
    trackAPIRequestExecution(
      options.method || 'GET',
      endpoint,
      true, // success = true
      duration,
      response.status,
    );

    if (response.status === 204) {
      return {} as T;
    }

    return response.json();
  } catch (error) {
    const duration = Math.round(performance.now() - startTime);

    // Track failed API request (for network errors, timeouts, etc.)
    if (error instanceof ApiError) {
      // Already tracked above for HTTP errors
    } else {
      // Network errors, timeouts, etc.
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      let errorType = 'NETWORK_ERROR';

      if (errorMessage.includes('timeout') || errorMessage.includes('aborted')) {
        errorType = 'TIMEOUT';
      } else if (errorMessage.includes('network') || errorMessage.includes('fetch')) {
        errorType = 'NETWORK_ERROR';
      }

      trackAPIRequestExecution(
        options.method || 'GET',
        endpoint,
        false, // success = false
        duration,
        undefined, // no status code for network errors
        errorType,
      );

      trackRequestError(
        options.method || 'GET',
        url,
        errorType,
        errorMessage,
        duration,
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
