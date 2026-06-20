import { crossFetch } from '../platform/transport';

export class SidecarClientError extends Error {
  /** Structured protobuf encode error (matches cloud /api/encode 400 body). */
  isErrorResponse?: boolean;
  decodedError?: string;
  errorBodyBase64?: string;

  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'SidecarClientError';
  }
}

/** POST/GET JSON against the loopback sidecar (Phase 0 guest path). */
export async function sidecarFetch<T>(
  base: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const normalizedBase = String(base || '').replace(/\/+$/, '');
  if (!normalizedBase) {
    throw new SidecarClientError(503, 'Local sidecar base URL is empty');
  }
  const response = await crossFetch(`${normalizedBase}${path}`, {
    method: init?.method ?? 'GET',
    headers: (init?.headers as Record<string, string> | undefined) ?? { 'Content-Type': 'application/json' },
    body: init?.body ?? undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    let errorData: Record<string, unknown> | null = null;
    try {
      errorData = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      // plain text error body
    }
    const message =
      typeof errorData?.error === 'string'
        ? errorData.error
        : text || `HTTP ${response.status}`;
    const err = new SidecarClientError(response.status, message);
    if (errorData?.isError === true && typeof errorData.decoded === 'string') {
      err.isErrorResponse = true;
      err.decodedError = errorData.decoded;
      if (typeof errorData.bodyBase64 === 'string') {
        err.errorBodyBase64 = errorData.bodyBase64;
      }
    }
    throw err;
  }
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

export async function sidecarEncode(
  base: string,
  body: Record<string, unknown>,
): Promise<{ contentType: string; bodyBase64: string; isError?: boolean; decoded?: string }> {
  return sidecarFetch(base, '/v1/encode', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function sidecarDecode(
  base: string,
  body: Record<string, unknown>,
): Promise<{ decoded: string; decodeError?: string }> {
  return sidecarFetch(base, '/v1/decode', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
