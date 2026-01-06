DROP INDEX IF EXISTS idx_collections_owner_sample;

ALTER TABLE collections
  DROP COLUMN IF EXISTS is_sample;


