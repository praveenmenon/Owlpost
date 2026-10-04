import type { Environment } from './types';
import { isGuestLocalMode } from './config';
import {
  createEnvironmentWithSecrets,
  updateNamedEnvironmentWithSecrets,
} from './persistEnvironment';
import type { UseMutationResult } from 'react-query';
import type { ApiError } from './api';

type CreateEnvMutation = Pick<UseMutationResult<Environment, ApiError, Environment>, 'mutateAsync'>;
type UpdateEnvMutation = Pick<
  UseMutationResult<Environment, ApiError, { name: string; data: Partial<Environment> }>,
  'mutateAsync'
>;
type DeleteEnvMutation = Pick<UseMutationResult<void, ApiError, string>, 'mutateAsync'>;

/** Save environment in guest-local storage or cloud with local secrets split. */
export async function saveEnvironmentFromModal(
  ownerSub: string,
  env: Environment,
  editingName: string | null | undefined,
  mutations: {
    create: CreateEnvMutation;
    update: UpdateEnvMutation;
    delete: DeleteEnvMutation;
  },
): Promise<void> {
  if (isGuestLocalMode()) {
    if (editingName) {
      if (env.name !== editingName) {
        await mutations.delete.mutateAsync(editingName);
        await mutations.create.mutateAsync(env);
      } else {
        await mutations.update.mutateAsync({ name: editingName, data: env });
      }
    } else {
      await mutations.create.mutateAsync(env);
    }
    return;
  }

  if (!ownerSub?.trim()) {
    throw new Error('Sign in required to save environments');
  }

  if (editingName) {
    if (env.name !== editingName) {
      await mutations.delete.mutateAsync(editingName);
      await createEnvironmentWithSecrets(ownerSub, env);
    } else {
      await updateNamedEnvironmentWithSecrets(ownerSub, editingName, env);
    }
  } else {
    await createEnvironmentWithSecrets(ownerSub, env);
  }
}
