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
