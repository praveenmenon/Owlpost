import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  extractShareZip,
  isUnsafeZipPath,
  parseLocalHeaderCrcs,
  readShareBundle,
  ShareBundleError,
  crc32,
} from './readBundle';
import { zipShareBundle, buildShareBundle } from './buildBundle';
import type { Collection } from '../types';

describe('isUnsafeZipPath', () => {
  it('rejects zip-slip and absolute paths', () => {
    expect(isUnsafeZipPath('../x.yml')).toBe(true);
    expect(isUnsafeZipPath('/etc/passwd')).toBe(true);
    expect(isUnsafeZipPath('C:\\windows')).toBe(true);
    expect(isUnsafeZipPath('collections/a/owlpost.yml')).toBe(false);
  });
});

describe('extractShareZip', () => {
  it('rejects zip-slip entries', async () => {
    const zip = zipSync({ '../evil.yml': strToU8('name: x') });
    await expect(extractShareZip(zip)).rejects.toThrow(/Unsafe path/);
  });

  it('rejects oversized compressed input', async () => {
    const huge = new Uint8Array(21 * 1024 * 1024);
    await expect(extractShareZip(huge)).rejects.toThrow(/too large/);
  });

  it('rejects CRC mismatch', async () => {
    const zip = zipSync({ 'manifest.yml': strToU8('formatVersion: 1\nexportedAt: t\nscope: collection\n') });
    const copy = new Uint8Array(zip);
    const view = new DataView(copy.buffer);
    // Local file header CRC is at offset 14 for the first entry
    if (view.getUint32(0, true) === 0x04034b50) {
      view.setUint32(14, view.getUint32(14, true) ^ 0xffffffff, true);
    }
    await expect(extractShareZip(copy)).rejects.toThrow(/CRC mismatch/);
  });

  it('rejects newer major formatVersion', async () => {
    const zip = zipSync({
      'manifest.yml': strToU8('formatVersion: 2\nexportedAt: t\nscope: collection\n'),
    });
    await expect(readShareBundle(zip)).rejects.toThrow(/newer Owlpost/);
  });
});

describe('crc32 / local headers', () => {
  it('parses CRC for zipSync entries', () => {
    const content = strToU8('hello');
    const zip = zipSync({ 'a.txt': content });
    const map = parseLocalHeaderCrcs(zip);
    expect(map.get('a.txt')?.crc).toBe(crc32(content));
  });
});

describe('readShareBundle round-trip', () => {
  it('preserves variableMeta not-secret', async () => {
    const col: Collection = {
      id: 'c1',
      name: 'A',
      protoRoots: [],
      requests: [],
      createdAt: '',
      updatedAt: '',
    };
    const built = buildShareBundle({
      collections: [col],
      environments: [
        {
          name: 'dev',
          variables: { authMode: 'oauth', token: '' },
          secretKeys: ['token'],
          variableMeta: { authMode: { isSecret: false }, token: { isSecret: true } },
        },
      ],
      selectedEnvironmentNames: ['dev'],
      scope: 'collection',
      collectionProtos: {},
      globalProtos: {},
      usedGlobalsByCollection: {},
    });
    // Keep authMode value
    built.environments[0].variables.authMode = 'oauth';
    built.environments[0].variableMeta = {
      authMode: { isSecret: false },
      token: { isSecret: true },
    };
    const zip = zipShareBundle(built);
    const read = await readShareBundle(zip);
    expect(read.environments[0].variableMeta?.authMode?.isSecret).toBe(false);
  });
});

describe('ShareBundleError', () => {
  it('is an Error', () => {
    expect(new ShareBundleError('x')).toBeInstanceOf(Error);
  });
});

describe('readShareBundle empty collections', () => {
  it('throws when the zip has no collections', async () => {
    const zip = zipSync({
      'manifest.yml': strToU8('formatVersion: 1\nexportedAt: t\nscope: collection\n'),
      'environments/dev.yml': strToU8('name: dev\nvariables:\n  A: "1"\n'),
    });
    await expect(readShareBundle(zip)).rejects.toThrow(/no collections/i);
  });
});
