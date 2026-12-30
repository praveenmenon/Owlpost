/** Compare redacted request metadata with an existing manifest's shared metadata. */
export function metadataConflict(
  request: Record<string, string>,
  existing: Record<string, string>,
): { conflict: boolean; keys: string[]; message: string } {
  const a = normalizeMetadata(request);
  const b = normalizeMetadata(existing);
  const names = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  const keys = names.filter((k) => (a[k] ?? '') !== (b[k] ?? ''));
  if (keys.length === 0) {
    return { conflict: false, keys: [], message: '' };
  }
  return {
    conflict: true,
    keys,
    message:
      `This request's metadata does not match the shared metadata in owlpost.yaml (${keys.join(', ')}). ` +
      `Pick another directory, or export using the manifest's existing metadata.`,
  };
}

export function normalizeMetadata(metadata: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(metadata || {})) {
    const key = String(rawKey || '').trim().toLowerCase();
    if (!key) continue;
    out[key] = String(rawVal ?? '');
  }
  return out;
}

export function headersToMetadata(headers: { key: string; value: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers || []) {
    const key = String(h.key || '').trim();
    if (!key) continue;
    out[key] = String(h.value ?? '');
  }
  return out;
}
