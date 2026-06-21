import { describe, expect, it } from 'vitest';
import {
  isBodyWithoutUserValues,
  sampleCreateUserRequestBody,
  sampleDemoGrpcBody,
  sampleGetUserRequestBody,
} from './sampleDemoBody';

describe('sampleDemoBody', () => {
  it('CreateUser sample matches mock defaults', () => {
    const body = sampleCreateUserRequestBody(1_700_000_000);
    const byPath = Object.fromEntries(body.map((f) => [f.path, f.value]));
    expect(byPath['user.id']).toBe('user-123');
    expect(byPath['user.first_name']).toBe('John');
    expect(byPath['user.last_name']).toBe('Doe');
    expect(byPath['user.email']).toBe('john@example.com');
  });

  it('GetUser sample includes lookup id', () => {
    expect(sampleGetUserRequestBody()).toEqual([{ path: 'user_id', value: 'user-123' }]);
  });

  it('sampleDemoGrpcBody maps full methods', () => {
    expect(sampleDemoGrpcBody('demo.v1.UserService/CreateUser').length).toBeGreaterThan(10);
    expect(sampleDemoGrpcBody('demo.v1.UserService/GetUser')).toHaveLength(1);
    expect(sampleDemoGrpcBody('demo.v1.UserService/StreamUsers').length).toBeGreaterThan(2);
    expect(sampleDemoGrpcBody('demo.v1.UserService/BatchCreateUsers').length).toBeGreaterThan(2);
    expect(sampleDemoGrpcBody('demo.v1.UserService/WatchUser')).toHaveLength(2);
    expect(sampleDemoGrpcBody('other.Service/Method')).toEqual([]);
  });

  it('isBodyWithoutUserValues detects placeholder-only bodies', () => {
    expect(isBodyWithoutUserValues([])).toBe(true);
    expect(isBodyWithoutUserValues([{ path: 'user.id', value: '' }])).toBe(true);
    expect(isBodyWithoutUserValues([{ path: 'user', value: '{}' }])).toBe(true);
    expect(isBodyWithoutUserValues([{ path: 'user.id', value: 'abc' }])).toBe(false);
  });
});
