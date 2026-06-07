import { describe, expect, it } from 'vitest';
import { pickJsonResponseBody, tryParseJson } from './jsonResponseBody';

describe('tryParseJson', () => {
  it('parses JSON objects', () => {
    expect(tryParseJson('{"a":1}')).toEqual({ ok: true, data: { a: 1 } });
  });

  it('parses JSON primitives', () => {
    expect(tryParseJson('"hello"')).toEqual({ ok: true, data: 'hello' });
    expect(tryParseJson('42')).toEqual({ ok: true, data: 42 });
    expect(tryParseJson('true')).toEqual({ ok: true, data: true });
    expect(tryParseJson('null')).toEqual({ ok: true, data: null });
  });

  it('returns failure for invalid JSON', () => {
    expect(tryParseJson('not json')).toEqual({ ok: false });
  });
});

describe('pickJsonResponseBody', () => {
  it('prefers decoded over raw', () => {
    expect(pickJsonResponseBody('{"from":"decoded"}', '{"from":"raw"}')).toEqual({
      ok: true,
      data: { from: 'decoded' },
    });
  });

  it('falls back to raw when decoded is missing or invalid', () => {
    expect(pickJsonResponseBody(undefined, '"raw-only"')).toEqual({ ok: true, data: 'raw-only' });
  });
});
