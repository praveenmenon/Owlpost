import { describe, expect, it } from 'vitest';
import { fixtureClearId, redactFixtureExport } from './redact';

const jwt =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature';

describe('redactFixtureExport', () => {
  it('replaces auth headers with Bearer {{VAR}} and never keeps them', () => {
    const r = redactFixtureExport(
      '{}\n',
      [{ key: 'Authorization', value: 'Bearer canary-secret-token' }],
      [],
    );
    expect(r.metadata.Authorization).toBe('Bearer {{AUTHORIZATION}}');
    expect(r.clears.some((c) => c.where === 'header' && c.keepable)).toBe(false);
    expect(r.json).not.toContain('canary-secret-token');
    expect(JSON.stringify(r.metadata)).not.toContain('canary-secret-token');
  });

  it('keeps headers that are already placeholders', () => {
    const r = redactFixtureExport(
      '{}\n',
      [{ key: 'authorization', value: 'Bearer {{API_TOKEN}}' }],
      [],
    );
    expect(r.metadata.authorization).toBe('Bearer {{API_TOKEN}}');
    expect(r.clears).toEqual([]);
  });

  it('replaces a name-only body field and allows keeping it', () => {
    const json = '{\n  "password": "hunter2",\n  "amount": 3\n}\n';
    const r = redactFixtureExport(json, [], []);
    expect(r.json).toContain('"password": "{{PASSWORD}}"');
    expect(r.json).toContain('"amount": 3');
    const clear = r.clears.find((c) => c.key === 'password');
    expect(clear?.keepable).toBe(true);

    const kept = redactFixtureExport(json, [], [], new Set([fixtureClearId(clear!)]));
    expect(kept.json).toContain('"password": "hunter2"');
  });

  it('does not allow keeping a credential-shaped body value', () => {
    const json = `{\n  "note": "${jwt}"\n}\n`;
    const r = redactFixtureExport(json, [], []);
    expect(r.json).toContain('"note": "{{NOTE}}"');
    expect(r.clears.every((c) => !c.keepable)).toBe(true);
    expect(r.json).not.toContain(jwt);
  });

  it('replaces a literal that equals a known secret variable', () => {
    const json = '{\n  "user": "alice",\n  "token": "super-secret-value"\n}\n';
    const r = redactFixtureExport(
      json,
      [],
      [{ name: 'API_TOKEN', value: 'super-secret-value' }],
    );
    expect(r.json).toContain('"token": "{{API_TOKEN}}"');
    expect(r.json).toContain('"user": "alice"');
    expect(r.json).not.toContain('super-secret-value');
    expect(r.clears.find((c) => c.key === 'token')?.keepable).toBe(false);
  });

  it('replaces an array-element credential and does not leak the canary', () => {
    const r = redactFixtureExport(`{"items":["Bearer abc"]}\n`, [], []);
    expect(r.json).toBe('{"items":["Bearer {{VALUE}}"]}\n');
    expect(r.json).not.toContain('Bearer abc');
  });

  it('does not export a request URL', () => {
    const json = '{\n  "id": "user-123"\n}\n';
    const r = redactFixtureExport(
      json,
      [{ key: 'x-request-id', value: 'abc' }],
      [],
    );
    expect(JSON.stringify(r.metadata)).not.toMatch(/https?:\/\//);
    expect(r.json).not.toMatch(/https?:\/\//);
  });

  it('warns when a sensitive key is not a string', () => {
    const r = redactFixtureExport('{"password":1234}\n', [], []);
    expect(r.json).toContain('"password":1234');
    expect(r.warnings.some((w) => w.kind === 'unredactable-secret')).toBe(true);
  });
});
