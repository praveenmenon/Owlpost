import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hasKeyCaseInsensitive,
  mergeBundledGlobals,
  writeImportedBundle,
} from './writeImport';
import type { ShareBundle } from './types';
import { environmentsApi } from '../api';

vi.mock('../config', () => ({
  isGuestLocalMode: () => true,
}));

vi.mock('../api', () => ({
  collectionsApi: { create: vi.fn(), delete: vi.fn() },
  saveRequest: vi.fn(),
  collectionProtobufApi: { register: vi.fn() },
  environmentsApi: {
    list: vi.fn(),
    create: vi.fn(async (e: { name: string }) => e),
    update: vi.fn(async (_name: string, e: { name: string }) => e),
  },
}));

describe('mergeBundledGlobals', () => {
  it('copies used globals into collection protos unless identical', () => {
    const { collection, bundledProtos } = mergeBundledGlobals(
      {
        name: 'A',
        sourceId: 's',
        exportedAt: 't',
        requests: [],
        collectionProtos: { 'own.proto': 'x' },
        usedGlobalProtoPaths: ['g.proto', 'skip.proto'],
      },
      { 'g.proto': 'global', 'skip.proto': 'same' },
      new Set(['skip.proto']),
    );
    expect(collection.collectionProtos?.['g.proto']).toBe('global');
    expect(collection.collectionProtos?.['skip.proto']).toBeUndefined();
    expect(bundledProtos).toEqual(['g.proto']);
  });
});

