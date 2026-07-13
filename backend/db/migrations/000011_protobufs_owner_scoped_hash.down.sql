DROP INDEX IF EXISTS ux_protobufs_owner_name_hash;
CREATE UNIQUE INDEX IF NOT EXISTS ux_protobufs_name_hash ON protobufs(name, content_sha256);
