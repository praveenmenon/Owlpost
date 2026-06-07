import type { ResponseFormatTag } from './types';

export type ResponseViewMode = 'httpJson' | 'protobuf';
export type { ResponseFormatTag };

export type ResponseViewInput = {
  response: {
    headers?: Record<string, string>;
    decoded?: string;
    raw?: string;
    decodeError?: string;
    grpcStatus?: number;
    responseFormat?: ResponseFormatTag;
  } | null;
  isGrpcRequest?: boolean;
  hasStreamTimeline?: boolean;
  /** From RunResponse.responseFormat or __meta.responseFormat */
  responseFormat?: ResponseFormatTag | null;
};

function getContentType(headers: Record<string, string> | undefined): string {
  if (!headers) return '';
  const entry = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type');
  return entry ? String(entry[1]) : '';
}

function isJsonContentType(contentType: string): boolean {
  return /application\/(.+\+)?json/i.test(contentType);
}

function isProtobufContentType(contentType: string): boolean {
  return /application\/(x-protobuf|octet-stream)/i.test(contentType);
}

function decodedLooksLikeJson(decoded: string | undefined): boolean {
  if (!decoded?.trim()) return false;
  try {
    const parsed = JSON.parse(decoded);
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
}

/** How the last response should be presented (tabs, labels) — based on response data, not request editor mode. */
export function deriveResponseViewMode(input: ResponseViewInput): ResponseViewMode {
  if (input.isGrpcRequest || input.hasStreamTimeline) return 'protobuf';
  const resp = input.response;
  if (resp?.grpcStatus != null) return 'protobuf';

  const tagged =
    input.responseFormat ??
    resp?.responseFormat ??
    undefined;
  if (tagged === 'json') return 'httpJson';
  if (tagged === 'protobuf') return 'protobuf';

  if (!resp) return 'httpJson';

  const raw = resp.raw ?? '';
  if (raw.startsWith('base64:') || raw.startsWith('#binary')) return 'protobuf';

  const contentType = getContentType(resp.headers);
  if (isProtobufContentType(contentType)) return 'protobuf';
  if (isJsonContentType(contentType) && (resp.decoded || decodedLooksLikeJson(resp.decoded))) {
    return 'httpJson';
  }

  if (resp.decoded && decodedLooksLikeJson(resp.decoded) && !isProtobufContentType(contentType)) {
    return 'httpJson';
  }

  if (resp.decodeError && isProtobufContentType(contentType)) return 'protobuf';

  return 'protobuf';
}
