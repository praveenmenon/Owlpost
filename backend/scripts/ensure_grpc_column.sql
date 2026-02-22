-- Idempotent: add grpc_full_method if missing (use when migrate reports "no change" but column is absent)
ALTER TABLE requests ADD COLUMN IF NOT EXISTS grpc_full_method TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_requests_collection_grpc
  ON requests (collection_id, grpc_full_method)
  WHERE grpc_full_method IS NOT NULL;
