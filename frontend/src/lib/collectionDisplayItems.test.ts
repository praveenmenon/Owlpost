import { describe, expect, it } from 'vitest';
import {
  buildCollectionDisplayItems,
  findSavedGrpcRequest,
  isSourceProtoExported,
  summarizeDisplayItems,
} from './collectionDisplayItems';
import type { Collection, RPCMethod } from './types';

const rpc = (partial: Partial<RPCMethod> & Pick<RPCMethod, 'methodName' | 'fullMethod' | 'sourceProto'>): RPCMethod => ({
  serviceName: 'Svc',
  inputType: 'In',
  outputType: 'Out',
  isClientStream: false,
  isServerStream: false,
  methodType: 'UNARY',
  ...partial,
});

describe('buildCollectionDisplayItems', () => {
  it('lists RPC methods first then plain HTTP, excluding grpcFullMethod rows', () => {
    const collection = {
      requests: [
        { id: '1', name: 'UnaryEcho', method: 'POST', url: '', grpcFullMethod: 'demo.Echo/UnaryEcho' },
        { id: '2', name: 'Create User', method: 'POST', url: '/users' },
        { id: '3', name: 'Get User', method: 'GET', url: '/users/1' },
      ],
    } as Collection;
    const methods = [
      rpc({ methodName: 'UnaryEcho', fullMethod: 'demo.Echo/UnaryEcho', sourceProto: 'echo.proto' }),
      rpc({ methodName: 'ServerStreamEcho', fullMethod: 'demo.Echo/ServerStreamEcho', sourceProto: 'echo.proto' }),
    ];
    const items = buildCollectionDisplayItems(collection, methods);
    expect(items.map((i) => (i.kind === 'rpc' ? i.rpc.methodName : i.request.name))).toEqual([
      'UnaryEcho',
      'ServerStreamEcho',
      'Create User',
      'Get User',
    ]);
    expect(findSavedGrpcRequest(collection, 'demo.Echo/UnaryEcho')?.id).toBe('1');
    expect(summarizeDisplayItems(items)).toEqual({ grpcCount: 2, httpCount: 2 });
  });
});

describe('isSourceProtoExported', () => {
  it('matches exact path or basename among exported protos', () => {
    expect(isSourceProtoExported('demo.proto', ['demo.proto'])).toBe(true);
    expect(isSourceProtoExported('demo.proto', ['protos/demo.proto'])).toBe(true);
    expect(isSourceProtoExported('folder/echo.proto', ['echo.proto'])).toBe(true);
    expect(isSourceProtoExported('only-in-roots.proto', ['demo.proto', 'common.proto'])).toBe(false);
  });
});
