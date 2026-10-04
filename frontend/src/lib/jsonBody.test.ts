import { describe, expect, it } from 'vitest';
import { bodyFieldsToJson, hasSavedProtobufConfiguration, jsonErrorRange, jsonToBodyFields, minifyJson, resolveHttpBodyMode, validateJsonString } from './jsonBody';

describe('jsonBody helpers', () => {
  it('validates JSON strings', () => {
    expect(validateJsonString('{"a":1}').ok).toBe(true);
    const bad = validateJsonString('{"a":');
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.from).toBeGreaterThanOrEqual(0);
      expect(bad.to).toBeGreaterThan(bad.from);
    }
  });

  it('narrows JSON error range to parse location', () => {
    const text = '{\n  [\n  ]\n}';
    let message = '';
    try {
      JSON.parse(text);
    } catch (err) {
      message = err instanceof Error ? err.message : '';
    }
    expect(message).toMatch(/line \d+ column \d+|at position \d+/i);
    const { from, to } = jsonErrorRange(text, message);
    expect(from).toBeLessThan(to);
    expect(to - from).toBeLessThan(text.length);
    const snippet = text.slice(from, to);
    expect(snippet.trim()).toBe('[');
  });

  it('accepts variable placeholders when enabled', () => {
    expect(validateJsonString('{{base_url}}', { allowVariables: true }).ok).toBe(true);
    expect(validateJsonString('{{}}', { allowVariables: true }).ok).toBe(true);
    expect(validateJsonString('[1, {{item_id}}, 3]', { allowVariables: true }).ok).toBe(true);
    expect(validateJsonString('{"url": "{{base_url}}/api"}', { allowVariables: true }).ok).toBe(true);
    expect(validateJsonString('{ {{base_url}}: "value" }', { allowVariables: true }).ok).toBe(true);
  });

  it('rejects malformed placeholders before JSON parse', () => {
    const malformed = validateJsonString('{{bad!}}', { allowVariables: true });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.error).toMatch(/Invalid variable name|placeholder/i);
      expect(malformed.to).toBeGreaterThan(malformed.from);
    }
  });

  it('accepts minified nested JSON (closing braces are not placeholders)', () => {
    const minified = '{"message":"hello","meta":{"env":"dev"}}';
    expect(validateJsonString(minified, { allowVariables: true }).ok).toBe(true);
    expect(minifyJson('{\n  "message": "hello",\n  "meta": { "env": "dev" }\n}')).toBe(minified);
  });

  it('converts body fields to pretty JSON', () => {
    const json = bodyFieldsToJson([
      { path: 'user.name', value: 'alice' },
      { path: 'user.enabled', value: true },
    ]);
    expect(json).toContain('"user"');
    expect(json).toContain('"alice"');
  });

  it('converts JSON object to body fields', () => {
    const fields = jsonToBodyFields('{"user":{"name":"alice"},"active":true}');
    expect(fields).toEqual(
      expect.arrayContaining([
        { path: 'user.name', value: 'alice' },
        { path: 'active', value: true },
      ])
    );
  });

  it('minifies JSON', () => {
    expect(minifyJson('{\n  "a": 1\n}')).toBe('{"a":1}');
  });

  it('keeps legacy protobuf HTTP requests in protobuf mode', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: null,
      storedMode: null,
      protoMessage: 'pkg.PaymentMethodRequest',
      rawJsonBody: '',
    })).toBe('protobuf');
  });

  it('uses explicit saved mode when present', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: 'json',
      storedMode: 'protobuf',
      protoMessage: 'pkg.Any',
      rawJsonBody: '',
    })).toBe('json');
  });

  it('defaults new HTTP drafts to json', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: null,
      storedMode: null,
      protoMessage: '',
      rawJsonBody: '',
      defaultMode: 'json',
    })).toBe('json');
  });

  it('prefers explicit saved mode over stored local mode', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: 'protobuf',
      storedMode: 'json',
      protoMessage: 'pkg.Any',
      rawJsonBody: '{"a":1}',
      defaultMode: 'json',
    })).toBe('protobuf');
  });

  it('infers none for saved HTTP rows with only response types', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: null,
      storedMode: null,
      protoMessage: '',
      responseType: 'pkg.GetPaymentMethodResponse',
      errorResponseType: 'common.ErrorResponse',
      rawJsonBody: '',
    })).toBe('none');
  });

  it('restores per-request body tab from stored local mode when server has no body signals', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: null,
      storedMode: 'protobuf',
      protoMessage: '',
      responseType: 'pkg.GetPaymentMethodResponse',
      errorResponseType: 'common.ErrorResponse',
      rawJsonBody: '',
    })).toBe('protobuf');
  });

  it('restores none tab from stored local mode over response-type defaults', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: null,
      storedMode: 'none',
      protoMessage: '',
      responseType: 'pkg.GetPaymentMethodResponse',
      rawJsonBody: '',
    })).toBe('none');
  });

  it('infers none when a saved request has no body signals', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: null,
      storedMode: null,
      protoMessage: '',
      rawJsonBody: '',
      body: [],
    })).toBe('none');
  });

  it('infers json when saved rawJsonBody exists', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: null,
      storedMode: null,
      protoMessage: '',
      rawJsonBody: '{"x":1}',
      body: [],
    })).toBe('json');
  });

  it('infers protobuf when saved protoMessage exists', () => {
    expect(resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: null,
      storedMode: null,
      protoMessage: 'pkg.PaymentMethodRequest',
      rawJsonBody: '',
      body: [],
    })).toBe('protobuf');
  });

  it('detects saved protobuf configuration from response types', () => {
    expect(hasSavedProtobufConfiguration({
      httpBodyMode: null,
      protoMessage: '',
      responseType: 'pkg.GetPaymentMethodResponse',
      errorResponseType: 'common.ErrorResponse',
    })).toBe(true);
  });
});
