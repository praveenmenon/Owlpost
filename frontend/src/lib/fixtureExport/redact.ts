import {
  isPlaceholderOnly,
  looksLikeCredentialValue,
  matchesSensitiveName,
} from '../share/sensitive';
import type { KnownSecret } from './knownSecrets';

const ALWAYS_REDACT_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
]);

export type FixtureClear = {
  where: 'header' | 'body';
  key: string;
  placeholder: string;
  original: string;
  keepable: boolean;
};

export type FixtureRedactWarning = {
  kind: string;
  message: string;
};

export type FixtureRedactResult = {
  json: string;
  metadata: Record<string, string>;
  clears: FixtureClear[];
  warnings: FixtureRedactWarning[];
};

type NameAllocator = {
  allocate: (preferred: string, original: string) => string;
};

function placeholderToken(name: string): string {
  return `{{${name}}}`;
}

export function toPlaceholderName(raw: string): string {
  const s = String(raw || '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  if (!s) return 'SECRET';
  if (/^[0-9]/.test(s)) return `VAR_${s}`;
  return s;
}

function isSafeVarName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

function matchKnownSecret(value: string, known: KnownSecret[]): string | null {
  if (!value) return null;
  const hits = known.filter((k) => k.value === value);
  if (hits.length === 0) return null;
  hits.sort((a, b) => a.name.localeCompare(b.name));
  const name = hits[0].name;
  return isSafeVarName(name) ? name : toPlaceholderName(name);
}

function withAuthPrefix(value: string, innerName: string): string {
  const m = String(value).match(/^(Bearer\s+|Basic\s+)/i);
  if (!m) return placeholderToken(innerName);
  return `${m[1]}${placeholderToken(innerName)}`;
}

function createAllocator(): NameAllocator {
  const assigned = new Map<string, string>();
  return {
    allocate(preferred: string, original: string): string {
      const base = isSafeVarName(preferred) ? preferred : toPlaceholderName(preferred);
      let name = base;
      let n = 2;
      while (assigned.has(name) && assigned.get(name) !== original) {
        name = `${base}_${n}`;
        n += 1;
      }
      assigned.set(name, original);
      return name;
    },
  };
}

function preferredName(
  key: string,
  value: string,
  known: KnownSecret[],
): string {
  const stripped = value.replace(/^(Bearer\s+|Basic\s+)/i, '');
  return matchKnownSecret(value, known) || matchKnownSecret(stripped, known) || toPlaceholderName(key);
}

function keepId(where: 'header' | 'body', key: string): string {
  return `${where}:${key}`;
}

/**
 * Replace secrets in converted fixture JSON and request headers with {{VAR}}
 * placeholders. Name-only body matches may be kept; credential-shaped values
 * and auth headers may not.
 */
export function redactFixtureExport(
  json: string,
  headers: { key: string; value: string }[],
  knownSecrets: KnownSecret[],
  keepKeys?: Set<string>,
): FixtureRedactResult {
  const keep = keepKeys || new Set<string>();
  const alloc = createAllocator();
  const headerResult = redactFixtureHeaders(headers, knownSecrets, alloc);
  const bodyResult = redactFixtureJson(json, knownSecrets, keep, alloc);
  return {
    json: bodyResult.json,
    metadata: headerResult.metadata,
    clears: [...headerResult.clears, ...bodyResult.clears],
    warnings: bodyResult.warnings,
  };
}

function redactFixtureHeaders(
  headers: { key: string; value: string }[],
  known: KnownSecret[],
  alloc: NameAllocator,
): { metadata: Record<string, string>; clears: FixtureClear[] } {
  const metadata: Record<string, string> = {};
  const clears: FixtureClear[] = [];
  for (const h of headers || []) {
    const key = String(h.key || '').trim();
    if (!key) continue;
    const value = String(h.value ?? '');
    if (isPlaceholderOnly(value) || value === '') {
      metadata[key] = value;
      continue;
    }
    const lower = key.toLowerCase();
    const always = ALWAYS_REDACT_HEADERS.has(lower);
    const credential = looksLikeCredentialValue(value);
    const named = matchesSensitiveName(key);
    const knownName = matchKnownSecret(value, known) || matchKnownSecret(value.replace(/^(Bearer\s+|Basic\s+)/i, ''), known);
    if (!always && !credential && !named && !knownName) {
      metadata[key] = value;
      continue;
    }
    const inner = alloc.allocate(preferredName(key, value, known), value);
    const placeholder = withAuthPrefix(value, inner);
    metadata[key] = placeholder;
    clears.push({
      where: 'header',
      key,
      placeholder,
      original: value,
      keepable: false,
    });
  }
  return { metadata, clears };
}

function joinJsonPath(parent: string, key: string): string {
  return parent ? `${parent}.${key}` : key;
}

function joinJsonIndex(parent: string, index: number): string {
  return `${parent}[${index}]`;
}

/** Field names along a JSON path, with array indices stripped. */
function jsonFieldParts(jsonPath: string): string[] {
  return jsonPath
    .replace(/\[\d+\]/g, '')
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Name used to decide redaction and placeholder spelling. Prefer the leaf
 * field; if this is a map value or repeated element, fall back to a sensitive
 * ancestor so `password: ["x"]` and `api_key: { k: "x" }` are still caught.
 */
function nameForBodyPath(jsonPath: string): string {
  const parts = jsonFieldParts(jsonPath);
  if (parts.length === 0) return jsonPath || 'value';
  const leaf = parts[parts.length - 1];
  if (matchesSensitiveName(leaf)) return leaf;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    if (matchesSensitiveName(parts[i])) return parts[i];
  }
  return leaf;
}

function redactFixtureJson(
  body: string,
  known: KnownSecret[],
  keep: Set<string>,
  alloc: NameAllocator,
): { json: string; clears: FixtureClear[]; warnings: FixtureRedactWarning[] } {
  const clears: FixtureClear[] = [];
  const warnings: FixtureRedactWarning[] = [];
  if (!body) return { json: body, clears, warnings };

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { json: body, clears, warnings };
  }

  const redacted = redactJsonNode(parsed, '', known, keep, alloc, clears, warnings);
  let out = JSON.stringify(redacted, null, 2);
  if (!out.endsWith('\n')) out += '\n';
  return { json: out, clears, warnings };
}

