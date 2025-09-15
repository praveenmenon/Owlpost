BEGIN;

-- Add logical import path columns to store canonical proto paths
ALTER TABLE protobufs
  ADD COLUMN IF NOT EXISTS import_path TEXT;

ALTER TABLE collection_protobufs
  ADD COLUMN IF NOT EXISTS import_path TEXT;

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_protobufs_import_path ON protobufs(import_path);
CREATE INDEX IF NOT EXISTS idx_collection_protobufs_import_path ON collection_protobufs(import_path);

COMMIT;






