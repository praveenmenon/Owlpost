import { describe, expect, it, vi } from 'vitest';
import { SHARE_MAX_COMPRESSED_BYTES } from './types';

vi.mock('fflate', async () => {
  const actual = await vi.importActual<typeof import('fflate')>('fflate');
  return {
    ...actual,
    zipSync: () => new Uint8Array(20 * 1024 * 1024 + 1),
  };
});

import { zipShareBundle } from './buildBundle';

describe('zipShareBundle compressed limit', () => {
  it('refuses a zip the importer would reject', () => {
    expect(() =>
      zipShareBundle({
        manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
        collections: [
          {
            name: 'Billing',
            sourceId: 'col-1',
            exportedAt: 't',
            requests: [],
            slug: 'billing',
          },
        ],
        environments: [],
        globalProtos: {},
        clears: [],
        warnings: [],
      }),
    ).toThrow(new RegExp(`larger than ${SHARE_MAX_COMPRESSED_BYTES} bytes`));
  });
});
