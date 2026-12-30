import { ApiError } from './apiError';

export type MessageFieldsPanelState =
  | { kind: 'loading'; label: string }
  | { kind: 'editor' }
  | { kind: 'error'; title: string; detail: string }
  | { kind: 'missing'; title: string; detail: string }
  | { kind: 'empty'; label: string };

function compiledProtoScope(
  collectionName?: string | null,
  collectionId?: string | null,
  fallback = 'this collection',
): string {
  const named = collectionName?.trim();
  if (named) return `"${named}"`;
  const id = collectionId?.trim();
  if (id) return `collection ${id}`;
  return fallback;
}

export function unknownCompiledMessageDetail(
  fqn: string,
  collectionName?: string | null,
  collectionId?: string | null,
): string {
  const trimmed = fqn.trim();
  const scope = compiledProtoScope(collectionName, collectionId, 'this collection');
  return `${trimmed ? `"${trimmed}"` : 'This message type'} is not in the compiled protos for ${scope}. Choose an RPC from the collection's compiled services, or load the proto that defines it via File → Open Proto Folder or Protobuf Registry.`;
}

export function unknownCompiledMessageError(
  fqn: string,
  collectionId?: string | null,
  collectionName?: string | null,
): ApiError {
  const scope = compiledProtoScope(collectionName, collectionId, 'the compiled protobuf registry');
  return new ApiError(
    404,
    `Message type "${fqn}" is not in the compiled protos for ${scope}.`,
  );
}

export function isUnknownCompiledMessageFailure(err: unknown): boolean {
  const status = err instanceof ApiError ? err.status : 0;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    status === 404 ||
    /message not found/i.test(msg) ||
    /message schema not found/i.test(msg) ||
    /not in the compiled proto/i.test(msg)
  );
}

export function remapUnknownCompiledMessageError(
  err: unknown,
  fqn: string,
  collectionId?: string | null,
  collectionName?: string | null,
): never {
  if (isUnknownCompiledMessageFailure(err)) {
    throw unknownCompiledMessageError(fqn, collectionId, collectionName);
  }
  throw err;
}

/** Body-panel state after getMessageFields settles. Never stays on loading when isLoading is false. */
export function messageFieldsPanelState(input: {
  protoMessage: string;
  isLoading: boolean;
  fieldCount: number;
  error: string | null;
  /** True only after getMessageFields succeeded (including zero-field messages). */
  fieldsResolved?: boolean;
  collectionName?: string | null;
  collectionId?: string | null;
}): MessageFieldsPanelState {
  const fqn = (input.protoMessage || '').trim();
  if (fqn && input.isLoading) {
    return { kind: 'loading', label: 'Loading message fields...' };
  }
  if (input.fieldsResolved) {
    return { kind: 'editor' };
  }
  if (input.fieldCount > 0) {
    return { kind: 'editor' };
  }
  if (input.error) {
    return { kind: 'error', title: 'Could not load message fields', detail: input.error };
  }
  if (fqn) {
    return {
      kind: 'missing',
      title: `"${fqn}" is not in the compiled protos`,
      detail: unknownCompiledMessageDetail(fqn, input.collectionName, input.collectionId),
    };
  }
  return { kind: 'empty', label: 'No message type selected or fields not loaded.' };
}
