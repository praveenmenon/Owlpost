-- Add per-user ownership to global protobufs

ALTER TABLE IF EXISTS protobufs
  ADD COLUMN IF NOT EXISTS owner_id UUID;

CREATE INDEX IF NOT EXISTS idx_protobufs_owner_id ON protobufs(owner_id);

-- No backfill: legacy rows remain global (owner_id NULL). New writes should set owner_id.


