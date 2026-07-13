/**
 * Shared transport path selection for unary run and stream open.
 * Adapters stay thin; this is the only place the routing rules live.
 */

import { preferSidecarForDemoMocks } from './guestSidecar';

export type UnaryTransport =
  | 'desktop-grpc'
  | 'demo-sidecar'
  | 'demo-cloud'
  | 'cloud-http'
  | 'desktop-http';

export type ResolveUnaryTransportInput = {
  resolvedUrl: string;
  isRpcRequest: boolean;
  methodType?: string;
  hasClientStreamMessages: boolean;
  collectionId?: string;
  isDesktopApp: boolean;
  hasGrpcInvoke: boolean;
  /** Injected for tests; defaults to isDemoURL from callers. */
  isDemoUrl: boolean;
  /** Injected for tests; defaults to preferSidecarForDemoMocks(collectionId). */
  preferSidecarDemo?: boolean;
};

export function resolveUnaryTransport(input: ResolveUnaryTransportInput): UnaryTransport {
  const preferSidecar =
    input.preferSidecarDemo ?? preferSidecarForDemoMocks(input.collectionId);

  const isDemoClientStreamBatch =
    input.isDemoUrl &&
    input.isRpcRequest &&
    input.methodType === 'CLIENT_STREAMING' &&
    input.hasClientStreamMessages;

  // Desktop + RPC: real gRPC targets, or demo client-stream batch (sidecar mock inside Electron)
  if (
    input.isDesktopApp &&
    input.isRpcRequest &&
    input.hasGrpcInvoke &&
    (!input.isDemoUrl || isDemoClientStreamBatch)
  ) {
    return 'desktop-grpc';
  }

  if (input.isDemoUrl) {
    return preferSidecar ? 'demo-sidecar' : 'demo-cloud';
  }

  const shouldLocal = input.isDesktopApp && !input.isRpcRequest;
  if (!shouldLocal) {
    return 'cloud-http';
  }
  return 'desktop-http';
}

/** Options for desktop stream open/cancel path (demo mock routing). */
export type StreamOpenTransport = {
  /** Always desktop IPC today; reserved for future web streaming. */
  kind: 'desktop';
  demoMockViaSidecar: boolean;
};

export type ResolveStreamOpenInput = {
  collectionId?: string;
  preferSidecarDemo?: boolean;
};

export function resolveStreamOpenTransport(input: ResolveStreamOpenInput = {}): StreamOpenTransport {
  const demoMockViaSidecar =
    input.preferSidecarDemo ?? preferSidecarForDemoMocks(input.collectionId);
  return { kind: 'desktop', demoMockViaSidecar };
}
