/** Unique display name among existingNames: base, then " (imported)", " (imported 2)", … */
export function uniquifyDisplayName(base: string, existingNames: Iterable<string>): string {
  const taken = new Set([...existingNames].map((n) => String(n || '').trim().toLowerCase()));
  const trimmed = (base || 'Imported').trim() || 'Imported';
  if (!taken.has(trimmed.toLowerCase())) return trimmed;
  const first = `${trimmed} (imported)`;
  if (!taken.has(first.toLowerCase())) return first;
  let n = 2;
  while (taken.has(`${trimmed} (imported ${n})`.toLowerCase())) n += 1;
  return `${trimmed} (imported ${n})`;
}

/**
 * Always apply the "(imported)" suffix (for share import copies).
 * Matching against existing names is case-insensitive.
 */
export function withImportedSuffix(name: string, existingNames: Iterable<string>): string {
  const taken = new Set([...existingNames].map((n) => String(n || '').trim().toLowerCase()));
  const trimmed = (name || 'Imported').trim() || 'Imported';
  const first = `${trimmed} (imported)`;
  if (!taken.has(first.toLowerCase())) return first;
  let n = 2;
  while (taken.has(`${trimmed} (imported ${n})`.toLowerCase())) n += 1;
  return `${trimmed} (imported ${n})`;
}

/** Make names unique within one import batch (suffix " (2)", " (3)", …). */
export function uniquifyWithinBatch(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((raw) => {
    const name = raw.trim() || 'Request';
    const count = seen.get(name) || 0;
    seen.set(name, count + 1);
    if (count === 0) return name;
    return `${name} (${count + 1})`;
  });
}

export function flattenFolderName(parts: string[]): string {
  return parts.map((p) => p.trim()).filter(Boolean).join(' / ');
}
