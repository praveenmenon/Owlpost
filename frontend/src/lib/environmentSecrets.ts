import type { Environment } from './types';
import { isGuestLocalMode } from './config';
import { isSecretKey, resolveEnvironmentMeta, splitEnvironmentVariables, type VariableSecretMeta } from './secretVariables';
import {
  getEnvironmentSecretsWeb,
  mergeEnvironmentSecretsWeb,
  saveEnvironmentSecretsWeb,
} from './secretsStore';

export type EnvironmentWithSecrets = Environment & {
  secretKeys?: string[];
  variableMeta?: VariableSecretMeta;
};

async function desktopGetSecrets(ownerSub: string, envName: string): Promise<Record<string, string>> {
  const dh = (window as any).dh;
  if (!dh?.secretsGetEnvironment) return {};
  return (await dh.secretsGetEnvironment(ownerSub, envName)) || {};
}

async function desktopSaveSecrets(
  ownerSub: string,
  envName: string,
  variables: Record<string, string>,
): Promise<void> {
  const dh = (window as any).dh;
  if (!dh?.secretsSaveEnvironment) throw new Error('Local secrets storage is unavailable');
  await dh.secretsSaveEnvironment(ownerSub, envName, variables);
}

async function desktopMergeSecrets(
  ownerSub: string,
  envName: string,
  incoming: Record<string, string>,
): Promise<Record<string, string>> {
  const dh = (window as any).dh;
  if (!dh?.secretsMergeEnvironment) throw new Error('Local secrets storage is unavailable');
  return (await dh.secretsMergeEnvironment(ownerSub, envName, incoming)) || {};
}

export async function getLocalEnvironmentSecrets(
  ownerSub: string,
  envName: string,
): Promise<Record<string, string>> {
  if (!ownerSub?.trim() || isGuestLocalMode()) return {};
  if ((window as any).dh?.secretsGetEnvironment) {
    return desktopGetSecrets(ownerSub, envName);
  }
  return getEnvironmentSecretsWeb(ownerSub, envName);
}

export async function saveLocalEnvironmentSecrets(
  ownerSub: string,
  envName: string,
  variables: Record<string, string>,
): Promise<void> {
  if (!ownerSub?.trim() || isGuestLocalMode()) return;
  if ((window as any).dh?.secretsSaveEnvironment) {
    await desktopSaveSecrets(ownerSub, envName, variables);
    return;
  }
  await saveEnvironmentSecretsWeb(ownerSub, envName, variables);
}

export async function mergeLocalEnvironmentSecrets(
  ownerSub: string,
  envName: string,
  incoming: Record<string, string>,
): Promise<Record<string, string>> {
  if (!ownerSub?.trim() || isGuestLocalMode()) return incoming;
  if ((window as any).dh?.secretsMergeEnvironment) {
    return desktopMergeSecrets(ownerSub, envName, incoming);
  }
  return mergeEnvironmentSecretsWeb(ownerSub, envName, incoming);
}

export async function saveEnvironmentWithSecrets(
  ownerSub: string,
  env: EnvironmentWithSecrets,
  meta: VariableSecretMeta | undefined,
  cloudSave: (payload: EnvironmentWithSecrets) => Promise<Environment>,
): Promise<Environment> {
  const combinedMeta = { ...(env.variableMeta || {}), ...(meta || {}) };
  const { publicVars, secretVars, secretKeys } = splitEnvironmentVariables(env.variables || {}, combinedMeta);

  if (Object.keys(secretVars).length > 0) {
    await saveLocalEnvironmentSecrets(ownerSub, env.name, secretVars);
  }

  return cloudSave({
    name: env.name,
    variables: publicVars,
    secretKeys,
    variableMeta: combinedMeta,
  });
}

export function migrationFlagKey(ownerSub: string, envName: string): string {
  return `dh:secretsMigrated:${ownerSub}:${envName}`;
}

export function isSecretsMigrationDone(ownerSub: string, envName: string): boolean {
  try {
    return localStorage.getItem(migrationFlagKey(ownerSub, envName)) === '1';
  } catch {
    return false;
  }
}

export function markSecretsMigrationDone(ownerSub: string, envName: string): void {
  try {
    localStorage.setItem(migrationFlagKey(ownerSub, envName), '1');
  } catch {
    // ignore
  }
}

/** Lazy copy secret-classified cloud values to local store (additive, idempotent). */
export async function migrateCloudSecretsToLocal(
  ownerSub: string,
  env: EnvironmentWithSecrets,
): Promise<number> {
  if (!ownerSub?.trim() || isGuestLocalMode()) return 0;
  if (isSecretsMigrationDone(ownerSub, env.name)) return 0;

  const meta = resolveEnvironmentMeta(env);
  const toCopy: Record<string, string> = {};
  for (const [key, value] of Object.entries(env.variables || {})) {
    if (!isSecretKey(key, meta)) continue;
    if (value === undefined || value === '') continue;
    toCopy[key] = value;
  }

  let migrated = 0;
  if (Object.keys(toCopy).length > 0) {
    const existing = await getLocalEnvironmentSecrets(ownerSub, env.name);
    const missing: Record<string, string> = {};
    for (const [key, value] of Object.entries(toCopy)) {
      if (existing[key] === undefined || existing[key] === '') {
        missing[key] = value;
        migrated += 1;
      }
    }
    if (Object.keys(missing).length > 0) {
      await mergeLocalEnvironmentSecrets(ownerSub, env.name, missing);
    }
  }

  markSecretsMigrationDone(ownerSub, env.name);
  return migrated;
}

export async function hydrateEnvironmentForEditor(
  ownerSub: string,
  env: EnvironmentWithSecrets,
): Promise<EnvironmentWithSecrets> {
  if (!ownerSub?.trim() || isGuestLocalMode()) return env;
  const localSecrets = await getLocalEnvironmentSecrets(ownerSub, env.name);
  const meta = resolveEnvironmentMeta(env);
  const variables: Record<string, string> = { ...(env.variables || {}) };

  for (const key of Object.keys(variables)) {
    if (!isSecretKey(key, meta)) continue;
    const localVal = localSecrets[key];
    if (localVal !== undefined && localVal !== '') {
      variables[key] = localVal;
    }
  }

  for (const [key, value] of Object.entries(localSecrets)) {
    if (value !== undefined && value !== '') {
      variables[key] = value;
    }
  }

  return { ...env, variables, secretKeys: env.secretKeys };
}
