import { describe, expect, it } from 'vitest';
import { knownSecretsFromWorkspace } from './knownSecrets';

describe('knownSecretsFromWorkspace', () => {
  it('collects environment and collection secret values', () => {
    const secrets = knownSecretsFromWorkspace(
      {
        variables: { API_TOKEN: 'tok-1', REGION: 'us' },
        secretKeys: ['API_TOKEN'],
      },
      { DB_PASSWORD: 'hunter2', CITY: 'sf' },
    );
    expect(secrets).toEqual([
      { name: 'API_TOKEN', value: 'tok-1' },
      { name: 'DB_PASSWORD', value: 'hunter2' },
    ]);
  });
});
