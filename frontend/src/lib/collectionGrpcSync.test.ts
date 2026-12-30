import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Collection, Request, RPCMethod } from './types';
import {
  persistPrunedGrpcRequests,
  pruneStaleGrpcRequests,
  requestSelectionIdForRequest,
  resolveCollectionRequestSelection,
  shouldPersistPrunedGrpcRequests,
  syncCollectionGrpcAfterProtoChange,
} from './collectionGrpcSync';

const rpc = (fullMethod: string): Pick<RPCMethod, 'fullMethod'> => ({ fullMethod });

const grpcReq = (id: string, fullMethod: string, name = id): Pick<Request, 'id' | 'name' | 'grpcFullMethod'> => ({
  id,
  name,
  grpcFullMethod: fullMethod,
});

const httpReq = (id: string, name = id): Pick<Request, 'id' | 'name'> => ({ id, name });

describe('pruneStaleGrpcRequests', () => {
  it('keeps HTTP rows and compiled gRPC rows, drops imported demo stubs', () => {
    const requests = [
      grpcReq('c', 'demo.v1.UserService/CreateUser', 'CreateUser'),
      grpcReq('g', 'demo.v1.UserService/GetUser', 'GetUser'),
      httpReq('ping', 'Ping'),
      grpcReq('echo', 'rpctest.RpcTestService/UnaryEcho', 'UnaryEcho'),
    ];
    const { requests: next, removed } = pruneStaleGrpcRequests(requests, [
      rpc('rpctest.RpcTestService/UnaryEcho'),
      rpc('rpctest.RpcTestService/ResultDemo'),
    ]);
    expect(removed.map((r) => r.grpcFullMethod)).toEqual([
      'demo.v1.UserService/CreateUser',
      'demo.v1.UserService/GetUser',
    ]);
    expect(next.map((r) => r.id)).toEqual(['ping', 'echo']);
  });

  it('drops every gRPC stub when the compiled registry has no services', () => {
    const { requests, removed } = pruneStaleGrpcRequests(
      [grpcReq('c', 'demo.v1.UserService/CreateUser'), httpReq('h')],
      [],
    );
    expect(removed).toHaveLength(1);
    expect(requests.map((r) => r.id)).toEqual(['h']);
  });
});

describe('resolveCollectionRequestSelection', () => {
  it('keeps rpc:: selection until compiled methods have loaded', () => {
    expect(
      resolveCollectionRequestSelection({
        selectedRequest: 'rpc::demo.v1.UserService/CreateUser',
        requests: [grpcReq('c', 'demo.v1.UserService/CreateUser')],
        rpcMethods: undefined,
        rpcMethodsLoaded: false,
      }),
    ).toBe('rpc::demo.v1.UserService/CreateUser');
  });

  it('switches imported demo selection to compiled protoRoots methods', () => {
    const methods = [rpc('rpctest.RpcTestService/UnaryEcho'), rpc('rpctest.RpcTestService/ResultDemo')];
    const { requests } = pruneStaleGrpcRequests(
      [
        grpcReq('c', 'demo.v1.UserService/CreateUser', 'CreateUser'),
        grpcReq('g', 'demo.v1.UserService/GetUser', 'GetUser'),
        httpReq('ping', 'Ping'),
      ],
      methods,
    );
    expect(
      resolveCollectionRequestSelection({
        selectedRequest: 'rpc::demo.v1.UserService/CreateUser',
        requests,
        rpcMethods: methods,
        rpcMethodsLoaded: true,
      }),
    ).toBe('rpc::rpctest.RpcTestService/UnaryEcho');
  });

  it('does not prefer a stored grpcFullMethod stub over compiled methods', () => {
    expect(
      resolveCollectionRequestSelection({
        selectedRequest: 'rpc::demo.v1.UserService/CreateUser',
        requests: [grpcReq('c', 'demo.v1.UserService/CreateUser', 'CreateUser'), httpReq('ping')],
        rpcMethods: [rpc('rpctest.RpcTestService/UnaryEcho')],
        rpcMethodsLoaded: true,
      }),
    ).toBe('rpc::rpctest.RpcTestService/UnaryEcho');
  });

  it('keeps a compiled rpc:: selection', () => {
    expect(
      resolveCollectionRequestSelection({
        selectedRequest: 'rpc::rpctest.RpcTestService/ResultDemo',
        requests: [],
        rpcMethods: [rpc('rpctest.RpcTestService/UnaryEcho'), rpc('rpctest.RpcTestService/ResultDemo')],
        rpcMethodsLoaded: true,
      }),
    ).toBe('rpc::rpctest.RpcTestService/ResultDemo');
  });

  it('leaves an explicit empty selection empty', () => {
    expect(
      resolveCollectionRequestSelection({
        selectedRequest: null,
        requests: [httpReq('ping')],
        rpcMethods: [rpc('rpctest.RpcTestService/UnaryEcho')],
        rpcMethodsLoaded: true,
      }),
    ).toBeNull();
  });
});

