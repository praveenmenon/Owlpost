import { describe, expect, it } from 'vitest';
import {
  isSecretKey,
  matchesSecretPattern,
  mergeEnvironmentVariables,
  resolveEnvironmentMeta,
  splitEnvironmentVariables,
} from './secretVariables';

describe('secretVariables', () => {
  it('matches common secret suffix patterns', () => {
    expect(matchesSecretPattern('API_KEY')).toBe(true);
    expect(matchesSecretPattern('my_token')).toBe(true);
    expect(matchesSecretPattern('CLIENT_SECRET')).toBe(true);
    expect(matchesSecretPattern('DB_PASSWORD')).toBe(true);
    expect(matchesSecretPattern('OAUTH_CREDENTIAL')).toBe(true);
    expect(matchesSecretPattern('BEARER_AUTH')).toBe(true);
  });

  it('does not match non-secret names', () => {
    expect(matchesSecretPattern('BASE_URL')).toBe(false);
    expect(matchesSecretPattern('RPC_HOST')).toBe(false);
    expect(matchesSecretPattern('PORT')).toBe(false);
  });

  it('honors explicit secret toggle over pattern', () => {
    expect(isSecretKey('BASE_URL', { BASE_URL: { isSecret: true } })).toBe(true);
    expect(isSecretKey('API_KEY', { API_KEY: { isSecret: false } })).toBe(false);
  });

  it('resolveEnvironmentMeta falls back to secretKeys', () => {
    const meta = resolveEnvironmentMeta({
      secretKeys: ['BASE_URL'],
    });
    expect(isSecretKey('BASE_URL', meta)).toBe(true);
    expect(meta.BASE_URL?.isSecret).toBe(true);
  });

  it('resolveEnvironmentMeta prefers explicit variableMeta', () => {
    const meta = resolveEnvironmentMeta({
      variableMeta: { API_KEY: { isSecret: false } },
      secretKeys: ['API_KEY'],
    });
    expect(isSecretKey('API_KEY', meta)).toBe(false);
  });

  it('splits public and secret vars', () => {
    const { publicVars, secretVars, secretKeys } = splitEnvironmentVariables({
      BASE_URL: 'https://api.example.com',
      API_KEY: 'secret-value',
    });
    expect(publicVars).toEqual({ BASE_URL: 'https://api.example.com' });
    expect(secretVars).toEqual({ API_KEY: 'secret-value' });
    expect(secretKeys).toEqual(['API_KEY']);
  });

  it('merge prefers local secrets over cloud legacy', () => {
    const merged = mergeEnvironmentVariables({
      collectionVars: { COL: 'c' },
      cloudEnv: {
        variables: { BASE_URL: 'https://cloud', API_KEY: 'cloud-secret' },
        secretKeys: ['API_KEY'],
      },
      localSecrets: { API_KEY: 'local-secret' },
    });
    expect(merged.BASE_URL).toBe('https://cloud');
    expect(merged.COL).toBe('c');
    expect(merged.API_KEY).toBe('local-secret');
  });

  it('merge falls back to cloud legacy when local secret missing', () => {
    const merged = mergeEnvironmentVariables({
      cloudEnv: { variables: { API_KEY: 'legacy-cloud' }, secretKeys: ['API_KEY'] },
      localSecrets: {},
    });
    expect(merged.API_KEY).toBe('legacy-cloud');
  });

  it('merge omits secret keys with no local or cloud value', () => {
    const merged = mergeEnvironmentVariables({
      cloudEnv: { variables: { BASE_URL: 'x' }, secretKeys: ['API_KEY'] },
      localSecrets: {},
    });
    expect(merged.BASE_URL).toBe('x');
    expect(merged.API_KEY).toBeUndefined();
  });
});
