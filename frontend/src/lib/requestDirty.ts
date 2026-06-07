import type { BodyField, HeaderKV, HttpBodyMode } from './types';

export interface RequestEditorSnapshot {
  name: string;
  method: string;
  url: string;
  protoMessage: string;
  responseType: string;
  errorResponseType: string;
  headers: HeaderKV[];
  body: BodyField[];
  httpBodyMode: HttpBodyMode;
  rawJsonBody: string;
  timeoutSeconds: number;
}

export function cloneHeaders(headers: HeaderKV[]): HeaderKV[] {
  return (headers || []).map((h) => ({ key: h?.key ?? '', value: h?.value ?? '' }));
}

export function cloneBody(body: BodyField[]): BodyField[] {
  return (body || []).map((b) => ({ path: b?.path ?? '', value: b?.value }));
}

export function cloneSnapshot(snapshot: RequestEditorSnapshot): RequestEditorSnapshot {
  return {
    ...snapshot,
    headers: cloneHeaders(snapshot.headers),
    body: cloneBody(snapshot.body),
  };
}

export function snapshotFromEditorState(state: RequestEditorSnapshot): RequestEditorSnapshot {
  return cloneSnapshot(state);
}

export function headersEqual(a: HeaderKV[], b: HeaderKV[]): boolean {
  const normalize = (items: HeaderKV[]) =>
    items
      .filter((h) => h && typeof h.key === 'string')
      .filter((h) => h.key.trim() || String(h.value ?? '').trim())
      .map((h) => ({ key: h.key.trim(), value: String(h.value ?? '') }))
      .sort((x, y) => x.key.localeCompare(y.key));

  const aa = normalize(a || []);
  const bb = normalize(b || []);
  if (aa.length !== bb.length) return false;
  for (let i = 0; i < aa.length; i++) {
    if (aa[i].key !== bb[i].key || aa[i].value !== bb[i].value) {
      return false;
    }
  }
  return true;
}

export function bodyEqual(a: BodyField[], b: BodyField[]): boolean {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const na = [...a].sort((x, y) => (x.path || '').localeCompare(y.path || ''));
  const nb = [...b].sort((x, y) => (x.path || '').localeCompare(y.path || ''));
  for (let i = 0; i < na.length; i++) {
    if ((na[i].path || '') !== (nb[i].path || '') || JSON.stringify(na[i].value) !== JSON.stringify(nb[i].value)) {
      return false;
    }
  }
  return true;
}

export function hasRequestChanges(
  current: RequestEditorSnapshot,
  baseline: RequestEditorSnapshot,
  opts: { nameIsAuto: boolean }
): boolean {
  const hasManualNameChange = !opts.nameIsAuto && current.name.trim() !== baseline.name.trim();
  return (
    current.method !== baseline.method ||
    current.url !== baseline.url ||
    current.protoMessage !== baseline.protoMessage ||
    current.responseType !== baseline.responseType ||
    current.errorResponseType !== baseline.errorResponseType ||
    !headersEqual(current.headers, baseline.headers) ||
    !bodyEqual(current.body, baseline.body) ||
    current.httpBodyMode !== baseline.httpBodyMode ||
    current.rawJsonBody !== baseline.rawJsonBody ||
    current.timeoutSeconds !== baseline.timeoutSeconds ||
    hasManualNameChange
  );
}

export function hasNewRequestDraft(
  current: RequestEditorSnapshot,
  baseline: RequestEditorSnapshot,
  opts: { nameIsAuto: boolean }
): boolean {
  const hasManualName = !opts.nameIsAuto && current.name.trim() !== baseline.name.trim();
  const hasHeaders = current.headers.some((h) => h.key.trim() || String(h.value ?? '').trim());
  const hasBody = current.body.length > 0;
  return (
    current.url.trim() !== '' ||
    current.method !== baseline.method ||
    current.protoMessage.trim() !== baseline.protoMessage.trim() ||
    current.responseType.trim() !== baseline.responseType.trim() ||
    current.errorResponseType.trim() !== baseline.errorResponseType.trim() ||
    current.httpBodyMode !== baseline.httpBodyMode ||
    current.rawJsonBody.trim() !== '' ||
    current.timeoutSeconds !== baseline.timeoutSeconds ||
    hasHeaders ||
    hasBody ||
    hasManualName
  );
}
