/**
 * ProtoCodec — encode/decode via cloud or sidecar.
 * Sibling to TransportRouter; not part of resolveTransport.
 * Cloud HTTP is attached once from api.ts to avoid circular imports.
 */

import { ApiError } from './apiError';
import { getSidecarBase } from './config';
import {
  ensureGuestSidecarProtosBeforeCodec,
  shouldUseSidecarCodec,
} from './guestSidecar';
import { sidecarDecode, sidecarEncode, SidecarClientError } from './sidecarClient';

type CloudRequest = <T = unknown>(endpoint: string, options?: RequestInit) => Promise<T>;

let cloudRequest: CloudRequest | null = null;

/** Wire cloud /api/encode|/api/decode (call once from api.ts after apiRequest exists). */
export function attachProtoCodecCloudRequest(fn: CloudRequest): void {
  cloudRequest = fn;
}

function requireCloudRequest(): CloudRequest {
  if (!cloudRequest) {
    throw new Error('ProtoCodec cloud request is not attached');
  }
  return cloudRequest;
}

export async function encodeBodyRequest(body: Record<string, unknown>): Promise<{
  contentType: string;
  bodyBase64: string;
  isError?: boolean;
  decoded?: string;
}> {
  if (shouldUseSidecarCodec(body.messageType)) {
    await ensureGuestSidecarProtosBeforeCodec(body.collectionId);
    try {
      return await sidecarEncode(getSidecarBase(), body);
    } catch (err) {
      if (err instanceof SidecarClientError) {
        const apiErr = new ApiError(err.status, err.message);
        if (err.isErrorResponse && err.decodedError) {
          apiErr.isErrorResponse = true;
          apiErr.decodedError = err.decodedError;
          apiErr.errorBodyBase64 = err.errorBodyBase64;
        }
        throw apiErr;
      }
      throw err;
    }
  }
  return requireCloudRequest()('/api/encode', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function decodeBodyRequest(body: Record<string, unknown>): Promise<{
  decoded: string;
  decodeError?: string;
}> {
  if (shouldUseSidecarCodec(body.responseType)) {
    await ensureGuestSidecarProtosBeforeCodec(body.collectionId);
    return sidecarDecode(getSidecarBase(), body);
  }
  return requireCloudRequest()('/api/decode', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