describe('requestSelectionIdForRequest', () => {
  it('uses rpc:: for saved gRPC rows', () => {
    expect(requestSelectionIdForRequest({ id: 'c', grpcFullMethod: 'demo.v1.UserService/CreateUser' })).toBe(
      'rpc::demo.v1.UserService/CreateUser',
    );
    expect(requestSelectionIdForRequest({ id: 'h' })).toBe('h');
  });
});

vi.mock('./api', () => ({
  collectionsApi: { get: vi.fn() },
  collectionProtobufApi: { listRPCMethods: vi.fn() },
  requestsApi: { delete: vi.fn() },
}));

import { collectionsApi, collectionProtobufApi, requestsApi } from './api';

describe('shouldPersistPrunedGrpcRequests', () => {
  it('never prunes on registry close', () => {
    expect(
      shouldPersistPrunedGrpcRequests({
        trigger: 'registry-close',
        compiledMethods: [],
      }),
    ).toBe(false);
    expect(
      shouldPersistPrunedGrpcRequests({
        trigger: 'registry-close',
        compiledMethods: [rpc('rpctest.RpcTestService/UnaryEcho')],
        previousCompiledMethods: [rpc('demo.v1.UserService/CreateUser')],
      }),
    ).toBe(false);
  });

  it('never prunes when the compiled sidecar list is empty', () => {
    expect(
      shouldPersistPrunedGrpcRequests({
        trigger: 'proto-change',
        compiledMethods: [],
        previousCompiledMethods: [rpc('demo.v1.UserService/CreateUser')],
      }),
    ).toBe(false);
  });

  it('prunes after an actual proto change with compiled methods', () => {
    expect(
      shouldPersistPrunedGrpcRequests({
        trigger: 'proto-change',
        compiledMethods: [rpc('rpctest.RpcTestService/UnaryEcho')],
        previousCompiledMethods: [rpc('demo.v1.UserService/CreateUser')],
      }),
    ).toBe(true);
  });

  it('does not prune protos-updated when the sidecar list is unchanged', () => {
    const methods = [rpc('demo.v1.UserService/CreateUser')];
    expect(
      shouldPersistPrunedGrpcRequests({
        trigger: 'protos-updated',
        compiledMethods: methods,
        previousCompiledMethods: methods,
      }),
    ).toBe(false);
  });

  it('does not prune protos-updated when previousMethods is undefined (restart cache miss)', () => {
    expect(
      shouldPersistPrunedGrpcRequests({
        trigger: 'protos-updated',
        compiledMethods: [rpc('rpctest.RpcTestService/UnaryEcho')],
      }),
    ).toBe(false);
  });

  it('prunes on collection-load when compiled methods are non-empty, even without previousMethods', () => {
    expect(
      shouldPersistPrunedGrpcRequests({
        trigger: 'collection-load',
        compiledMethods: [rpc('rpctest.RpcTestService/UnaryEcho')],
      }),
    ).toBe(true);
  });

  it('does not prune on collection-load when the compile is empty', () => {
    expect(
      shouldPersistPrunedGrpcRequests({
        trigger: 'collection-load',
        compiledMethods: [],
      }),
    ).toBe(false);
  });
});

