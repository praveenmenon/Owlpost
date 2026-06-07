import type { BodyField, HttpBodyMode } from './types';
import { findMalformedPlaceholderSpans, maskVariablesForJsonValidation, maskVariablesForJsonValidationWithMap } from './variables';

export type JsonValidationResult =
  | { ok: true; parsed: unknown }
  | { ok: false; error: string; from: number; to: number };

type JsonValidationOptions = {
  allowVariables?: boolean;
};

/** Map a JSON.parse error message to a document range for lint markers / hover. */
export function jsonErrorRange(text: string, errorMessage: string): { from: number; to: number } {
  const len = text.length;
  const clamp = (n: number) => Math.max(0, Math.min(n, len));

  const offsetAtLineColumn = (line: number, column: number): number => {
    const lines = text.split('\n');
    const lineIndex = Math.max(0, Math.min(line - 1, lines.length - 1));
    let offset = 0;
    for (let i = 0; i < lineIndex; i++) offset += lines[i].length + 1;
    const col = Math.max(0, Math.min(column - 1, lines[lineIndex]?.length ?? 0));
    return clamp(offset + col);
  };

  const rangeAt = (from: number, span = 1): { from: number; to: number } => {
    const start = clamp(from);
    return { from: start, to: clamp(start + Math.max(1, span)) };
  };

  const rangeOnLine = (line: number, column: number): { from: number; to: number } => {
    const lines = text.split('\n');
    const lineIndex = Math.max(0, Math.min(line - 1, lines.length - 1));
    const lineStart = offsetAtLineColumn(line, 1);
    const lineText = lines[lineIndex] ?? '';
    const colStart = Math.max(0, Math.min(column - 1, lineText.length));
    const from = lineStart + colStart;
    const rest = lineText.slice(colStart);
    const tokenLen = rest.match(/^\s*\S+/)?.[0].length ?? 1;
    return { from: clamp(from), to: clamp(from + Math.max(1, tokenLen)) };
  };

  const posMatch = errorMessage.match(/at position (\d+)(?: \(line (\d+) column (\d+)\))?/i);
  if (posMatch) {
    const pos = parseInt(posMatch[1], 10);
    if (posMatch[2] && posMatch[3]) {
      return rangeOnLine(parseInt(posMatch[2], 10), parseInt(posMatch[3], 10));
    }
    return rangeAt(pos);
  }

  const lineColMatch = errorMessage.match(/line (\d+) column (\d+)/i);
  if (lineColMatch) {
    return rangeOnLine(parseInt(lineColMatch[1], 10), parseInt(lineColMatch[2], 10));
  }

  const firstNonWs = text.search(/\S/);
  return rangeAt(firstNonWs >= 0 ? firstNonWs : 0);
}

export function validateJsonString(input: string, options: JsonValidationOptions = {}): JsonValidationResult {
  const text = String(input ?? '');
  if (!text.trim()) return { ok: true, parsed: null };

  const allowVariables = options.allowVariables === true;
  if (allowVariables) {
    const malformed = findMalformedPlaceholderSpans(text);
    if (malformed.length > 0) {
      const first = malformed[0];
      return { ok: false, error: first.message, from: first.from, to: first.to };
    }
  }

  const textToParse = allowVariables ? maskVariablesForJsonValidation(text) : text;
  try {
    return { ok: true, parsed: JSON.parse(textToParse) };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Invalid JSON';
    if (!allowVariables || textToParse === text) {
      const { from, to } = jsonErrorRange(text, error);
      return { ok: false, error, from, to };
    }

    const { masked, indexMap } = maskVariablesForJsonValidationWithMap(text);
    const range = jsonErrorRange(masked, error);
    const from = indexMap[Math.min(range.from, Math.max(0, indexMap.length - 1))] ?? 0;
    const toIndex = Math.max(range.from, range.to - 1);
    const toSource = indexMap[Math.min(toIndex, Math.max(0, indexMap.length - 1))] ?? from;
    const to = Math.min(text.length, Math.max(from + 1, toSource + 1));
    return { ok: false, error, from, to };
  }
}

export function formatJson(input: string): string {
  const parsed = validateJsonString(input);
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.parsed === null) return '';
  return JSON.stringify(parsed.parsed, null, 2);
}

