/** Suffixes that auto-classify an environment variable as secret (case-insensitive). */
export const SECRET_KEY_SUFFIXES = [
  '_KEY',
  '_TOKEN',
  '_SECRET',
  '_PASSWORD',
  '_PASS',
  '_CREDENTIAL',
  '_AUTH',
] as const;

export type VariableSecretMeta = Record<string, { isSecret?: boolean }>;

/** Merge persisted variableMeta with secretKeys for envs saved before variable_meta existed. */
export function resolveEnvironmentMeta(input: {
  variableMeta?: VariableSecretMeta;
  secretKeys?: string[];
}): VariableSecretMeta {
  const meta: VariableSecretMeta = { ...(input.variableMeta || {}) };
  for (const key of input.secretKeys || []) {
    if (meta[key]?.isSecret === undefined) {
      meta[key] = { isSecret: true };
    }
  }
  return meta;
}

export function matchesSecretPattern(key: string): boolean {
  const upper = String(key || '').trim().toUpperCase();
  if (!upper) return false;
  return SECRET_KEY_SUFFIXES.some((suffix) => upper.endsWith(suffix));
}

/** True when explicitly marked secret or name matches a secret suffix pattern. */
export function isSecretKey(key: string, meta?: VariableSecretMeta): boolean {
  const k = String(key || '').trim();
  if (!k) return false;
  if (meta?.[k]?.isSecret === true) return true;
  if (meta?.[k]?.isSecret === false) return false;
  return matchesSecretPattern(k);
}

export function collectSecretKeys(
  variables: Record<string, string>,
  meta?: VariableSecretMeta,
): string[] {
  const keys = new Set<string>();
  for (const key of Object.keys(variables || {})) {
    if (isSecretKey(key, meta)) keys.add(key);
  }
  for (const key of Object.keys(meta || {})) {
    if (meta![key]?.isSecret) keys.add(key);
  }
  return [...keys].sort();
}

export function splitEnvironmentVariables(
  variables: Record<string, string>,
  meta?: VariableSecretMeta,
): {
  publicVars: Record<string, string>;
  secretVars: Record<string, string>;
  secretKeys: string[];
} {
  const publicVars: Record<string, string> = {};
  const secretVars: Record<string, string> = {};
  const secretKeys = collectSecretKeys(variables, meta);

  for (const [key, value] of Object.entries(variables || {})) {
    if (isSecretKey(key, meta)) {
      secretVars[key] = value ?? '';
    } else {
      publicVars[key] = value ?? '';
    }
  }

  return { publicVars, secretVars, secretKeys };
}

/**
 * Merge collection + cloud environment variables + locally stored secrets.
 * Precedence for secret-classified keys: local > cloud legacy > missing.
 * Non-secret keys: collection < cloud (environment overrides collection).
 */
export function mergeEnvironmentVariables(input: {
  collectionVars?: Record<string, string>;
  cloudEnv?: { variables?: Record<string, string>; secretKeys?: string[] } | null;
  localSecrets?: Record<string, string>;
  variableMeta?: VariableSecretMeta;
}): Record<string, string> {
  const collectionVars = input.collectionVars || {};
  const cloudVars = input.cloudEnv?.variables || {};
  const localSecrets = input.localSecrets || {};
  const meta = input.variableMeta || {};

  const merged: Record<string, string> = { ...collectionVars };

  for (const [key, value] of Object.entries(cloudVars)) {
    if (isSecretKey(key, meta)) continue;
    merged[key] = value;
  }

  const secretKeys = new Set<string>([
    ...collectSecretKeys(cloudVars, meta),
    ...(input.cloudEnv?.secretKeys || []),
    ...Object.keys(localSecrets),
  ]);

  for (const key of secretKeys) {
    const localVal = localSecrets[key];
    if (localVal !== undefined && localVal !== '') {
      merged[key] = localVal;
      continue;
    }
    const cloudVal = cloudVars[key];
    if (cloudVal !== undefined && cloudVal !== '') {
      merged[key] = cloudVal;
    }
  }

  return merged;
}
