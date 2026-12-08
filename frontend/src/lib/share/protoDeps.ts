/** Same spirit as Go reProtoImport, plus public/weak. */
const PROTO_IMPORT_RE = /^\s*import\s+(?:public\s+|weak\s+)?"([^"]+\.proto)"\s*;/gm;

export function extractProtoImports(content: string): string[] {
  // Strip // and /* */ comments roughly so commented imports are ignored.
  const withoutBlock = String(content || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const lines = withoutBlock.split('\n').map((line) => {
    const idx = line.indexOf('//');
    return idx >= 0 ? line.slice(0, idx) : line;
  });
  const text = lines.join('\n');
  const out: string[] = [];
  PROTO_IMPORT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PROTO_IMPORT_RE.exec(text))) {
    out.push(m[1].replace(/\\/g, '/'));
  }
  return out;
}

function basename(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || p;
}

function isWellKnown(imp: string): boolean {
  return imp.replace(/\\/g, '/').startsWith('google/protobuf/');
}

export type ResolveUsedGlobalsInput = {
  /** Starting files: collection copies + (guest) protoRoots import lists */
  startingImports: Record<string, string[]>;
  /** Paths that the collection itself provides (copies + root relative paths) */
  providedPaths: Set<string>;
  /** Global protos: relativePath -> content */
  globals: Record<string, string>;
};

export type ResolveUsedGlobalsResult = {
  usedPaths: string[];
  matchedByBasename: string[];
  missing: string[];
};

function stripProtoCommentsAndStrings(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < src.length - 1 && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      out += ' ';
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** Names a proto file declares, including nested types such as pkg.Outer.Inner. */
export function protoDeclaredNames(content: string): string[] {
  const text = stripProtoCommentsAndStrings(content);
  const pkg = text.match(/^\s*package\s+([A-Za-z_][\w.]*)\s*;/m)?.[1] || '';
  const out = new Set<string>();
  const stack: string[] = [];
  const re = /\b(message|enum|service)\s+([A-Za-z_]\w*)|[{}]/g;
  let pending: string | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1]) {
      pending = m[2];
      continue;
    }
    if (m[0] === '{') {
      if (pending) {
        stack.push(pending);
        const path = stack.filter(Boolean).join('.');
        out.add(path);
        if (pkg) out.add(`${pkg}.${path}`);
        pending = null;
      } else {
        stack.push('');
      }
      continue;
    }
    stack.pop();
    pending = null;
  }
  if (pending) {
    const path = [...stack.filter(Boolean), pending].join('.');
    out.add(path);
    if (pkg) out.add(`${pkg}.${path}`);
  }
  return [...out];
}

/**
 * When a saved request names a type that lives only in a global proto, seed
 * that file so its contents and imports are included in the export.
 */
export function seedGlobalsForSymbols(input: {
  symbols: string[];
  collectionFiles: Record<string, string>;
  globals: Record<string, string>;
  startingImports: Record<string, string[]>;
}): string[] {
  const have = new Set<string>();
  for (const content of Object.values(input.collectionFiles)) {
    for (const name of protoDeclaredNames(content)) have.add(name);
  }
  const wanted = input.symbols.map((s) => s.replace(/^\./, '').trim()).filter(Boolean);
  const seeded: string[] = [];
  for (const [path, content] of Object.entries(input.globals)) {
    if (input.startingImports[path]) continue;
    const decls = new Set(protoDeclaredNames(content));
    if (!wanted.some((s) => decls.has(s) && !have.has(s))) continue;
    input.startingImports[path] = extractProtoImports(content);
    seeded.push(path);
  }
  return seeded;
}

/**
 * Transitive global proto resolution for share export.
 * Exact relative path wins; basename fallback only when unique.
 */
export function resolveUsedGlobals(input: ResolveUsedGlobalsInput): ResolveUsedGlobalsResult {
  const globalByPath = new Map<string, string>();
  const globalByBase = new Map<string, string[]>();
  for (const [path, content] of Object.entries(input.globals || {})) {
    const norm = path.replace(/\\/g, '/');
    globalByPath.set(norm, content);
    const base = basename(norm);
    const list = globalByBase.get(base) || [];
    list.push(norm);
    globalByBase.set(base, list);
  }

  const provided = new Set(
    [...input.providedPaths].map((p) => p.replace(/\\/g, '/')),
  );
  const providedBases = new Set([...provided].map(basename));

  const used = new Set<string>();
  const matchedByBasename: string[] = [];
  const missing: string[] = [];
  const queue: string[] = [];

  const enqueueImport = (imp: string) => {
    const norm = imp.replace(/\\/g, '/');
    if (isWellKnown(norm)) return;
    // Exact global path wins over a same-basename file the collection already has.
    if (globalByPath.has(norm)) {
      if (provided.has(norm)) return;
      if (!used.has(norm)) {
        used.add(norm);
        queue.push(norm);
      }
      return;
    }
    if (provided.has(norm) || providedBases.has(basename(norm))) return;
    const base = basename(norm);
    const candidates = globalByBase.get(base) || [];
    if (candidates.length === 1) {
      const path = candidates[0];
      if (!used.has(path)) {
        used.add(path);
        queue.push(path);
        if (!matchedByBasename.includes(path)) matchedByBasename.push(path);
      }
      return;
    }
    if (!missing.includes(norm)) missing.push(norm);
  };

  for (const imports of Object.values(input.startingImports)) {
    for (const imp of imports) enqueueImport(imp);
  }

  while (queue.length > 0) {
    const path = queue.shift()!;
    const content = globalByPath.get(path) || '';
    for (const imp of extractProtoImports(content)) {
      enqueueImport(imp);
    }
  }

  return {
    usedPaths: [...used].sort(),
    matchedByBasename,
    missing,
  };
}