function redactJsonNode(
  value: unknown,
  jsonPath: string,
  known: KnownSecret[],
  keep: Set<string>,
  alloc: NameAllocator,
  clears: FixtureClear[],
  warnings: FixtureRedactWarning[],
): unknown {
  if (typeof value === 'string') {
    const part = nameForBodyPath(jsonPath);
    const decision = decideBodyString(part, value, known);
    if (!decision) return value;
    const id = keepId('body', jsonPath || 'value');
    if (decision.keepable && keep.has(id)) return value;
    const inner = alloc.allocate(decision.name, value);
    const placeholder = withAuthPrefix(value, inner);
    clears.push({
      where: 'body',
      key: jsonPath || 'value',
      placeholder,
      original: value,
      keepable: decision.keepable,
    });
    return placeholder;
  }
  if (Array.isArray(value)) {
    return value.map((item, i) =>
      redactJsonNode(item, joinJsonIndex(jsonPath, i), known, keep, alloc, clears, warnings),
    );
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactJsonNode(
        child,
        joinJsonPath(jsonPath, key),
        known,
        keep,
        alloc,
        clears,
        warnings,
      );
    }
    return out;
  }
  if (
    jsonPath &&
    matchesSensitiveName(nameForBodyPath(jsonPath)) &&
    value !== null &&
    typeof value !== 'object'
  ) {
    warnings.push({
      kind: 'unredactable-secret',
      message: `Sensitive field "${jsonPath}" is not a JSON string, so it cannot be replaced with a placeholder without rewriting the payload.`,
    });
  }
  return value;
}

function decideBodyString(
  key: string,
  value: string,
  known: KnownSecret[],
): { name: string; keepable: boolean } | null {
  if (isPlaceholderOnly(value) || value === '') return null;
  const knownName = matchKnownSecret(value, known) || matchKnownSecret(value.replace(/^(Bearer\s+|Basic\s+)/i, ''), known);
  if (knownName) return { name: knownName, keepable: false };
  if (looksLikeCredentialValue(value)) {
    return { name: preferredName(key || 'SECRET', value, known), keepable: false };
  }
  if (matchesSensitiveName(key)) {
    return { name: preferredName(key, value, known), keepable: true };
  }
  return null;
}

export function fixtureClearId(clear: FixtureClear): string {
  return keepId(clear.where, clear.key);
}
