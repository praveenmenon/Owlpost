/** Shared HTTP/API error type for cloud + codec paths. */

export class ApiError extends Error {
  dependencyCheck?: import('./types').ProtoDependencyCheck;
  isErrorResponse?: boolean;
  decodedError?: string;
  errorBodyBase64?: string;
  retryAfterSeconds?: number;

  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}
