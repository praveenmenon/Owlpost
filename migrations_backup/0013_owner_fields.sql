-- Add per-user ownership fields and constraints

-- Collections: tie to owner_sub
ALTER TABLE IF EXISTS collections
  ADD COLUMN IF NOT EXISTS owner_sub TEXT NOT NULL DEFAULT '';

-- Optional helpful index for filtering by owner
CREATE INDEX IF NOT EXISTS idx_collections_owner_sub ON collections(owner_sub);

-- Environments: per-user named environments
ALTER TABLE IF EXISTS environments
  ADD COLUMN IF NOT EXISTS owner_sub TEXT NOT NULL DEFAULT '';

-- Each user has unique environment names
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'uniq_environments_owner_name'
  ) THEN
    CREATE UNIQUE INDEX uniq_environments_owner_name ON environments(owner_sub, name);
  END IF;
END $$;

-- Preferences: per-user keys
ALTER TABLE IF EXISTS preferences
  ADD COLUMN IF NOT EXISTS owner_sub TEXT NOT NULL DEFAULT '';

-- Ensure uniqueness per owner+key
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'preferences_key_key'
  ) THEN
    -- Drop the old unique index on key if present so we can add a composite one
    DROP INDEX preferences_key_key;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'uniq_preferences_owner_key'
  ) THEN
    CREATE UNIQUE INDEX uniq_preferences_owner_key ON preferences(owner_sub, key);
  END IF;
END $$;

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


