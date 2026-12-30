import { isDemoURL } from '../api';
import { isDemoProtoMessage } from '../guestSidecar';

export type ExportFixtureEligibilityInput = {
  guestLocalMode: boolean;
  desktop: boolean;
  isGrpc: boolean;
  methodType?: string | null;
  isSampleCollection?: boolean;
  protoMessage?: string | null;
  url?: string | null;
  rpcServer?: string | null;
};

/**
 * Export fixture is offered only for unary gRPC in local (guest) desktop mode.
 * Signed-in, streaming, demo, and HTTP requests do not get the action.
 */
export function canExportFixture(input: ExportFixtureEligibilityInput): boolean {
  if (!input.guestLocalMode || !input.desktop) return false;
  if (!input.isGrpc) return false;
  if ((input.methodType || '') !== 'UNARY') return false;
  if (input.isSampleCollection) return false;
  if (isDemoProtoMessage(input.protoMessage)) return false;
  if (isDemoURL(String(input.url || '')) || isDemoURL(String(input.rpcServer || ''))) return false;
  return true;
}
