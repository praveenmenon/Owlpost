import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeBundledGlobals, writeImportedBundle } from './writeImport';
import type { ShareBundle } from './types';

vi.mock('../config', () => ({
  isGuestLocalMode: () => true,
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
});
