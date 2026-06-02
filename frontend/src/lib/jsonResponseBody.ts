export type JsonParseResult = { ok: true; data: unknown } | { ok: false };

export function tryParseJson(value: string | undefined): JsonParseResult {
  if (!value) return { ok: false };
  try {
    return { ok: true, data: JSON.parse(value) };
  } catch {
    return { ok: false };
  }
}

/** Prefer decoded JSON; fall back to raw wire text. */
export function pickJsonResponseBody(decoded?: string, raw?: string): JsonParseResult {
  const fromDecoded = tryParseJson(decoded);
  if (fromDecoded.ok) return fromDecoded;
  return tryParseJson(raw);
}
