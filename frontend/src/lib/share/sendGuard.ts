import type { Collection } from '../types';
import type { ImportedFrom } from './types';

export type HostTrustPrompt = {
  host: string;
  sentNames: string[];
  collectionId: string;
  collectionName: string;
};

export type EnsureTrustedResult =
  | { ok: true; host: string }
  | { ok: false; cancelled: true }
  | { ok: false; error: string };

export type SendGuardDeps = {
  /** Show the allow prompt; return true if the user allows. */
  promptAllow: (prompt: HostTrustPrompt) => Promise<boolean>;
  /** Persist a newly trusted host on the collection. */
  addTrustedHost: (collectionId: string, host: string) => Promise<void>;
};

/**
 * Canonical host for trust checks. Node's URL.hostname already brackets IPv6;
 * Chromium's does not. Default ports are omitted.
 */
export function formatURLHost(u: URL): string {
  let hostname = u.hostname;
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    // already bracketed
  } else if (hostname.includes(':')) {
    hostname = `[${hostname}]`;
  }
  return u.port ? `${hostname}:${u.port}` : hostname;
}

/** Extract hostname (and port if present) from a resolved URL or gRPC target. */
export function hostFromResolvedUrl(resolvedUrl: string): string | null {
  const raw = String(resolvedUrl || '').trim();
  if (!raw) return null;
  try {
    // Absolute URL
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
      const u = new URL(raw);
      return formatURLHost(u);
    }
    // gRPC host:port or host
    const withoutPath = raw.split('/')[0];
    if (!withoutPath || withoutPath.includes('{{')) return null;
    return withoutPath;
  } catch {
    return null;
  }
}

export function collectionImportedFrom(
  collection: Collection | null | undefined,
): ImportedFrom | null {
  if (!collection) return null;
  const anyCol = collection as Collection & { importedFrom?: ImportedFrom };
  const from = anyCol.importedFrom;
  if (!from || !from.sourceId) return null;
  return from;
}

/**
 * Before any network send for an imported collection, ensure the resolved host
 * is in trustedHosts (prompting once per host).
 */
export async function ensureImportedHostTrusted(
  collection: Collection | null | undefined,
  resolvedUrl: string,
  sentNames: string[],
  deps: SendGuardDeps,
): Promise<EnsureTrustedResult> {
  const imported = collectionImportedFrom(collection);
  if (!imported) return { ok: true, host: '' };

  const host = hostFromResolvedUrl(resolvedUrl);
  if (!host) {
    return { ok: false, error: 'imported collection: host could not be resolved' };
  }

  const trusted = new Set(
    (imported.trustedHosts || []).map((h) => h.trim().toLowerCase()).filter(Boolean),
  );
  if (trusted.has(host.toLowerCase())) {
    return { ok: true, host };
  }

  const allowed = await deps.promptAllow({
    host,
    sentNames,
    collectionId: collection!.id,
    collectionName: collection!.name,
  });
  if (!allowed) return { ok: false, cancelled: true };

  try {
    await deps.addTrustedHost(collection!.id, host);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, host };
}
