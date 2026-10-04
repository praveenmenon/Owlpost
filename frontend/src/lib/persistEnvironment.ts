import type { Environment } from './types';
import { environmentsApi } from './api';
import {
  hydrateEnvironmentForEditor,
  saveEnvironmentWithSecrets,
  type EnvironmentWithSecrets,
} from './environmentSecrets';
import type { VariableSecretMeta } from './secretVariables';

export async function loadEnvironmentForEditor(
  ownerSub: string,
  env: Environment,
): Promise<EnvironmentWithSecrets> {
  return hydrateEnvironmentForEditor(ownerSub, env);
}

export async function persistEnvironmentWithSecrets(
  ownerSub: string,
  env: Environment,
): Promise<Environment> {
  const meta = (env.variableMeta || {}) as VariableSecretMeta;
  return saveEnvironmentWithSecrets(ownerSub, env, meta, async (payload) => {
    const existing = await environmentsApi.list().catch(() => []);
    const found = existing.find((e) => e.name === payload.name);
    if (found) {
      return environmentsApi.update(payload.name, payload);
    }
    return environmentsApi.create(payload as Environment & { name: string });
  });
}

export async function updateNamedEnvironmentWithSecrets(
  ownerSub: string,
  previousName: string,
  env: Environment,
): Promise<Environment> {
  const meta = (env.variableMeta || {}) as VariableSecretMeta;
  return saveEnvironmentWithSecrets(ownerSub, env, meta, (payload) =>
    environmentsApi.update(previousName, payload),
  );
}

export async function createEnvironmentWithSecrets(
  ownerSub: string,
  env: Environment,
): Promise<Environment> {
  const meta = (env.variableMeta || {}) as VariableSecretMeta;
  return saveEnvironmentWithSecrets(ownerSub, env, meta, (payload) =>
    environmentsApi.create(payload as Environment & { name: string }),
  );
}
