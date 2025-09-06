-- Protobufs versioning and dependency tracking
BEGIN;

-- Add versioning columns to protobufs
ALTER TABLE protobufs
    ADD COLUMN IF NOT EXISTS version TEXT NOT NULL DEFAULT 'v1',
    ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;

-- Indexes to speed up lookups
CREATE INDEX IF NOT EXISTS idx_protobufs_name ON protobufs(name);
CREATE INDEX IF NOT EXISTS idx_protobufs_active ON protobufs(active);
CREATE INDEX IF NOT EXISTS idx_protobufs_deleted_at ON protobufs(deleted_at);

-- Track which global proto versions a collection depends on
CREATE TABLE IF NOT EXISTS collection_proto_deps (
    collection_id UUID NOT NULL,
    dep_name TEXT NOT NULL,
    dep_version TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(collection_id, dep_name, dep_version)
);

COMMIT;






