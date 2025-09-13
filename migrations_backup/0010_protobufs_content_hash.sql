BEGIN;

-- Add content hash for deduplication and unique index
ALTER TABLE protobufs
    ADD COLUMN IF NOT EXISTS content_sha256 TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_protobufs_name_hash ON protobufs(name, content_sha256);

COMMIT;