describe('writeImportedBundle guest', () => {
  beforeEach(() => {
    const saveGuestCollection = vi.fn(async (c: Record<string, unknown>) => ({
      ...c,
      id: c.id || 'new-col',
      protoRoots: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }));
    const writeGuestProtos = vi.fn(async () => ({ ok: true }));
    const saveGuestEnvironment = vi.fn(async () => ({}));
    const deleteGuestCollection = vi.fn(async () => ({ ok: true }));
    (window as unknown as { dh: Record<string, unknown> }).dh = {
      saveGuestCollection,
      writeGuestProtos,
      saveGuestEnvironment,
      deleteGuestCollection,
    };
  });

  it('assigns a collection id before writing collection-scoped protos', async () => {
    const writeGuestProtos = vi.fn(async () => ({ ok: true }));
    (window as unknown as { dh: Record<string, unknown> }).dh.writeGuestProtos = writeGuestProtos;

    await writeImportedBundle({
      bundle: {
        manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
        collections: [
          {
            name: 'WithProtos',
            sourceId: 'src',
            exportedAt: 't',
            requests: [{ name: 'R', method: 'GET', url: 'https://x' }],
            collectionProtos: { 'echo.proto': 'syntax = "proto3";' },
          },
        ],
        environments: [],
        globalProtos: {},
        clears: [],
        warnings: [],
      },
      selectedEnvironmentNames: [],
      existingCollections: [],
      existingEnvironments: [],
      ownerSub: '',
    });

    expect(writeGuestProtos).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'collection',
        collectionId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        ),
        files: { 'echo.proto': 'syntax = "proto3";' },
      }),
    );
    const dh = (window as unknown as { dh: { saveGuestCollection: ReturnType<typeof vi.fn> } }).dh;
    const savedArg = dh.saveGuestCollection.mock.calls[0][0] as { id: string };
    expect(savedArg.id).toBeTruthy();
    expect(writeGuestProtos.mock.calls[0][0].collectionId).toBe(savedArg.id);
  });

  it('imports 300 requests with unique ids in one saveGuestCollection call', async () => {
    const requests = Array.from({ length: 300 }, (_, i) => ({
      name: `R${i}`,
      method: 'GET',
      url: 'https://example.com',
    }));
    const bundle: ShareBundle = {
      manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
      collections: [
        {
          name: 'Big',
          sourceId: 'src',
          exportedAt: 't',
          requests,
          collectionProtos: {},
        },
      ],
      environments: [],
      globalProtos: {},
      clears: [],
      warnings: [],
    };

    const result = await writeImportedBundle({
      bundle,
      selectedEnvironmentNames: [],
      existingCollections: [],
      existingEnvironments: [],
      ownerSub: '',
    });

    const dh = (window as unknown as { dh: { saveGuestCollection: ReturnType<typeof vi.fn> } }).dh;
    expect(dh.saveGuestCollection).toHaveBeenCalledTimes(1);
    const saved = dh.saveGuestCollection.mock.calls[0][0] as {
      requests: Array<{ id: string }>;
      importedFrom?: { trustedHosts: string[] };
      bundledProtos?: string[];
    };
    expect(saved.requests).toHaveLength(300);
    const ids = new Set(saved.requests.map((r) => r.id));
    expect(ids.size).toBe(300);
    expect(saved.importedFrom?.trustedHosts).toEqual([]);
    expect(result.collections).toHaveLength(1);
  });

  it('rolls back first collection when second fails', async () => {
    const dh = (window as unknown as { dh: { saveGuestCollection: ReturnType<typeof vi.fn>; deleteGuestCollection: ReturnType<typeof vi.fn> } }).dh;
    let n = 0;
    dh.saveGuestCollection.mockImplementation(async (c: Record<string, unknown>) => {
      n += 1;
      if (n === 2) throw new Error('proto boom');
      return {
        ...c,
        id: `col-${n}`,
        protoRoots: [],
        createdAt: '',
        updatedAt: '',
      };
    });

    const mk = (name: string): ShareBundle['collections'][0] => ({
      name,
      sourceId: name,
      exportedAt: 't',
      requests: [{ name: 'R', method: 'GET', url: 'https://x' }],
    });

    await expect(
      writeImportedBundle({
        bundle: {
          manifest: { formatVersion: 1, exportedAt: 't', scope: 'all' },
          collections: [mk('One'), mk('Two')],
          environments: [],
          globalProtos: {},
          clears: [],
          warnings: [],
        },
        selectedEnvironmentNames: [],
        existingCollections: [],
        existingEnvironments: [],
        ownerSub: '',
      }),
    ).rejects.toThrow(/proto boom/);

    expect(dh.deleteGuestCollection).toHaveBeenCalled();
  });

  it('writes guest environments through environmentsApi (not silent dh?.save)', async () => {
    const create = vi.mocked(environmentsApi.create);
    create.mockClear();
    create.mockImplementation(async (e) => e as never);

    const result = await writeImportedBundle({
      bundle: {
        manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
        collections: [
          {
            name: 'C',
            sourceId: 'src',
            exportedAt: 't',
            requests: [{ name: 'R', method: 'GET', url: 'https://x' }],
          },
        ],
        environments: [
          {
            name: 'staging',
            variables: { HOST: 'https://s', TOKEN: '' },
            secretKeys: ['TOKEN'],
          },
        ],
        globalProtos: {},
        clears: [],
        warnings: [],
      },
      selectedEnvironmentNames: ['staging'],
      existingCollections: [],
      existingEnvironments: [],
      ownerSub: '',
    });

    expect(result.environmentErrors).toEqual([]);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'staging',
        secretKeys: expect.arrayContaining(['TOKEN']),
      }),
    );
  });

  it('merges into existing env case-insensitively and does not create a duplicate', async () => {
    const update = vi.mocked(environmentsApi.update);
    const create = vi.mocked(environmentsApi.create);
    update.mockClear();
    create.mockClear();

    await writeImportedBundle({
      bundle: {
        manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
        collections: [
          {
            name: 'C',
            sourceId: 'src',
            exportedAt: 't',
            requests: [{ name: 'R', method: 'GET', url: 'https://x' }],
          },
        ],
        environments: [
          {
            name: 'Local Offline',
            variables: { NEW: '1', HOST: 'should-not-overwrite' },
            secretKeys: [],
          },
        ],
        globalProtos: {},
        clears: [],
        warnings: [],
      },
      selectedEnvironmentNames: ['Local Offline'],
      existingCollections: [],
      existingEnvironments: [
        { name: 'local offline', variables: { HOST: 'existing' }, secretKeys: [] },
      ],
      ownerSub: '',
    });

    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      'local offline',
      expect.objectContaining({
        name: 'local offline',
        variables: expect.objectContaining({ HOST: 'existing', NEW: '1' }),
      }),
    );
  });

  it('does not add a second key when only casing differs (preview/write agree)', async () => {
    expect(hasKeyCaseInsensitive({ api_url: 'x' }, 'API_URL')).toBe(true);

    const update = vi.mocked(environmentsApi.update);
    update.mockClear();

    await writeImportedBundle({
      bundle: {
        manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
        collections: [
          {
            name: 'C',
            sourceId: 'src',
            exportedAt: 't',
            requests: [{ name: 'R', method: 'GET', url: 'https://x' }],
          },
        ],
        environments: [
          {
            name: 'dev',
            variables: { API_URL: 'https://from-zip', ONLY_NEW: '1' },
            secretKeys: [],
          },
        ],
        globalProtos: {},
        clears: [],
        warnings: [],
      },
      selectedEnvironmentNames: ['dev'],
      existingCollections: [],
      existingEnvironments: [
        { name: 'dev', variables: { api_url: 'https://existing' }, secretKeys: [] },
      ],
      ownerSub: '',
    });

    const merged = update.mock.calls[0][1] as { variables: Record<string, string> };
    expect(merged.variables).toEqual({
      api_url: 'https://existing',
      ONLY_NEW: '1',
    });
    expect(merged.variables.API_URL).toBeUndefined();
  });

  it('does not mark an existing environment value as secret', async () => {
    const update = vi.mocked(environmentsApi.update);
    update.mockClear();

    await writeImportedBundle({
      bundle: {
        manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
        collections: [
          {
            name: 'C',
            sourceId: 'src',
            exportedAt: 't',
            requests: [{ name: 'R', method: 'GET', url: 'https://x' }],
          },
        ],
        environments: [
          {
            name: 'dev',
            variables: { PUBLIC: '', EXTRA: '1' },
            secretKeys: ['PUBLIC'],
            variableMeta: { PUBLIC: { isSecret: true } },
          },
        ],
        globalProtos: {},
        clears: [],
        warnings: [],
      },
      selectedEnvironmentNames: ['dev'],
      existingCollections: [],
      existingEnvironments: [
        { name: 'dev', variables: { PUBLIC: 'existing' }, secretKeys: [] },
      ],
      ownerSub: '',
    });

    const merged = update.mock.calls[0][1] as {
      variables: Record<string, string>;
      secretKeys?: string[];
    };
    expect(merged.variables.PUBLIC).toBe('existing');
    expect(merged.secretKeys || []).not.toContain('PUBLIC');
    expect(merged.variables.EXTRA).toBe('1');
  });

  it('records environmentErrors when environmentsApi throws', async () => {
    vi.mocked(environmentsApi.create).mockRejectedValueOnce(new Error('disk full'));

    const result = await writeImportedBundle({
      bundle: {
        manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
        collections: [
          {
            name: 'C',
            sourceId: 'src',
            exportedAt: 't',
            requests: [{ name: 'R', method: 'GET', url: 'https://x' }],
          },
        ],
        environments: [{ name: 'bad', variables: { A: '1' }, secretKeys: [] }],
        globalProtos: {},
        clears: [],
        warnings: [],
      },
      selectedEnvironmentNames: ['bad'],
      existingCollections: [],
      existingEnvironments: [],
      ownerSub: '',
    });

    expect(result.collections).toHaveLength(1);
    expect(result.environmentErrors).toEqual([{ name: 'bad', error: 'disk full' }]);
  });

  it('environmentsOnly skips collection writes', async () => {
    const dh = (window as unknown as { dh: { saveGuestCollection: ReturnType<typeof vi.fn> } }).dh;
    dh.saveGuestCollection.mockClear();
    vi.mocked(environmentsApi.create).mockClear();

    const result = await writeImportedBundle({
      bundle: {
        manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
        collections: [
          {
            name: 'C',
            sourceId: 'src',
            exportedAt: 't',
            requests: [{ name: 'R', method: 'GET', url: 'https://x' }],
          },
        ],
        environments: [{ name: 'e1', variables: { A: '1' }, secretKeys: [] }],
        globalProtos: {},
        clears: [],
        warnings: [],
      },
      selectedEnvironmentNames: ['e1'],
      existingCollections: [],
      existingEnvironments: [],
      ownerSub: '',
      environmentsOnly: true,
    });

    expect(dh.saveGuestCollection).not.toHaveBeenCalled();
    expect(result.collections).toEqual([]);
    expect(vi.mocked(environmentsApi.create)).toHaveBeenCalled();
  });
});

