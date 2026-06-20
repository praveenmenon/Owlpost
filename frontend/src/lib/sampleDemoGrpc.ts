/** Virtual host for in-process sample gRPC demo mocks (no real server required). */
export const DEMO_GRPC_SERVER = 'http://demo.local';

export const SAMPLE_DEMO_GRPC_FULL_METHODS = [
  'demo.v1.UserService/CreateUser',
  'demo.v1.UserService/GetUser',
  'demo.v1.UserService/StreamUsers',
  'demo.v1.UserService/BatchCreateUsers',
  'demo.v1.UserService/WatchUser',
] as const;

export function isSampleDemoGrpcFullMethod(fullMethod: string): boolean {
  return (SAMPLE_DEMO_GRPC_FULL_METHODS as readonly string[]).includes(fullMethod);
}

export function sampleDemoGrpcUrl(fullMethod: string): string {
  return `${DEMO_GRPC_SERVER}/${fullMethod}`;
}

export function demoGrpcRunUrl(fullMethod: string): string {
  const path = fullMethod.startsWith('/') ? fullMethod : `/${fullMethod}`;
  return `${DEMO_GRPC_SERVER}${path}`;
}
