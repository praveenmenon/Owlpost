import { describe, expect, it } from 'vitest';
import { ApiError } from './apiError';
import {
  isUnknownCompiledMessageFailure,
  messageFieldsPanelState,
  remapUnknownCompiledMessageError,
  unknownCompiledMessageDetail,
  unknownCompiledMessageError,
} from './messageFieldsState';

describe('messageFieldsPanelState', () => {
  it('shows loading only while isLoading is true', () => {
    const loading = messageFieldsPanelState({
      protoMessage: 'demo.v1.CreateUserRequest',
      isLoading: true,
      fieldCount: 0,
      error: null,
    });
    expect(loading).toEqual({ kind: 'loading', label: 'Loading message fields...' });
  });

  it('does not keep a loading label after a failed/unresolved empty field fetch', () => {
    const state = messageFieldsPanelState({
      protoMessage: 'demo.v1.CreateUserRequest',
      isLoading: false,
      fieldCount: 0,
      error: null,
      fieldsResolved: false,
      collectionName: 'local collection 1 (imported)',
    });
    expect(state.kind).not.toBe('loading');
    expect(state.kind).toBe('missing');
    if (state.kind !== 'missing') return;
    expect(state.title).toContain('demo.v1.CreateUserRequest');
    expect(state.detail).toContain('local collection 1 (imported)');
    expect(state.detail).toMatch(/not in the compiled protos/i);
    expect(state.detail).not.toMatch(/Loading message fields/i);
  });

  it('treats a successful zero-field message as the editor, not a missing type', () => {
    const state = messageFieldsPanelState({
      protoMessage: 'google.protobuf.Empty',
      isLoading: false,
      fieldCount: 0,
      error: null,
      fieldsResolved: true,
    });
    expect(state.kind).toBe('editor');
    expect(state.kind).not.toBe('missing');
    expect(state.kind).not.toBe('loading');
  });

  it('does not keep a loading label after getMessageFields throws', () => {
    const state = messageFieldsPanelState({
      protoMessage: 'demo.v1.CreateUserRequest',
      isLoading: false,
      fieldCount: 0,
      error: 'Message type "demo.v1.CreateUserRequest" is not in the compiled protos for collection abc.',
    });
    expect(state.kind).toBe('error');
    if (state.kind !== 'error') return;
    expect(state.detail).toContain('demo.v1.CreateUserRequest');
    expect(state.detail).not.toMatch(/Loading message fields/i);
  });

  it('renders the editor when fields loaded', () => {
    expect(
      messageFieldsPanelState({
        protoMessage: 'rpctest.EchoRequest',
        isLoading: false,
        fieldCount: 3,
        error: null,
      }).kind,
    ).toBe('editor');
  });
});

describe('unknown compiled message errors', () => {
  it('names the FQN and collection id', () => {
    const err = unknownCompiledMessageError('demo.v1.CreateUserRequest', 'col-imported');
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(404);
    expect(err.message).toContain('demo.v1.CreateUserRequest');
    expect(err.message).toContain('col-imported');
    expect(err.message).toMatch(/not in the compiled protos/i);
  });

  it('prefers the collection name over a UUID collection id', () => {
    const err = unknownCompiledMessageError(
      'demo.v1.CreateUserRequest',
      '85b07612-c1ff-4395-a9db-9c73d47f81df',
      'local collection 1 (imported)',
    );
    expect(err.message).toContain('local collection 1 (imported)');
    expect(err.message).not.toContain('85b07612-c1ff-4395-a9db-9c73d47f81df');
  });

  it('remaps sidecar 404 / message not found', () => {
    expect(() =>
      remapUnknownCompiledMessageError(
        new ApiError(404, 'message not found: demo.v1.CreateUserRequest'),
        'demo.v1.CreateUserRequest',
        'col-1',
      ),
    ).toThrow(/demo\.v1\.CreateUserRequest[\s\S]*col-1/);
    expect(() =>
      remapUnknownCompiledMessageError(
        new ApiError(404, 'message not found: demo.v1.CreateUserRequest'),
        'demo.v1.CreateUserRequest',
        '85b07612-c1ff-4395-a9db-9c73d47f81df',
        'local collection 1 (imported)',
      ),
    ).toThrow(/local collection 1 \(imported\)/);
    expect(isUnknownCompiledMessageFailure(new ApiError(404, 'message not found: x'))).toBe(true);
  });

  it('does not remap unrelated failures', () => {
    expect(() =>
      remapUnknownCompiledMessageError(new ApiError(503, 'Local sidecar is not running'), 'demo.v1.X', 'col-1'),
    ).toThrow('Local sidecar is not running');
  });

  it('includes collection name in the empty-state detail', () => {
    const detail = unknownCompiledMessageDetail(
      'demo.v1.CreateUserRequest',
      'local collection 1 (imported)',
    );
    expect(detail).toContain('demo.v1.CreateUserRequest');
    expect(detail).toContain('local collection 1 (imported)');
    expect(detail).toMatch(/Open Proto Folder|Protobuf Registry/);
  });
});
