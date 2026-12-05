import { describe, expect, it } from 'vitest';
import {
  countBundleRequests,
  formatLoadAnnouncement,
  plural,
} from './importSummary';
import type { ShareBundle } from './types';

const bundle = (n: number, repeat = false): ShareBundle => ({
  manifest: { formatVersion: 1, exportedAt: 't', scope: 'collection' },
  collections: Array.from({ length: n }, (_, i) => ({
    name: i === 0 ? 'Sample Collection' : `Col ${i}`,
    sourceId: `src-${i}`,
    exportedAt: 't',
    requests: [
      { name: 'HTTP', method: 'GET', url: 'https://x' },
      {
        name: 'Grpc',
        method: 'POST',
        url: '',
        grpcFullMethod: `pkg.Svc/M${i}`,
      },
    ],
    collectionProtos: {
      's.proto': `package pkg; service Svc { rpc M${i} (A) returns (B); }`,
    },
    usedGlobalProtoPaths: [],
  })),
  environments: [],
  globalProtos: {},
  clears: [],
  warnings: [],
});

describe('importSummary', () => {
  it('pluralizes', () => {
    expect(plural(1, 'request')).toBe('1 request');
    expect(plural(3, 'request')).toBe('3 requests');
  });

  it('announces one collection with matching counts', () => {
    const b = bundle(1);
    const { requestCount } = countBundleRequests(b);
    expect(formatLoadAnnouncement({ bundle: b, requestCount, repeatImport: false })).toBe(
      `Sample Collection loaded. ${plural(requestCount, 'request')}.`,
    );
  });

  it('announces multi collections and repeat clause', () => {
    const b = bundle(3);
    const { requestCount } = countBundleRequests(b);
    expect(
      formatLoadAnnouncement({ bundle: b, requestCount, repeatImport: true }),
    ).toBe(`${plural(3, 'collection')} loaded. ${plural(requestCount, 'request')}. You've imported this before.`);
  });
});
