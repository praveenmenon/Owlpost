import { describe, expect, it } from 'vitest';
import { buildShareBundle, zipShareBundle } from './buildBundle';
import { readShareBundle } from './readBundle';
import type { Collection, Environment } from '../types';

const baseCollection = (over: Partial<Collection> = {}): Collection => ({
  id: 'col-1',
  name: 'Billing',
  protoRoots: ['/Users/me/company-protos'],
  requests: [
    {
      id: 'r1',
      name: 'Get',
      method: 'GET',
      url: 'https://api.example.com/users',
      headers: [{ key: 'Accept', value: 'application/json' }],
      body: [],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      lastResponse: { status: 200, body: 'token=secret' } as never,
    },
  ],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

describe('buildShareBundle', () => {
  it('refuses zero collections', () => {
    expect(() =>
      buildShareBundle({
        collections: [],
        environments: [],
        selectedEnvironmentNames: [],
        scope: 'all',
        collectionProtos: {},
        globalProtos: {},
        usedGlobalsByCollection: {},
      }),
    ).toThrow(/no collections/i);
  });

  it('omits lastResponse id protoRoots and unticked envs unused globals', () => {
    const bundle = buildShareBundle({
      collections: [baseCollection({ variables: { accessToken: 'x', baseUrl: 'https://x' } })],
      environments: [
        { name: 'dev', variables: { API_KEY: 'k', baseUrl: 'https://dev' }, secretKeys: ['API_KEY'] },
        { name: 'prod', variables: { baseUrl: 'https://prod' } },
      ],
      selectedEnvironmentNames: ['dev'],
      scope: 'collection',
      collectionProtos: { 'col-1': { 'svc.proto': 'syntax="proto3";' } },
      globalProtos: {
        'used.proto': 'message U {}',
        'unused.proto': 'message X {}',
      },
      usedGlobalsByCollection: { 'col-1': ['used.proto'] },
      protoFolderHintsByCollection: {
        'col-1': [{ folderName: 'company-protos', gitRemote: 'https://github.com/org/protos.git' }],
      },
      exportedAt: '2026-01-02T00:00:00Z',
    });

    expect(bundle.environments.map((e) => e.name)).toEqual(['dev']);
    expect(bundle.globalProtos).toEqual({ 'used.proto': 'message U {}' });
    expect(bundle.collections[0].sourceId).toBe('col-1');
    expect(bundle.collections[0].exportedAt).toBe('2026-01-02T00:00:00Z');
    expect(bundle.collections[0].protoFolderHints?.[0].folderName).toBe('company-protos');
    expect(bundle.collections[0].variables?.accessToken).toBe('');
    expect(bundle.collections[0].variables?.baseUrl).toBe('https://x');
    expect((bundle.collections[0].requests[0] as { lastResponse?: unknown }).lastResponse).toBeUndefined();
    expect(bundle.environments[0].variables.API_KEY).toBe('');

    const zip = zipShareBundle(bundle);
    return readShareBundle(zip).then((read) => {
      expect(read.collections[0].sourceId).toBe('col-1');
      expect(read.manifest.formatVersion).toBe(1);
      // no id field in collection meta round-trip beyond sourceId
      expect((read.collections[0] as { id?: string }).id).toBeUndefined();
    });
  });

  it('redacts cloud legacy secret values on export', () => {
    const env: Environment = {
      name: 'cloud',
      variables: {
        API_KEY: 'plaintext',
        accessToken: 'tok',
        baseUrl: 'https://api',
      },
    };
    const bundle = buildShareBundle({
      collections: [baseCollection()],
      environments: [env],
      selectedEnvironmentNames: ['cloud'],
      scope: 'collection',
      collectionProtos: {},
      globalProtos: {},
      usedGlobalsByCollection: {},
    });
    expect(bundle.environments[0].variables.API_KEY).toBe('');
    expect(bundle.environments[0].variables.accessToken).toBe('');
    expect(bundle.environments[0].variables.baseUrl).toBe('https://api');
  });
});
