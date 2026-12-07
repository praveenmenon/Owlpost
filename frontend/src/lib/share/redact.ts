import type { VariableSecretMeta } from '../secretVariables';
import {
  isPlaceholderOnly,
  isSensitiveForExport,
  lastPathPart,
  looksLikeCredentialValue,
  matchesSensitiveName,
  sensitiveReason,
} from './sensitive';
import type { ShareClear, ShareEnvironment, ShareRequest, ShareWarning } from './types';

const ALWAYS_CLEAR_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
]);

export type RedactOptions = {
  /** Keys the user chose to Keep value for (name-only matches). */
  keepKeys?: Set<string>;
};

export type RedactResult<T> = {
  value: T;
  clears: ShareClear[];
  warnings: ShareWarning[];
};

function recordClear(
  clears: ShareClear[],
  where: string,
  key: string,
  reason: ReturnType<typeof sensitiveReason> | 'header',
): void {
  clears.push({
    where,
    key,
    nameOnly: reason === 'name',
    keepable: reason === 'name',
  });
}

/**
 * Redact environment / collection variables.
 * keepKeys: name-only matches the user chose to keep — not added to secretKeys,
 * written with variableMeta isSecret:false.
 */
export function redactVariables(
  variables: Record<string, string> | undefined,
  secretKeys: string[] | undefined,
  variableMeta: VariableSecretMeta | undefined,
  where: string,
  opts?: RedactOptions,
): RedactResult<{
  variables: Record<string, string>;
  secretKeys: string[];
  variableMeta: VariableSecretMeta;
}> {
  const clears: ShareClear[] = [];
  const warnings: ShareWarning[] = [];
  const keep = opts?.keepKeys || new Set<string>();
  const meta: VariableSecretMeta = { ...(variableMeta || {}) };
  const secrets = new Set(secretKeys || []);
  const out: Record<string, string> = {};

  for (const [key, rawVal] of Object.entries(variables || {})) {
    const value = rawVal ?? '';
    if (keep.has(key)) {
      // Keep only bypasses a name-only match. Explicit secrets and credential
      // values stay cleared, even when another environment kept the same name.
      const explicitSecret = secrets.has(key) || meta[key]?.isSecret === true;
      if (explicitSecret || looksLikeCredentialValue(value)) {
        out[key] = '';
        secrets.add(key);
        meta[key] = { isSecret: true };
        recordClear(clears, where, key, explicitSecret ? 'explicit-secret' : 'value');
      } else {
        out[key] = value;
        secrets.delete(key);
        meta[key] = { isSecret: false };
      }
      continue;
    }

    const reason = sensitiveReason(key, value, meta);
    if (reason === false && !secrets.has(key) && meta[key]?.isSecret !== true) {
      out[key] = value;
      continue;
    }
    // Always-cleared (explicit secret / value / name)
    const effective = reason === false ? 'explicit-secret' : reason;
    out[key] = '';
    if (effective === 'name') {
      // Name-only: clear by default, keepable; still mark for secretKeys unless kept
      secrets.add(key);
      meta[key] = { isSecret: true };
    } else {
      secrets.add(key);
      meta[key] = { isSecret: true };
    }
    recordClear(clears, where, key, effective);
  }

  // Include secret key names that had no value in the map
  for (const key of secretKeys || []) {
    if (!(key in out)) {
      out[key] = '';
      secrets.add(key);
      if (!meta[key]) meta[key] = { isSecret: true };
      recordClear(clears, where, key, 'explicit-secret');
    }
  }

  return {
    value: {
      variables: out,
      secretKeys: [...secrets].sort(),
      variableMeta: meta,
    },
    clears,
    warnings,
  };
}

export function redactHeaders(
  headers: { key: string; value: string }[] | undefined,
  where: string,
): RedactResult<{ key: string; value: string }[]> {
  const clears: ShareClear[] = [];
  const warnings: ShareWarning[] = [];
  const out = (headers || []).map((h) => {
    const key = h.key;
    const value = h.value ?? '';
    const lower = key.trim().toLowerCase();
    if (isPlaceholderOnly(value)) {
      return { key, value };
    }
    if (ALWAYS_CLEAR_HEADERS.has(lower)) {
      if (value !== '') {
        clears.push({ where, key, nameOnly: false, keepable: false });
      }
      return { key, value: '' };
    }
    const reason = sensitiveReason(key, value);
    if (reason) {
      recordClear(clears, where, key, reason === 'name' ? 'name' : reason);
      return { key, value: '' };
    }
    return { key, value };
  });
  return { value: out, clears, warnings };
}

