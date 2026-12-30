/** Turn a request or RPC method name into a fixture payload file name. */
export function fixturePayloadFileName(requestName: string, methodName: string): string {
  const fromName = slugify(requestName);
  const fromMethod = slugify(methodName);
  const untitled = !fromName || fromName === 'untitled-request';
  const base = untitled ? fromMethod || 'request' : fromName;
  return `${base}.json`;
}

export function isValidPayloadFileName(name: string): boolean {
  const s = String(name || '').trim();
  if (!s.endsWith('.json') || s === '.json') return false;
  if (s.includes('/') || s.includes('\\') || s.includes('..') || s.includes('\0')) return false;
  return /^[A-Za-z0-9._-]+\.json$/.test(s);
}

function slugify(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}
