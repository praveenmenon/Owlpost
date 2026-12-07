import { describe, expect, it } from 'vitest';
import { redactHeaders, redactRawJsonBody, redactRequest, redactUrlQuery, redactVariables } from './redact';

describe('redactHeaders', () => {
  it('keeps Bearer {{token}} and clears Basic literal with no keep', () => {
    const r = redactHeaders(
      [
        { key: 'Authorization', value: 'Bearer {{token}}' },
        { key: 'Authorization', value: 'Basic abc' },
        { key: 'Accept', value: 'application/json' },
      ],
      'req',
    );
    expect(r.value[0].value).toBe('Bearer {{token}}');
    expect(r.value[1].value).toBe('');
    expect(r.value[2].value).toBe('application/json');
    expect(r.clears.some((c) => c.key === 'Authorization' && c.keepable === false)).toBe(true);
  });
});

describe('redactUrlQuery', () => {
  it('clears api_key in place without re-encoding placeholders', () => {
    const input = '{{baseUrl}}/x?api_key=abc&page={{p}}';
    const r = redactUrlQuery(input, 'req');
    expect(r.value).toBe('{{baseUrl}}/x?api_key=&page={{p}}');
  });

  it('classifies percent-encoded query names and values without rewriting them', () => {
    const input = 'https://x/y?api%5Fkey=secret&note=Bearer%20abc';
    const r = redactUrlQuery(input, 'req');
    expect(r.value).toBe('https://x/y?api%5Fkey=&note=');
  });
});

describe('redactRawJsonBody', () => {
  it('clears password in place and leaves unquoted placeholders', () => {
    const input = '{"password": "hunter2", "amount": {{amount}}}';
    const r = redactRawJsonBody(input, 'req');
    expect(r.value).toBe('{"password": "", "amount": {{amount}}}');
  });

  it('clears a secret whose value equals its key without dropping the key', () => {
    const r = redactRawJsonBody('{"password":"password"}', 'req');
    expect(r.value).toBe('{"password":""}');
  });

  it('warns when a sensitive key has a non-string value', () => {
    const r = redactRawJsonBody('{"password":1234}', 'req');
    expect(r.value).toBe('{"password":1234}');
    expect(r.warnings.some((w) => w.kind === 'unredactable-secret')).toBe(true);
  });

  it('warns on a nested non-string secret', () => {
    const r = redactRawJsonBody('{"user":{"password":1234},"items":[{"token":true}]}', 'req');
    expect(r.value).toContain('"password":1234');
    expect(r.warnings.filter((w) => w.kind === 'unredactable-secret').map((w) => w.message)).toEqual([
      'Cannot share: req has a non-string secret "password" that cannot be cleared without rewriting the JSON.',
      'Cannot share: req has a non-string secret "token" that cannot be cleared without rewriting the JSON.',
    ]);
  });

  it('clears a credential stored as an array element', () => {
    const r = redactRawJsonBody('{"items":["Bearer abc"]}', 'req');
    expect(r.value).toBe('{"items":[""]}');
  });

  it('does not offer Keep for a request field clear', () => {
    const r = redactRequest(
      { name: 'R', method: 'GET', url: 'https://x', headers: [{ key: 'X-Token', value: 'abc' }] },
    );
    expect(r.clears.some((c) => c.keepable)).toBe(false);
    expect(r.value.headers?.[0].value).toBe('');
  });

  it('does not treat a secret name inside a string value as a key', () => {
    const r = redactRawJsonBody('{"bio":"he said \\"password\\": 1"}', 'req');
    expect(r.warnings.filter((w) => w.kind === 'unredactable-secret')).toEqual([]);
  });

  it('clears JWT under any key', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature';
    const input = `{"note": "${jwt}"}`;
    const r = redactRawJsonBody(input, 'req');
    expect(r.value).toBe('{"note": ""}');
  });
});

describe('redactVariables', () => {
  it('keeps name-only match when Keep value and marks not secret', () => {
    const r = redactVariables(
      { accessToken: 'abc', baseUrl: 'https://x' },
      [],
      undefined,
      'env:dev',
      { keepKeys: new Set(['accessToken']) },
    );
    expect(r.value.variables.accessToken).toBe('abc');
    expect(r.value.variableMeta.accessToken?.isSecret).toBe(false);
    expect(r.value.secretKeys).not.toContain('accessToken');
  });

  it('does not let Keep override an explicit secret of the same name', () => {
    const r = redactVariables(
      { accessToken: 'opaque-token' },
      ['accessToken'],
      { accessToken: { isSecret: true } },
      'env:prod',
      { keepKeys: new Set(['accessToken']) },
    );
    expect(r.value.variables.accessToken).toBe('');
    expect(r.value.variableMeta.accessToken?.isSecret).toBe(true);
    expect(r.value.secretKeys).toContain('accessToken');
  });

  it('still clears JWT on kept key', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature';
    const r = redactVariables({ foo: jwt }, [], undefined, 'env', {
      keepKeys: new Set(['foo']),
    });
    expect(r.value.variables.foo).toBe('');
  });
});

describe('redactRequest', () => {
  it('omits lastResponse fields via serialize path — request redaction clears secrets', () => {
    const r = redactRequest({
      name: 'Get',
      method: 'GET',
      url: 'https://api.example.com?access_token=x',
      headers: [{ key: 'X-Api-Key', value: 'secret' }],
    });
    expect(r.value.url).toContain('access_token=');
    expect(r.value.url).not.toContain('access_token=x');
    expect(r.value.headers?.[0].value).toBe('');
  });
});
