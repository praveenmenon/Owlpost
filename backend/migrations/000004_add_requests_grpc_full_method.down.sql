DROP INDEX IF EXISTS idx_requests_collection_grpc;
ALTER TABLE requests DROP COLUMN IF EXISTS grpc_full_method;