describe('syncCollectionGrpcAfterProtoChange', () => {
  beforeEach(() => {
    vi.mocked(requestsApi.delete).mockReset();
    vi.mocked(collectionsApi.get).mockReset();
    vi.mocked(collectionProtobufApi.listRPCMethods).mockReset();
  });

  it('open+close registry without proto change does not delete imported requests', async () => {
    const collection = {
      id: 'col-imported',
      requests: [
        { id: 'c', name: 'CreateUser', grpcFullMethod: 'demo.v1.UserService/CreateUser' },
        { id: 'g', name: 'GetUser', grpcFullMethod: 'demo.v1.UserService/GetUser' },
        { id: 'ping', name: 'Ping' },
      ],
    } as Collection;
    vi.mocked(collectionProtobufApi.listRPCMethods).mockResolvedValue([]);
    vi.mocked(collectionsApi.get).mockResolvedValue(collection);
    vi.mocked(requestsApi.delete).mockResolvedValue(undefined);

    const result = await syncCollectionGrpcAfterProtoChange('col-imported', { trigger: 'registry-close' });
    expect(result).toEqual([]);
    expect(requestsApi.delete).not.toHaveBeenCalled();
    expect(collectionsApi.get).not.toHaveBeenCalled();
  });

  it('does not delete imported requests when compile is still empty after a proto-change attempt', async () => {
    vi.mocked(collectionProtobufApi.listRPCMethods).mockResolvedValue([]);
    vi.mocked(requestsApi.delete).mockResolvedValue(undefined);
    await syncCollectionGrpcAfterProtoChange('col-imported', { trigger: 'proto-change' });
    expect(requestsApi.delete).not.toHaveBeenCalled();
  });

  it('restart/select with rpctest compile removes imported demo stubs', async () => {
    const methods: Pick<RPCMethod, 'fullMethod'>[] = [
      rpc('rpctest.RpcTestService/UnaryEcho'),
      rpc('rpctest.RpcTestService/ResultDemo'),
    ];
    const collection = {
      id: 'col-imported',
      requests: [
        { id: 'c', name: 'CreateUser', grpcFullMethod: 'demo.v1.UserService/CreateUser' },
        { id: 'g', name: 'GetUser', grpcFullMethod: 'demo.v1.UserService/GetUser' },
        { id: 'ping', name: 'Ping' },
      ],
    } as Collection;
    vi.mocked(collectionProtobufApi.listRPCMethods).mockResolvedValue(methods as RPCMethod[]);
    vi.mocked(collectionsApi.get).mockResolvedValue(collection);
    vi.mocked(requestsApi.delete).mockResolvedValue(undefined);

    const result = await syncCollectionGrpcAfterProtoChange('col-imported', { trigger: 'collection-load' });
    expect(result).toEqual(methods);
    expect(requestsApi.delete).toHaveBeenCalledTimes(2);
    expect(requestsApi.delete).toHaveBeenCalledWith('col-imported', 'c');
    expect(requestsApi.delete).toHaveBeenCalledWith('col-imported', 'g');
  });

  it('does not delete imported requests on collection-load when compile is empty', async () => {
    vi.mocked(collectionProtobufApi.listRPCMethods).mockResolvedValue([]);
    vi.mocked(requestsApi.delete).mockResolvedValue(undefined);
    await syncCollectionGrpcAfterProtoChange('col-imported', { trigger: 'collection-load' });
    expect(requestsApi.delete).not.toHaveBeenCalled();
    expect(collectionsApi.get).not.toHaveBeenCalled();
  });

  it('deletes imported demo stubs after protoRoots compile new services', async () => {
    const methods: Pick<RPCMethod, 'fullMethod'>[] = [
      rpc('rpctest.RpcTestService/UnaryEcho'),
      rpc('rpctest.RpcTestService/ResultDemo'),
    ];
    const collection = {
      id: 'col-imported',
      requests: [
        { id: 'c', name: 'CreateUser', grpcFullMethod: 'demo.v1.UserService/CreateUser' },
        { id: 'ping', name: 'Ping' },
      ],
    } as Collection;
    vi.mocked(collectionProtobufApi.listRPCMethods).mockResolvedValue(methods as RPCMethod[]);
    vi.mocked(collectionsApi.get).mockResolvedValue(collection);
    vi.mocked(requestsApi.delete).mockResolvedValue(undefined);

    const result = await syncCollectionGrpcAfterProtoChange('col-imported');
    expect(result).toEqual(methods);
    expect(requestsApi.delete).toHaveBeenCalledTimes(1);
    expect(requestsApi.delete).toHaveBeenCalledWith('col-imported', 'c');
  });

  it('persistPrunedGrpcRequests is a no-op when every stub still compiles', async () => {
    vi.mocked(requestsApi.delete).mockResolvedValue(undefined);
    const { removed } = await persistPrunedGrpcRequests(
      {
        id: 'col',
        requests: [{ id: 'e', grpcFullMethod: 'rpctest.RpcTestService/UnaryEcho' } as Request],
      },
      [rpc('rpctest.RpcTestService/UnaryEcho')],
    );
    expect(removed).toEqual([]);
    expect(requestsApi.delete).not.toHaveBeenCalled();
  });
});
