import { isSecretKey, type VariableSecretMeta } from '../secretVariables';

const SENSITIVE_PARTS = new Set([
  'token',
  'secret',
  'password',
  'passwd',
  'credential',
  'auth',
  'session',
  'cookie',
  'private',
]);

/** Non-secret suffixes after "session" (session_duration, sessionTimeout, …). */
const SESSION_NON_SECRET_SUFFIXES = new Set([
  'duration',
  'timeout',
  'ttl',
  'expiry',
  'expire',
  'maxage',
  'length',
  'time',
]);

const JWT_RE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const AWS_KEY_RE = /AKIA[0-9A-Z]{16}/;
const PRIVATE_KEY_RE = /-----BEGIN[\s\S]*PRIVATE KEY-----/;
const PLACEHOLDER_ONLY_RE = /^(Bearer\s+|Basic\s+)?(\{\{\s*[^{}]+\s*\}\}\s*)+$/i;

/** Split a key on camelCase, underscores, hyphens, and dots; lowercase parts. */
export function splitKeyParts(key: string): string[] {
  const raw = String(key || '').trim();
  if (!raw) return [];
  const spaced = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ');
  return spaced
    .split(/\s+/)
    .map((p) => p.toLowerCase())
    .filter(Boolean);
}

export function matchesSensitiveName(key: string): boolean {
  const parts = splitKeyParts(key);
  if (parts.length === 0) return false;

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === 'apikey') return true;

    if (p === 'token') {
      // page_token / next_page_token are pagination cursors, not secrets.
      if (i > 0 && parts[i - 1] === 'page') continue;
      return true;
    }

    if (p === 'session') {
      // session, sessionId, sessionToken, sessionKey, x-session-id — yes.
      // session_duration / session_timeout — no.
      const others = parts.filter((_, idx) => idx !== i);
      if (others.some((o) => SESSION_NON_SECRET_SUFFIXES.has(o))) continue;
      return true;
    }

    if (SENSITIVE_PARTS.has(p)) return true;
  }

  // Consecutive "api" + "key"
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === 'api' && parts[i + 1] === 'key') return true;
  }
  return false;
}

export function isPlaceholderOnly(value: string): boolean {
  const v = String(value || '').trim();
  if (!v) return false;
  return PLACEHOLDER_ONLY_RE.test(v);
}

export function looksLikeCredentialValue(value: string): boolean {
  const v = String(value || '').trim();
  if (!v) return false;
  if (isPlaceholderOnly(v)) return false;
  if (JWT_RE.test(v)) return true;
  if (/^Bearer\s+/i.test(v) || /^Basic\s+/i.test(v)) return true;
  if (AWS_KEY_RE.test(v)) return true;
  if (PRIVATE_KEY_RE.test(v)) return true;
  return false;
}

export type SensitiveReason = 'explicit-secret' | 'name' | 'value' | false;

/**
 * Export-only sensitivity check. Does not change isSecretKey / Go matchesSecretPattern.
 * - Explicit isSecret:false skips name checks but still runs the value check.
 * - Name matches can later be kept via Keep value in the preview.
 */
export function sensitiveReason(
  key: string,
  value: string,
  meta?: VariableSecretMeta,
): SensitiveReason {
  const k = String(key || '').trim();
  if (!k) return false;

  if (looksLikeCredentialValue(value)) return 'value';

  if (meta?.[k]?.isSecret === false) {
    return false;
  }

  if (meta?.[k]?.isSecret === true) return 'explicit-secret';
  if (isSecretKey(k, meta)) return 'explicit-secret';
  if (matchesSensitiveName(k)) return 'name';
  return false;
}

export function isSensitiveForExport(
  key: string,
  value: string,
  meta?: VariableSecretMeta,
): boolean {
  return sensitiveReason(key, value, meta) !== false;
}

/** Last path segment of a dotted/slash body path, for name matching. */
export function lastPathPart(path: string): string {
  const p = String(path || '').trim();
  if (!p) return '';
  const parts = p.split(/[./]/);
  return parts[parts.length - 1] || p;
}
