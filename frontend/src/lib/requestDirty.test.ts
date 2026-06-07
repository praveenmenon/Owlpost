import { describe, expect, it } from 'vitest';
import type { RequestEditorSnapshot } from './requestDirty';
import { cloneSnapshot, hasNewRequestDraft, hasRequestChanges } from './requestDirty';

const baseSnapshot: RequestEditorSnapshot = {
  name: 'Untitled Request',
  method: 'GET',
  url: '',
  protoMessage: '',
  responseType: '',
  errorResponseType: '',
  headers: [],
  body: [],
  httpBodyMode: 'json',
  rawJsonBody: '',
  timeoutSeconds: 30,
};

describe('requestDirty helpers', () => {
  it('detects URL changes', () => {
    const current = cloneSnapshot(baseSnapshot);
    current.url = 'https://example.com/api';
    expect(hasRequestChanges(current, baseSnapshot, { nameIsAuto: true })).toBe(true);
  });

  it('detects header changes but ignores placeholder rows', () => {
    const withPlaceholder = cloneSnapshot(baseSnapshot);
    withPlaceholder.headers = [{ key: '', value: '' }];
    expect(hasRequestChanges(withPlaceholder, baseSnapshot, { nameIsAuto: true })).toBe(false);

    const withHeader = cloneSnapshot(baseSnapshot);
    withHeader.headers = [{ key: 'Authorization', value: 'Bearer a' }];
    expect(hasRequestChanges(withHeader, baseSnapshot, { nameIsAuto: true })).toBe(true);
  });

  it('detects method changes', () => {
    const current = cloneSnapshot(baseSnapshot);
    current.method = 'POST';
    expect(hasRequestChanges(current, baseSnapshot, { nameIsAuto: true })).toBe(true);
  });

  it('detects raw JSON changes even with same protobuf body', () => {
    const current = cloneSnapshot(baseSnapshot);
    current.body = [];
    current.rawJsonBody = '{"message":"hello"}';
    expect(hasRequestChanges(current, baseSnapshot, { nameIsAuto: true })).toBe(true);
  });

  it('detects body mode and timeout changes', () => {
    const current = cloneSnapshot(baseSnapshot);
    current.httpBodyMode = 'protobuf';
    current.timeoutSeconds = 60;
    expect(hasRequestChanges(current, baseSnapshot, { nameIsAuto: true })).toBe(true);
  });

  it('reports unchanged for cloned equivalent snapshots', () => {
    const current = cloneSnapshot(baseSnapshot);
    expect(hasRequestChanges(current, baseSnapshot, { nameIsAuto: true })).toBe(false);
  });

  it('detects new request drafts across request fields', () => {
    expect(hasNewRequestDraft(baseSnapshot, baseSnapshot, { nameIsAuto: true })).toBe(false);

    const withUrl = cloneSnapshot(baseSnapshot);
    withUrl.url = 'https://example.com';
    expect(hasNewRequestDraft(withUrl, baseSnapshot, { nameIsAuto: true })).toBe(true);

    const withHeaders = cloneSnapshot(baseSnapshot);
    withHeaders.headers = [{ key: 'X-Trace', value: '1' }];
    expect(hasNewRequestDraft(withHeaders, baseSnapshot, { nameIsAuto: true })).toBe(true);
  });
});
