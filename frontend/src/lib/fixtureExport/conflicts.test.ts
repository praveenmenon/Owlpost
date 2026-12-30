import { describe, expect, it } from 'vitest';
import { headersToMetadata, metadataConflict } from './conflicts';
import { fixturePayloadFileName, isValidPayloadFileName } from './payloadName';

describe('metadataConflict', () => {
  it('treats header names as case-insensitive', () => {
    const r = metadataConflict(
      { Authorization: 'Bearer {{API_TOKEN}}' },
      { authorization: 'Bearer {{API_TOKEN}}' },
    );
    expect(r.conflict).toBe(false);
  });

  it('reports when redacted metadata differs from the manifest', () => {
    const r = metadataConflict(
      { authorization: 'Bearer {{NEW}}' },
      { authorization: 'Bearer {{OLD}}' },
    );
    expect(r.conflict).toBe(true);
    expect(r.keys).toEqual(['authorization']);
    expect(r.message).toContain('authorization');
    expect(r.message).toContain('Pick another directory');
  });

  it('reports added or missing keys', () => {
    const added = metadataConflict({ authorization: 'Bearer {{T}}' }, {});
    expect(added.conflict).toBe(true);
    const missing = metadataConflict({}, { authorization: 'Bearer {{T}}' });
    expect(missing.conflict).toBe(true);
  });
});

describe('headersToMetadata', () => {
  it('drops empty keys and does not include a URL', () => {
    expect(
      headersToMetadata([
        { key: '', value: 'x' },
        { key: 'authorization', value: 'Bearer {{T}}' },
      ]),
    ).toEqual({ authorization: 'Bearer {{T}}' });
  });
});

describe('fixturePayloadFileName', () => {
  it('slugifies the method name for untitled requests', () => {
    expect(fixturePayloadFileName('Untitled Request', 'CreateOrder')).toBe('create-order.json');
    expect(fixturePayloadFileName('Create order', 'GetOrder')).toBe('create-order.json');
  });

  it('accepts only simple json file names', () => {
    expect(isValidPayloadFileName('create-order.json')).toBe(true);
    expect(isValidPayloadFileName('../secret.json')).toBe(false);
    expect(isValidPayloadFileName('owlpost.yaml')).toBe(false);
  });
});
