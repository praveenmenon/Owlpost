export const VAR_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replace `{{ key }}` placeholders. Unknown keys left intact. Replace errors swallowed. */
export function substituteVariables(text: string, vars: Record<string, string>): string {
  if (typeof text !== 'string') return text as unknown as string;
  let out = text;
  try {
    for (const [k, v] of Object.entries(vars || {})) {
      out = out.replace(new RegExp(`\\{\\{\\s*${escapeRegExp(k)}\\s*\\}}`, 'g'), String(v ?? ''));
    }
  } catch {
    // leave `out` as last good value
  }
  return out;
}

export type VariableSpan = {
  from: number;
  to: number;
  name: string;
};

export type PlaceholderProblem = {
  from: number;
  to: number;
  message: string;
};

export function findVariableSpans(text: string): VariableSpan[] {
  const input = String(text ?? '');
  const spans: VariableSpan[] = [];
  let match: RegExpExecArray | null;
  const regex = new RegExp(VAR_REGEX.source, 'g');
  while ((match = regex.exec(input)) !== null) {
    spans.push({
      from: match.index,
      to: match.index + match[0].length,
      name: match[1].trim(),
    });
  }
  return spans;
}

export function findEmptyPlaceholderSpans(text: string): Array<{ from: number; to: number }> {
  const input = String(text ?? '');
  const spans: Array<{ from: number; to: number }> = [];
  const emptyRegex = /\{\{\s*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = emptyRegex.exec(input)) !== null) {
    spans.push({ from: match.index, to: match.index + match[0].length });
  }
  return spans;
}

export function extractVariableNames(text: string): string[] {
  return findVariableSpans(text).map((span) => span.name);
}

export function findMalformedPlaceholderSpans(text: string): PlaceholderProblem[] {
  const input = String(text ?? '');
  const issues: PlaceholderProblem[] = [];
  const len = input.length;
  let i = 0;

  while (i < len) {
    if (input[i] === '{' && input[i + 1] === '{') {
      const start = i;
      const close = input.indexOf('}}', start + 2);
      if (close < 0) {
        issues.push({
          from: start,
          to: Math.min(start + 2, len),
          message: 'Unclosed variable placeholder. Expected "}}"',
        });
        i = start + 2;
        continue;
      }

      const rawName = input.slice(start + 2, close).trim();
      if (rawName && !/^[a-zA-Z0-9_.-]+$/.test(rawName)) {
        issues.push({
          from: start,
          to: close + 2,
          message: 'Invalid variable name. Use letters, numbers, "_", ".", or "-".',
        });
      }

      i = close + 2;
      continue;
    }

    // Do not treat consecutive `}` as a stray placeholder closer — valid JSON often
    // ends with `}}` when nested objects close (e.g. minified bodies).

    i += 1;
  }

  return issues;
}

export function maskVariablesForJsonValidation(text: string): string {
  return maskVariablesForJsonValidationWithMap(text).masked;
}

export function maskVariablesForJsonValidationWithMap(text: string): { masked: string; indexMap: number[] } {
  const input = String(text ?? '');
  const spans = [
    ...findVariableSpans(input).map((s) => ({ from: s.from, to: s.to })),
    ...findEmptyPlaceholderSpans(input),
  ].sort((a, b) => a.from - b.from);
  if (spans.length === 0) {
    return { masked: input, indexMap: Array.from({ length: input.length }, (_, i) => i) };
  }

  const inString = new Array<boolean>(input.length).fill(false);
  let quoted = false;
  let escaping = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    inString[i] = quoted;
    if (escaping) {
      escaping = false;
      continue;
    }
    if (ch === '\\') {
      escaping = true;
      continue;
    }
    if (ch === '"') {
      quoted = !quoted;
    }
  }

  let masked = '';
  const indexMap: number[] = [];
  let cursor = 0;
  for (const span of spans) {
    const prefix = input.slice(cursor, span.from);
    masked += prefix;
    for (let i = 0; i < prefix.length; i++) indexMap.push(cursor + i);

    const replacement = inString[Math.min(span.from, inString.length - 1)] ? '__var__' : '"__var__"';
    masked += replacement;
    for (let i = 0; i < replacement.length; i++) {
      indexMap.push(i === replacement.length - 1 ? Math.max(span.from, span.to - 1) : span.from);
    }
    cursor = span.to;
  }

  const suffix = input.slice(cursor);
  masked += suffix;
  for (let i = 0; i < suffix.length; i++) indexMap.push(cursor + i);
  return { masked, indexMap };
}
