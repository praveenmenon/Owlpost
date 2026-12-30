import {
  isPlaceholderOnly,
  lastPathPart,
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

function redactFixtureJson(
  body: string,
  known: KnownSecret[],
  keep: Set<string>,
  alloc: NameAllocator,
): { json: string; clears: FixtureClear[]; warnings: FixtureRedactWarning[] } {
  const clears: FixtureClear[] = [];
  const warnings: FixtureRedactWarning[] = [];
  if (!body) return { json: body, clears, warnings };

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
    const decision = decideBodyString(part, value, known);
    out += body.slice(last, m.index);
    if (decision) {
      const id = keepId('body', key);
      if (decision.keepable && keep.has(id)) {
        out += full;
      } else {
        const inner = alloc.allocate(decision.name, value);
        const placeholder = withAuthPrefix(value, inner);
        const colon = full.indexOf(':');
        const prefixLen = full.indexOf(valLit, colon + 1);
        out += full.slice(0, prefixLen) + JSON.stringify(placeholder);
        clears.push({
          where: 'body',
          key,
          placeholder,
          original: value,
          keepable: decision.keepable,
        });
      }
    } else {
      out += full;
    }
    last = m.index + full.length;
  }
  out += body.slice(last);
  out = replaceLooseCredentialStrings(out, known, keep, alloc, clears);
  warnUnredactableJson(body, warnings);
  if (!out.endsWith('\n') && body.endsWith('\n')) out += '\n';
  return { json: out, clears, warnings };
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

function replaceLooseCredentialStrings(
  body: string,
  known: KnownSecret[],
  keep: Set<string>,
  alloc: NameAllocator,
  clears: FixtureClear[],
): string {
  let i = 0;
  let result = '';
  const n = body.length;
  while (i < n) {
    if (body[i] !== '"') {
      result += body[i];
      i += 1;
      continue;
    }
    const start = i;
    i += 1;
    while (i < n) {
      if (body[i] === '\\') {
        i += 2;
        continue;
      }
      if (body[i] === '"') {
        i += 1;
        break;
      }
      i += 1;
    }
    const lit = body.slice(start, i);
    let j = i;
    while (j < n && /\s/.test(body[j])) j += 1;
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
    const decision = decideBodyString('value', value, known);
    if (!decision || decision.keepable) {
      result += lit;
      continue;
    }
    const id = keepId('body', 'value');
    if (decision.keepable && keep.has(id)) {
      result += lit;
      continue;
    }
    const inner = alloc.allocate(decision.name, value);
    const placeholder = withAuthPrefix(value, inner);
    result += JSON.stringify(placeholder);
    clears.push({
      where: 'body',
      key: 'value',
      placeholder,
      original: value,
      keepable: false,
    });
  }
  return result;
}

function warnUnredactableJson(body: string, warnings: FixtureRedactWarning[]): void {
  const seen = new Set<string>();
  const n = body.length;
  let i = 0;
  while (i < n) {
    if (body[i] !== '"') {
      i += 1;
      continue;
    }
    const start = i;
    i += 1;
    while (i < n) {
      if (body[i] === '\\') {
        i += 2;
        continue;
      }
      if (body[i] === '"') {
        i += 1;
        break;
      }
      i += 1;
    }
    const keyLit = body.slice(start, i);
    let j = i;
    while (j < n && /\s/.test(body[j])) j += 1;
    if (body[j] !== ':') continue;
    i = j + 1;
    while (i < n && /\s/.test(body[i])) i += 1;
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
      message: `Sensitive field "${key}" is not a JSON string, so it cannot be replaced with a placeholder without rewriting the payload.`,
    });
  }
}

export function fixtureClearId(clear: FixtureClear): string {
  return keepId(clear.where, clear.key);
}