/**
 * Edit URL query in place. Never use URL() / re-encode.
 * Path and fragment stay byte-for-byte the same.
 */
function decodeQueryComponent(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return raw;
  }
}

export function redactUrlQuery(url: string, where: string): RedactResult<string> {
  const clears: ShareClear[] = [];
  const warnings: ShareWarning[] = [];
  const qIdx = url.indexOf('?');
  if (qIdx < 0) return { value: url, clears, warnings };

  const hashIdx = url.indexOf('#', qIdx);
  const before = url.slice(0, qIdx + 1);
  const query = hashIdx >= 0 ? url.slice(qIdx + 1, hashIdx) : url.slice(qIdx + 1);
  const after = hashIdx >= 0 ? url.slice(hashIdx) : '';

  const parts = query.split('&');
  const newParts = parts.map((part) => {
    if (!part) return part;
    const eq = part.indexOf('=');
    if (eq < 0) {
      // bare flag — check name only
      if (isSensitiveForExport(part, '') || matchesSensitiveName(part)) {
        clears.push({ where, key: part, nameOnly: true, keepable: true });
      }
      return part;
    }
    const name = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (isPlaceholderOnly(value)) return part;
    const reason = sensitiveReason(decodeQueryComponent(name), decodeQueryComponent(value));
    if (reason) {
      recordClear(clears, where, name, reason);
      return `${name}=`;
    }
    return part;
  });

  return { value: before + newParts.join('&') + after, clears, warnings };
}

/**
 * In-place redaction of rawJsonBody string values.
 * Pattern: "key": "value" — never re-serialize.
 */
export function redactRawJsonBody(
  body: string,
  where: string,
): RedactResult<string> {
  const clears: ShareClear[] = [];
  const warnings: ShareWarning[] = [];
  if (!body) return { value: body, clears, warnings };

  // Match "key": "value" string pairs. Value may contain escaped quotes.
  const re = /("([^"\\]|\\.)*")\s*:\s*("([^"\\]|\\.)*")/g;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const full = m[0];
    const keyLit = m[1];
    const valLit = m[3];
    const key = JSON.parse(keyLit) as string;
    let value: string;
    try {
      value = JSON.parse(valLit) as string;
    } catch {
      out += body.slice(last, m.index + full.length);
      last = m.index + full.length;
      continue;
    }

    const part = lastPathPart(key);
    let clear = false;
    let reason: ReturnType<typeof sensitiveReason> | false = false;

    if (looksLikeCredentialValue(value)) {
      clear = true;
      reason = 'value';
    } else if (!isPlaceholderOnly(value) && matchesSensitiveName(part)) {
      clear = true;
      reason = 'name';
    }

    out += body.slice(last, m.index);
    if (clear) {
      // Replace the value literal, not the first copy of that text (the key
      // when the secret value equals the key name).
      const colon = full.indexOf(':');
      const prefixLen = full.indexOf(valLit, colon + 1);
      out += full.slice(0, prefixLen) + '""';
      recordClear(clears, where, key, reason || 'name');
    } else {
      out += full;
    }
    last = m.index + full.length;
  }
  out += body.slice(last);
  out = clearLooseCredentialStrings(out, where, clears);
  warnUnredactableJson(body, where, warnings);

  // Warn on credential-looking substrings that weren't cleared as string pairs
  // (e.g. JWT as bare text). Plan: warn only for unmatched patterns is covered
  // by looking at remaining JWT/private-key after redaction of known pairs.
  return { value: out, clears, warnings };
}

/** Credential-looking strings that are not object keys, such as array elements. */
function clearLooseCredentialStrings(body: string, where: string, clears: ShareClear[]): string {
  let i = 0;
  let result = '';
  const n = body.length;
  while (i < n) {
    if (body[i] !== '"') {
      result += body[i];
      i++;
      continue;
    }
    const start = i;
    i++;
    while (i < n) {
      if (body[i] === '\\') {
        i += 2;
        continue;
      }
      if (body[i] === '"') {
        i++;
        break;
      }
      i++;
    }
    const lit = body.slice(start, i);
    let j = i;
    while (j < n && /\s/.test(body[j])) j++;
    if (body[j] === ':') {
      result += lit;
      continue;
    }
    let value = '';
    try {
      value = JSON.parse(lit) as string;
    } catch {
      result += lit;
      continue;
    }
    if (!looksLikeCredentialValue(value)) {
      result += lit;
      continue;
    }
    result += '""';
    clears.push({ where, key: 'value', nameOnly: false, keepable: false });
  }
  return result;
}

