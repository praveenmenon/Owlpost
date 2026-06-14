-- Add server-driven marker for seeded sample collection(s)
ALTER TABLE collections
  ADD COLUMN IF NOT EXISTS is_sample BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_collections_owner_sample
  ON collections(owner_id, is_sample)
  WHERE is_sample = TRUE;


