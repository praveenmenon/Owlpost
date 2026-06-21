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

/** Host-only demo gRPC targets (e.g. demo.local:50051) need the method path for mock handlers. */
export function resolveDemoGrpcRunUrl(resolvedUrl: string, requestId?: string): string {
  const trimmed = (resolvedUrl || '').trim();
  if (!trimmed) return trimmed;
  try {
    const u = trimmed.includes('://')
      ? new URL(trimmed)
      : trimmed.startsWith('/')
        ? new URL(trimmed, 'http://x')
        : new URL(`http://${trimmed}`);
    if (u.hostname.toLowerCase() !== 'demo.local') return trimmed;
    const pathMethod = u.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
    if (pathMethod) return trimmed;
    const fullMethod = String(requestId || '').replace(/^rpc::/, '').trim();
    if (!fullMethod) return trimmed;
    return demoGrpcRunUrl(fullMethod);
  } catch {
    return trimmed;
  }
}
