/**
 * TransportRouter seam — path selection for unary run + stream open/cancel.
 * Variable resolution, ProtoCodec, and stream send/end stay outside this module.
 * Callers keep existing api.ts exports (strangler); import resolve* from here when adding paths.
 */

export {
  resolveUnaryTransport,
  resolveStreamOpenTransport,
  type UnaryTransport,
  type ResolveUnaryTransportInput,
  type StreamOpenTransport,
  type ResolveStreamOpenInput,
} from './resolveTransport';
