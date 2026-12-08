import type { RPCMethod } from '../types';

export type ParsedProtoMethods = {
  methods: RPCMethod[];
  /** True when at least one .proto file had no parseable rpc methods. */
  someFilesUnparsed: boolean;
};

function stripCommentsAndStrings(src: string): string {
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

function methodTypeFromStreams(
  client: boolean,
  server: boolean,
): RPCMethod['methodType'] {
  if (client && server) return 'BIDI_STREAMING';
  if (client) return 'CLIENT_STREAMING';
  if (server) return 'SERVER_STREAMING';
  return 'UNARY';
}

const PACKAGE_RE = /\bpackage\s+([A-Za-z_][\w.]*)\s*;/;
const SERVICE_RE = /\bservice\s+([A-Za-z_]\w*)\s*\{/g;
const RPC_RE =
  /\brpc\s+([A-Za-z_]\w*)\s*\(\s*(stream\s+)?(\.?[A-Za-z_][\w.]*)\s*\)\s*returns\s*\(\s*(stream\s+)?(\.?[A-Za-z_][\w.]*)\s*\)/g;

function findMatchingBrace(src: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseOneProto(content: string, sourceProto: string): RPCMethod[] {
  const cleaned = stripCommentsAndStrings(content);
  const pkgMatch = cleaned.match(PACKAGE_RE);
  const pkg = pkgMatch?.[1] || '';
  const methods: RPCMethod[] = [];

  SERVICE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SERVICE_RE.exec(cleaned)) !== null) {
    const serviceName = m[1];
    const braceOpen = cleaned.indexOf('{', m.index + m[0].length - 1);
    if (braceOpen < 0) continue;
    const braceClose = findMatchingBrace(cleaned, braceOpen);
    if (braceClose < 0) continue;
    const body = cleaned.slice(braceOpen + 1, braceClose);
    RPC_RE.lastIndex = 0;
    let rpc: RegExpExecArray | null;
    while ((rpc = RPC_RE.exec(body)) !== null) {
      const methodName = rpc[1];
      const clientStream = Boolean(rpc[2]);
      const inputType = rpc[3];
      const serverStream = Boolean(rpc[4]);
      const outputType = rpc[5];
      const fullMethod = pkg
        ? `${pkg}.${serviceName}/${methodName}`
        : `${serviceName}/${methodName}`;
      methods.push({
        serviceName,
        methodName,
        fullMethod,
        inputType,
        outputType,
        isClientStream: clientStream,
        isServerStream: serverStream,
        methodType: methodTypeFromStreams(clientStream, serverStream),
        sourceProto,
      });
    }
    SERVICE_RE.lastIndex = braceClose + 1;
  }
  return methods;
}

/** Light-parse rpc methods from bundled .proto file contents. */
export function parseProtoMethodsFromFiles(
  files: Record<string, string>,
): ParsedProtoMethods {
  const methods: RPCMethod[] = [];
  const seen = new Set<string>();
  let someFilesUnparsed = false;
  const entries = Object.entries(files);
  if (entries.length === 0) {
    return { methods: [], someFilesUnparsed: false };
  }
  for (const [path, content] of entries) {
    const parsed = parseOneProto(content, path);
    if (parsed.length === 0) someFilesUnparsed = true;
    for (const m of parsed) {
      if (seen.has(m.fullMethod)) continue;
      seen.add(m.fullMethod);
      methods.push(m);
    }
  }
  return { methods, someFilesUnparsed };
}