export function minifyJson(input: string): string {
  const parsed = validateJsonString(input);
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.parsed === null) return '';
  return JSON.stringify(parsed.parsed);
}

export function bodyFieldsToObject(fields: BodyField[]): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const field of fields || []) {
    const path = String(field.path || '').trim();
    if (!path) continue;
    const parts = path.split('.');
    let cursor: Record<string, unknown> = root;
    for (let i = 0; i < parts.length; i++) {
      const key = parts[i];
      const isLast = i === parts.length - 1;
      if (isLast) {
        cursor[key] = field.value;
      } else {
        const next = cursor[key];
        if (!next || typeof next !== 'object' || Array.isArray(next)) {
          cursor[key] = {};
        }
        cursor = cursor[key] as Record<string, unknown>;
      }
    }
  }
  return root;
}

export function bodyFieldsToJson(fields: BodyField[]): string {
  const obj = bodyFieldsToObject(fields || []);
  if (Object.keys(obj).length === 0) return '';
  return JSON.stringify(obj, null, 2);
}

function flattenObject(input: unknown, prefix: string, out: BodyField[]): void {
  if (input === null || input === undefined) {
    if (prefix) out.push({ path: prefix, value: input });
    return;
  }
  if (Array.isArray(input)) {
    if (prefix) out.push({ path: prefix, value: input });
    return;
  }
  if (typeof input !== 'object') {
    if (prefix) out.push({ path: prefix, value: input });
    return;
  }
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length === 0 && prefix) {
    out.push({ path: prefix, value: {} });
    return;
  }
  for (const [key, value] of entries) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      flattenObject(value, next, out);
    } else {
      out.push({ path: next, value });
    }
  }
}

export function jsonToBodyFields(input: string): BodyField[] {
  const parsed = validateJsonString(input);
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.parsed === null || parsed.parsed === undefined || parsed.parsed === '') return [];
  if (typeof parsed.parsed !== 'object' || Array.isArray(parsed.parsed)) {
    return [{ path: 'value', value: parsed.parsed }];
  }
  const out: BodyField[] = [];
  flattenObject(parsed.parsed, '', out);
  return out;
}

type SavedProtobufSignals = {
  httpBodyMode?: string | null;
  protoMessage?: string | null;
  responseType?: string | null;
  errorResponseType?: string | null;
  body?: BodyField[];
};

type ResolveHttpBodyModeInput = {
  isGrpcUi: boolean;
  savedHttpBodyMode?: string | null;
  storedMode?: HttpBodyMode | null;
  protoMessage?: string | null;
  responseType?: string | null;
  errorResponseType?: string | null;
  body?: BodyField[] | null;
  rawJsonBody?: string | null;
  defaultMode?: HttpBodyMode;
};

export function hasSavedProtobufConfiguration(saved: SavedProtobufSignals | null | undefined): boolean {
  if (!saved) return false;
  if (saved.httpBodyMode === 'json') return false;
  if (saved.httpBodyMode === 'protobuf') return true;
  if (String(saved.protoMessage || '').trim()) return true;
  if (String(saved.responseType || '').trim()) return true;
  if (String(saved.errorResponseType || '').trim()) return true;
  return (saved.body || []).some((field) => String(field.path || '').trim());
}

export function resolveHttpBodyMode(input: ResolveHttpBodyModeInput): HttpBodyMode {
  if (input.isGrpcUi) return 'protobuf';
  if (input.savedHttpBodyMode === 'json' || input.savedHttpBodyMode === 'protobuf') {
    return input.savedHttpBodyMode;
  }
  const hasSavedBodyFields = (input.body || []).some((field) => String(field.path || '').trim());
  const hasSavedProtoMessage = String(input.protoMessage || '').trim().length > 0;
  const hasSavedRawJson = String(input.rawJsonBody || '').trim().length > 0;

  if (hasSavedRawJson) return 'json';
  if (hasSavedProtoMessage || hasSavedBodyFields) return 'protobuf';

  if (input.storedMode === 'none' || input.storedMode === 'json' || input.storedMode === 'protobuf') return input.storedMode;
  if (String(input.protoMessage || '').trim()) {
    return 'protobuf';
  }
  if (String(input.rawJsonBody || '').trim()) {
    return 'json';
  }
  return input.defaultMode ?? 'none';
}

