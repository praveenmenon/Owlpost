-- Add grpc_full_method to requests for Option C: one stored request per gRPC method per collection
ALTER TABLE requests ADD COLUMN IF NOT EXISTS grpc_full_method TEXT;

-- One row per (collection_id, grpc_full_method) when grpc_full_method is set
CREATE UNIQUE INDEX IF NOT EXISTS idx_requests_collection_grpc
  ON requests (collection_id, grpc_full_method)
  WHERE grpc_full_method IS NOT NULL;
