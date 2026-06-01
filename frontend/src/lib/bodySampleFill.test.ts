import { describe, expect, it, vi } from 'vitest';
import type { BodyField, MessageField, MessageSchemaMeta } from './types';
import { buildRealisticSampleBody, clearBodyValues, generateMinimalBody } from './bodySampleFill';

describe('bodySampleFill', () => {
  it('clearBodyValues returns an empty field list', () => {
    expect(clearBodyValues()).toEqual([]);
  });

  it('keeps minimal defaults for RequestEditor auto-seed behavior', () => {
    const fields: MessageField[] = [
      { name: 'name', path: 'name', number: 1, type: 'string', repeated: false, optional: true, message: false },
      { name: 'count', path: 'count', number: 2, type: 'int32', repeated: false, optional: true, message: false },
      { name: 'active', path: 'active', number: 3, type: 'bool', repeated: false, optional: true, message: false },
      { name: 'tags', path: 'tags', number: 4, type: 'string', repeated: true, optional: true, message: false },
    ];

    expect(generateMinimalBody(fields)).toEqual([
      { path: 'name', value: '' },
      { path: 'count', value: '0' },
      { path: 'active', value: 'false' },
      { path: 'tags', value: '[]' },
    ]);
  });

  it('builds realistic sample values from fields without schema', () => {
    const rng = vi.fn<() => number>().mockReturnValue(0.2);
    const fields: MessageField[] = [
      { name: 'email', path: 'user.email', number: 1, type: 'string', repeated: false, optional: true, message: false },
      { name: 'enabled', path: 'enabled', number: 2, type: 'bool', repeated: false, optional: true, message: false },
      { name: 'amount', path: 'amount', number: 3, type: 'double', repeated: false, optional: true, message: false },
      { name: 'status', path: 'status', number: 4, type: 'enum', repeated: false, optional: true, message: false, enum: true, enumValues: ['ACTIVE', 'PAUSED'] },
      { name: 'ids', path: 'ids', number: 5, type: 'int32', repeated: true, optional: true, message: false },
      { name: 'year', path: 'expirationDate.year', number: 6, type: 'int32', repeated: false, optional: true, message: false },
      { name: 'month', path: 'expirationDate.month', number: 7, type: 'int32', repeated: false, optional: true, message: false },
      { name: 'day', path: 'expirationDate.day', number: 8, type: 'int32', repeated: false, optional: true, message: false },
      { name: 'seconds', path: 'dueDate.seconds', number: 9, type: 'int64', repeated: false, optional: true, message: false },
    ];

    const out = buildRealisticSampleBody(fields, undefined, undefined, { rng });
    const outMap = new Map(out.map((f) => [f.path, String(f.value)]));
    expect(out.find((f) => f.path === 'user.email')?.value).toContain('@example.com');
    expect(out.find((f) => f.path === 'enabled')?.value).toMatch(/^(true|false)$/);
    expect(out.find((f) => f.path === 'amount')?.value).toMatch(/^-?\d+(\.\d+)?$/);
    expect(out.find((f) => f.path === 'status')?.value).toMatch(/^(ACTIVE|PAUSED)$/);
    expect(out.find((f) => f.path === 'ids[0]')?.value).toMatch(/^-?\d+$/);
    expect(Number(outMap.get('expirationDate.month'))).toBeGreaterThanOrEqual(1);
    expect(Number(outMap.get('expirationDate.month'))).toBeLessThanOrEqual(12);
    expect(Number(outMap.get('expirationDate.day'))).toBeGreaterThanOrEqual(1);
    expect(Number(outMap.get('expirationDate.day'))).toBeLessThanOrEqual(28);
    expect(Number(outMap.get('expirationDate.year'))).toBeGreaterThanOrEqual(new Date().getUTCFullYear());
    expect(Number(outMap.get('dueDate.seconds'))).toBeGreaterThanOrEqual(Math.floor(Date.now() / 1000));
  });

  it('covers oneof, map, repeated, nested message, and WKT using schema', () => {
    const schema: MessageSchemaMeta = {
      fqmn: 'test.CreateUserRequest',
      fields: [
        { name: 'name', jsonName: 'name', number: 1, kind: 'string', cardinality: 'optional', hasPresence: true },
        { name: 'created_at', jsonName: 'createdAt', number: 2, kind: 'message', cardinality: 'optional', hasPresence: true, messageFqmn: 'google.protobuf.Timestamp', wkt: { type: 'google.protobuf.Timestamp' } },
        { name: 'float_value', jsonName: 'floatValue', number: 8, kind: 'message', cardinality: 'optional', hasPresence: true, messageFqmn: 'google.protobuf.FloatValue', wkt: { type: 'google.protobuf.FloatValue' } },
        { name: 'tags', jsonName: 'tags', number: 3, kind: 'string', cardinality: 'repeated', hasPresence: false },
        { name: 'attributes', jsonName: 'attributes', number: 4, kind: 'message', cardinality: 'map', hasPresence: false, map: { keyKind: 'string', valueKind: 'string' } },
        { name: 'address', jsonName: 'address', number: 5, kind: 'message', cardinality: 'optional', hasPresence: true, messageFqmn: 'test.Address' },
        { name: 'email', jsonName: 'email', number: 6, kind: 'string', cardinality: 'optional', hasPresence: true, oneofIndex: 0 },
        { name: 'phone', jsonName: 'phone', number: 7, kind: 'string', cardinality: 'optional', hasPresence: true, oneofIndex: 0 },
      ],
      oneofs: [{ index: 0, name: 'contact', fields: ['email', 'phone'] }],
    };

    const nested: MessageSchemaMeta = {
      fqmn: 'test.Address',
      fields: [
        { name: 'street', jsonName: 'street', number: 1, kind: 'string', cardinality: 'optional', hasPresence: true },
      ],
      oneofs: [],
    };

    const fields: MessageField[] = [
      { name: 'name', path: 'name', number: 1, type: 'string', repeated: false, optional: true, message: false },
    ];
    const cache = new Map<string, MessageSchemaMeta>([['test.Address', nested]]);

    const out = buildRealisticSampleBody(fields, schema, cache, { rng: () => 0.4 });
    const outMap = new Map(out.map((f) => [f.path, String(f.value)]));

    expect(outMap.get('name')).toBeTruthy();
    expect(outMap.get('created_at')).toContain('T');
    expect(outMap.get('float_value')).toMatch(/^\d+\.\d{2}$/);
    expect(outMap.get('tags[0]')).toBeTruthy();
    expect(outMap.get('attributes.key_1')).toBeTruthy();
    expect(outMap.get('address')).toBe('{}');
    expect(outMap.get('address.street')).toBeTruthy();
    expect(outMap.has('email') || outMap.has('phone')).toBe(true);
    expect(!(outMap.has('email') && outMap.has('phone'))).toBe(true);
  });

  it('uses proto field names for body paths so they match the JSON skin editor', () => {
    const schema: MessageSchemaMeta = {
      fqmn: 'rpctest.EchoRequest',
      fields: [
        { name: 'message_id', jsonName: 'messageId', number: 1, kind: 'string', cardinality: 'optional', hasPresence: true },
        { name: 'payload', jsonName: 'payload', number: 2, kind: 'string', cardinality: 'optional', hasPresence: true },
        { name: 'correlation_id', jsonName: 'correlationId', number: 3, kind: 'string', cardinality: 'optional', hasPresence: true },
      ],
      oneofs: [],
    };

    const out = buildRealisticSampleBody([], schema, new Map(), { rng: () => 0.2 });
    const paths = out.map((f) => f.path);

    expect(paths).toContain('message_id');
    expect(paths).toContain('correlation_id');
    expect(paths).toContain('payload');
    expect(paths).not.toContain('messageId');
    expect(paths).not.toContain('correlationId');
  });

  it('keeps currently selected oneof arm when generating a new sample', () => {
    const schema: MessageSchemaMeta = {
      fqmn: 'test.Contact',
      fields: [
        { name: 'email', jsonName: 'email', number: 1, kind: 'string', cardinality: 'optional', hasPresence: true, oneofIndex: 0 },
        { name: 'phone', jsonName: 'phone', number: 2, kind: 'string', cardinality: 'optional', hasPresence: true, oneofIndex: 0 },
      ],
      oneofs: [{ index: 0, name: 'identity', fields: ['email', 'phone'] }],
    };

    const currentBody: BodyField[] = [{ path: 'phone', value: '+14155550123' }];
    const out = buildRealisticSampleBody([], schema, new Map(), { currentBody, rng: () => 0.7 });
    const paths = out.map((f) => f.path);

    expect(paths).toContain('phone');
    expect(paths).not.toContain('email');
  });

  it('stops descending when schema recursion cycles back to an ancestor', () => {
    const schema: MessageSchemaMeta = {
      fqmn: 'test.Node',
      fields: [
        { name: 'name', jsonName: 'name', number: 1, kind: 'string', cardinality: 'optional', hasPresence: true },
        { name: 'child', jsonName: 'child', number: 2, kind: 'message', cardinality: 'optional', hasPresence: true, messageFqmn: 'test.Node' },
      ],
      oneofs: [],
    };

    const out = buildRealisticSampleBody([], schema, new Map(), { rng: () => 0.5 });
    const outMap = new Map(out.map((f) => [f.path, String(f.value)]));

    expect(outMap.get('child')).toBe('{}');
    expect(outMap.has('child.child')).toBe(false);
    expect(out.length).toBeLessThanOrEqual(3);
  });
});