/**
 * Sensitive keys whose values are not JSON strings cannot be cleared in place.
 * Walks nested objects and arrays, and skips text inside string values.
 */
function warnUnredactableJson(body: string, where: string, warnings: ShareWarning[]): void {
  const seen = new Set<string>();
  const n = body.length;
  let i = 0;
  while (i < n) {
    if (body[i] !== '"') {
      i++;
      continue;
    }
    const start = i;
    i++;
    while (i < n) {
      if (body[i] === '\\') {
        i += 2;
        continue;
      }
      if (body[i] === '"') {
        i++;
        break;
      }
      i++;
    }
    const keyLit = body.slice(start, i);
    let j = i;
    while (j < n && /\s/.test(body[j])) j++;
    if (body[j] !== ':') continue;
    i = j + 1;
    while (i < n && /\s/.test(body[i])) i++;
    const ch = body[i];
    if (!ch || ch === '"') continue;
    let key = '';
    try {
      key = JSON.parse(keyLit) as string;
    } catch {
      continue;
    }
    if (!matchesSensitiveName(lastPathPart(key)) || seen.has(key)) continue;
    seen.add(key);
    warnings.push({
      kind: 'unredactable-secret',
      message: `Cannot share: ${where} has a non-string secret "${key}" that cannot be cleared without rewriting the JSON.`,
    });
  }
}

export function redactBodyFields(
  body: { path: string; value: string }[] | undefined,
  where: string,
): RedactResult<{ path: string; value: string }[]> {
  const clears: ShareClear[] = [];
  const warnings: ShareWarning[] = [];
  const out = (body || []).map((b) => {
    const part = lastPathPart(b.path);
    const value = b.value ?? '';
    if (isPlaceholderOnly(value)) return { ...b, value };

    if (looksLikeCredentialValue(value)) {
      recordClear(clears, where, b.path, 'value');
      return { path: b.path, value: '' };
    }
    if (matchesSensitiveName(part)) {
      // Non-string-ish: if value looks like JSON object/number, warn
      const trimmed = value.trim();
      if (trimmed && (trimmed.startsWith('{') || trimmed.startsWith('[') || /^-?\d+(\.\d+)?$/.test(trimmed))) {
        warnings.push({
          kind: 'unredactable-secret',
          message: `Cannot share: sensitive body field "${b.path}" holds a non-string value that cannot be cleared without rewriting it.`,
        });
        return { ...b };
      }
      recordClear(clears, where, b.path, 'name');
      return { path: b.path, value: '' };
    }
    return { ...b };
  });
  return { value: out, clears, warnings };
}

export function redactRequest(
  req: ShareRequest,
  opts?: RedactOptions,
): RedactResult<ShareRequest> {
  const clears: ShareClear[] = [];
  const warnings: ShareWarning[] = [];
  const reqName = req.name || 'request';

  const urlR = redactUrlQuery(req.url || '', `query:${reqName}`);
  clears.push(...urlR.clears);
  warnings.push(...urlR.warnings);

  const headersR = redactHeaders(req.headers, `header:${reqName}`);
  clears.push(...headersR.clears);
  warnings.push(...headersR.warnings);

  let rawJsonBody = req.rawJsonBody;
  if (rawJsonBody) {
    const bodyR = redactRawJsonBody(rawJsonBody, `body:${reqName}`);
    rawJsonBody = bodyR.value;
    clears.push(...bodyR.clears);
    warnings.push(...bodyR.warnings);
  }

  const bodyR = redactBodyFields(req.body, `body:${reqName}`);
  clears.push(...bodyR.clears);
  warnings.push(...bodyR.warnings);

  // Keep applies to variables only. Request-field clears stay forced.
  for (const c of clears) c.keepable = false;
  void opts;

  return {
    value: {
      ...req,
      url: urlR.value,
      headers: headersR.value,
      rawJsonBody,
      body: bodyR.value,
    },
    clears,
    warnings,
  };
}

export function redactEnvironment(
  env: ShareEnvironment,
  opts?: RedactOptions,
): RedactResult<ShareEnvironment> {
  const r = redactVariables(
    env.variables,
    env.secretKeys,
    env.variableMeta,
    `environment:${env.name}`,
    opts,
  );
  return {
    value: {
      name: env.name,
      variables: r.value.variables,
      secretKeys: r.value.secretKeys.length ? r.value.secretKeys : undefined,
      variableMeta: Object.keys(r.value.variableMeta).length ? r.value.variableMeta : undefined,
    },
    clears: r.clears,
    warnings: r.warnings,
  };
}
