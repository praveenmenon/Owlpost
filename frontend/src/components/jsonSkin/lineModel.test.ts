import { describe, expect, it } from 'vitest';
import type { BodyField, MessageField } from '../../lib/types';
import {
  getArrayIndicesFromBody,
  migrateLegacyRepeatedJsonArrays,
  removeArrayIndexAndReindex,
} from './lineModel';

describe('jsonSkin/lineModel', () => {
  it('migrates legacy repeated base JSON array strings into bracket-indexed paths', () => {
    const fields: MessageField[] = [
      {
        name: 'tags',
        path: 'tags',
        number: 1,
        type: 'string',
        repeated: true,
        optional: true,
        message: false,
      },
    ];
    const body: BodyField[] = [{ path: 'tags', value: '["a","b"]' }];

    const migrated = migrateLegacyRepeatedJsonArrays(fields, body);
    expect(migrated).toEqual([
      { path: 'tags[0]', value: 'a' },
      { path: 'tags[1]', value: 'b' },
    ]);
  });

  it('extracts array indices from body using bracket notation', () => {
    const body: BodyField[] = [
      { path: 'tags[0]', value: '' },
      { path: 'tags[2]', value: 'x' },
      { path: 'items[1].name', value: 'n' },
      { path: 'items[1].age', value: '1' },
      { path: 'items[3]', value: '{}' },
      { path: 'unrelated', value: 'ok' },
    ];

    expect(getArrayIndicesFromBody(body, 'tags')).toEqual([0, 2]);
    expect(getArrayIndicesFromBody(body, 'items')).toEqual([1, 3]);
  });

  it('removes an array index and reindexes higher indices (including nested fields)', () => {
    const body: BodyField[] = [
      { path: 'items[0]', value: '{}' },
      { path: 'items[0].name', value: 'a' },
      { path: 'items[1]', value: '{}' },
      { path: 'items[1].name', value: 'b' },
      { path: 'items[1].age', value: '2' },
      { path: 'items[2].name', value: 'c' },
      { path: 'other', value: 'keep' },
    ];

    const removed0 = removeArrayIndexAndReindex(body, 'items', 0);
    expect(removed0).toEqual([
      { path: 'items[0]', value: '{}' },
      { path: 'items[0].name', value: 'b' },
      { path: 'items[0].age', value: '2' },
      { path: 'items[1].name', value: 'c' },
      { path: 'other', value: 'keep' },
    ]);

    const removed1 = removeArrayIndexAndReindex(body, 'items', 1);
    expect(removed1).toEqual([
      { path: 'items[0]', value: '{}' },
      { path: 'items[0].name', value: 'a' },
      { path: 'items[1].name', value: 'c' },
      { path: 'other', value: 'keep' },
    ]);
  });
});


