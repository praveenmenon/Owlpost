/** Extract "file not found: X" import targets from a proto compile error. */
export function missingProtoDependencies(message: string): string[] {
  const missing: string[] = [];
  const re = /file not found:\s*([^\s"']+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(message || ''))) !== null) {
    if (!missing.includes(m[1])) missing.push(m[1]);
  }
  return missing;
}

/** Turn raw IPC/sidecar failures into a short human message. */
export function cleanProtoErrorMessage(raw: string): string {
  let msg = String(raw || '');
  // Electron wraps handler errors: "Error invoking remote method 'dh:x': Error: …"
  msg = msg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  const jsonStart = msg.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(msg.slice(jsonStart)) as { error?: string };
      if (parsed?.error) msg = parsed.error;
    } catch {
      // keep raw message
    }
  }
  return msg.replace(/^sidecar protos\/load failed:\s*HTTP \d+\s*/i, '').trim() || 'Proto compile failed';
}

/** Warning text naming exactly what to add next. */
export function missingDependencyBanner(missing: string[]): string {
  return `Saved, but not usable yet — missing ${missing.join(', ')}. Add ${missing.length === 1 ? 'that file' : 'those files'} to this collection and Owlpost will recompile automatically.`;
}
