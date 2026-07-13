-- Scope global protobuf content-hash uniqueness by owner so one user's upload
-- cannot upsert/steal another user's identical (name, content_sha256) row.
DROP INDEX IF EXISTS ux_protobufs_name_hash;
CREATE UNIQUE INDEX IF NOT EXISTS ux_protobufs_owner_name_hash
  ON protobufs(owner_id, name, content_sha256);
