import { cancelActiveGrpcInvoke } from "./grpc-request.js";
import { cancelActiveNodeRequest } from "./node-request.js";

/** Cancel any in-flight unary HTTP or gRPC request from the main process. */
export function cancelInFlightRequest(): { grpc: boolean; http: boolean } {
  return {
    grpc: cancelActiveGrpcInvoke(),
    http: cancelActiveNodeRequest(),
  };
}
