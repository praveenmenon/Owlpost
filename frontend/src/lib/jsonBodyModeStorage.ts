import type { HttpBodyMode } from './types';

const MODE_PREFIX = 'dh:protoExp:httpBodyMode:';
const RAW_PREFIX = 'dh:protoExp:rawJsonBody:';

function keyFor(prefix: string, requestId: string): string {
  return `${prefix}${requestId}`;
}

export function loadHttpBodyMode(requestId: string | null | undefined): HttpBodyMode | null {
  if (!requestId) return null;
  try {
    const value = localStorage.getItem(keyFor(MODE_PREFIX, requestId));
    return value === 'none' || value === 'json' || value === 'protobuf' ? value : null;
  } catch {
    return null;
  }
}

export function saveHttpBodyMode(requestId: string | null | undefined, mode: HttpBodyMode): void {
  if (!requestId) return;
  try {
    localStorage.setItem(keyFor(MODE_PREFIX, requestId), mode);
  } catch {
    // ignore write failures
  }
}

export function loadRawJsonBody(requestId: string | null | undefined): string | null {
  if (!requestId) return null;
  try {
    const value = localStorage.getItem(keyFor(RAW_PREFIX, requestId));
    return value == null ? null : value;
  } catch {
    return null;
  }
}

export function saveRawJsonBody(requestId: string | null | undefined, body: string): void {
  if (!requestId) return;
  try {
    localStorage.setItem(keyFor(RAW_PREFIX, requestId), body);
  } catch {
    // ignore write failures
  }
}
