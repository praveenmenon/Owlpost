import { describe, expect, it } from 'vitest';
import { parseProtoMethodsFromFiles } from './protoMethods';

const FOUR_TYPES = `
syntax = "proto3";
package echo;
service Echo {
  rpc UnaryEcho (EchoReq) returns (EchoRes);
  rpc ServerStreamEcho (EchoReq) returns (stream EchoRes);
  rpc ClientStreamEcho (stream EchoReq) returns (EchoRes);
  rpc BidiEcho (stream EchoReq) returns (stream EchoRes);
}
`;

describe('parseProtoMethodsFromFiles', () => {
  it('parses all four call types', () => {
    const { methods, someFilesUnparsed } = parseProtoMethodsFromFiles({
      'echo.proto': FOUR_TYPES,
    });
    expect(someFilesUnparsed).toBe(false);
    expect(methods.map((m) => [m.fullMethod, m.methodType])).toEqual([
      ['echo.Echo/UnaryEcho', 'UNARY'],
      ['echo.Echo/ServerStreamEcho', 'SERVER_STREAMING'],
      ['echo.Echo/ClientStreamEcho', 'CLIENT_STREAMING'],
      ['echo.Echo/BidiEcho', 'BIDI_STREAMING'],
    ]);
  });

  it('accepts a leading dot on message types', () => {
    const src = `
syntax = "proto3";
package pkg;
service S {
  rpc Ping (.pkg.Request) returns (.pkg.Response);
}
`;
    const { methods } = parseProtoMethodsFromFiles({ 's.proto': src });
    expect(methods.map((m) => [m.inputType, m.outputType])).toEqual([['.pkg.Request', '.pkg.Response']]);
  });

  it('ignores rpc inside comments', () => {
    const src = `
syntax = "proto3";
package demo;
service S {
  // rpc Commented (A) returns (B);
  /* rpc Blocked (A) returns (B); */
  rpc Real (A) returns (B);
}
`;
    const { methods } = parseProtoMethodsFromFiles({ 's.proto': src });
    expect(methods.map((m) => m.methodName)).toEqual(['Real']);
  });

  it('keeps same method name in two services separate', () => {
    const src = `
package p;
service A { rpc Go (X) returns (Y); }
service B { rpc Go (X) returns (Y); }
`;
    const { methods } = parseProtoMethodsFromFiles({ 'ab.proto': src });
    expect(methods.map((m) => m.fullMethod)).toEqual(['p.A/Go', 'p.B/Go']);
  });

  it('marks files with no services as unparsed', () => {
    const { methods, someFilesUnparsed } = parseProtoMethodsFromFiles({
      'empty.proto': 'syntax = "proto3"; package x; message M { string a = 1; }',
    });
    expect(methods).toEqual([]);
    expect(someFilesUnparsed).toBe(true);
  });

  it('parses demo UserService (five methods, all call types)', () => {
    const src = `
package demo.v1;
service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
  rpc StreamUsers(ListUsersRequest) returns (stream UserProfile);
  rpc BatchCreateUsers(stream CreateUserRequest) returns (BatchCreateUsersResponse);
  rpc WatchUser(stream WatchUserRequest) returns (stream WatchUserEvent);
}
`;
    const { methods } = parseProtoMethodsFromFiles({ 'demo.proto': src });
    expect(methods).toHaveLength(5);
    expect(methods.map((m) => m.methodType)).toEqual([
      'UNARY',
      'UNARY',
      'SERVER_STREAMING',
      'CLIENT_STREAMING',
      'BIDI_STREAMING',
    ]);
  });
});
