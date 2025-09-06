-- Add owner fields to tie data to authenticated users

-- Collections
ALTER TABLE IF EXISTS collections
  ADD COLUMN IF NOT EXISTS owner_sub TEXT;

-- Requests
ALTER TABLE IF EXISTS requests
  ADD COLUMN IF NOT EXISTS owner_sub TEXT;

-- Collection-scoped protobufs
ALTER TABLE IF EXISTS collection_protobufs
  ADD COLUMN IF NOT EXISTS owner_sub TEXT;

-- Optional future index for filtering by owner
CREATE INDEX IF NOT EXISTS idx_collections_owner_sub ON collections(owner_sub);
CREATE INDEX IF NOT EXISTS idx_requests_owner_sub ON requests(owner_sub);
CREATE INDEX IF NOT EXISTS idx_collection_protobufs_owner_sub ON collection_protobufs(owner_sub);


