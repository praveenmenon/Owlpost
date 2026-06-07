import type { RPCMethod } from './types';

export interface ParsedGrpcEndpoint {
  fullMethod: string;
}

export function parseGrpcEndpoint(endpoint: string): ParsedGrpcEndpoint {
  const trimmed = String(endpoint || '').trim();
  if (!trimmed) {
    throw new Error('gRPC URL is empty');
  }

  const withScheme = trimmed.includes('://') ? trimmed : `http://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('gRPC URL is invalid');
  }

  const fullMethod = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!fullMethod) {
    throw new Error('gRPC URL must include method path (for example /package.Service/Method)');
  }

  return { fullMethod };
}

function urlHostContainsVariablePlaceholder(url: string): boolean {
  const trimmed = String(url || '').trim();
  const schemeEnd = trimmed.indexOf('://');
  const hostStart = schemeEnd >= 0 ? schemeEnd + 3 : 0;
  const pathStart = trimmed.indexOf('/', hostStart);
  const hostPart = pathStart >= 0 ? trimmed.slice(hostStart, pathStart) : trimmed.slice(hostStart);
  return /\{\{\s*[^}]+\s*\}\}/.test(hostPart);
}

/**
 * Extract server base (scheme + host[:port]) from a saved gRPC URL without mutating {{variable}} casing.
 * Browsers lowercase URL.hostname, so `new URL('http://{{RPCURL}}').origin` becomes `http://{{rpcurl}}`.
 */
export function extractGrpcServerBaseFromSavedUrl(savedUrl: string, rpcPath?: string): string {
  const trimmed = String(savedUrl || '').trim();
  if (!trimmed) return '';

  const pathSuffix = rpcPath
    ? (rpcPath.startsWith('/') ? rpcPath : `/${rpcPath}`)
    : '';
  if (pathSuffix && trimmed.endsWith(pathSuffix)) {
    return trimmed.slice(0, trimmed.length - pathSuffix.length);
  }

  if (urlHostContainsVariablePlaceholder(trimmed)) {
    const schemeEnd = trimmed.indexOf('://');
    const pathStart = schemeEnd >= 0 ? trimmed.indexOf('/', schemeEnd + 3) : -1;
    if (pathStart > 0) return trimmed.slice(0, pathStart);
    return trimmed;
  }

  try {
    const urlToParse =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? trimmed
        : `http://${trimmed}`;
    const origin = new URL(urlToParse).origin;
    if (origin === 'null' || origin === 'undefined') return '';
    return origin;
  } catch {
    return '';
  }
}

export function getDefaultGrpcServerBase(collectionId: string | null | undefined): string {
  if (!collectionId) return '';
  try {
    const raw = localStorage.getItem(`rpcServer:${collectionId}`) || '';
    return raw.trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function buildGrpcMethodUrl(serverBase: string, method: Pick<RPCMethod, 'fullMethod' | 'httpUri'>): string {
  const base = String(serverBase || '').trim().replace(/\/+$/, '');
  const uri = (method.httpUri || '').trim();

  if (uri) {
    if (!base) return uri.startsWith('/') ? uri : `/${uri}`;
    const normalizedUri = uri.startsWith('/') ? uri : `/${uri}`;
    return `${base}${normalizedUri}`;
  }

  const path = `/${String(method.fullMethod || '').replace(/^\/+/, '')}`;
  return base ? `${base}${path}` : path;
}

export function formatGrpcMethodLabel(method: Pick<RPCMethod, 'serviceName' | 'methodName'>): string {
  return `${method.serviceName}.${method.methodName}`;
}
