import { useEffect } from 'react';
import type { Environment } from './types';

/** Sync active environment snapshot to disk for headless MCP sidecar (desktop only). */
export function useSyncMcpEnvBridge(
  ownerSub: string,
  activeEnvironment: string,
  environment: Environment | undefined,
): void {
  useEffect(() => {
    const sub = String(ownerSub || '').trim();
    const envName = String(activeEnvironment || '').trim();
    if (!sub || !envName || !environment) return;

    const dh = (window as any).dh;
    if (!dh?.syncMcpEnvBridge) return;

    const variables = environment.variables || {};
    void dh.syncMcpEnvBridge({
      ownerSub: sub,
      activeEnvironment: envName,
      variables,
    }).catch(() => {
      // best-effort; MCP bridge must not block UI
    });
  }, [ownerSub, activeEnvironment, environment]);
}
