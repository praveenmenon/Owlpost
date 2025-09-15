-- Add owner_id to tables and backfill from owner_sub

-- Collections
ALTER TABLE IF EXISTS collections
  ADD COLUMN IF NOT EXISTS owner_id UUID;

-- Environments
ALTER TABLE IF EXISTS environments
  ADD COLUMN IF NOT EXISTS owner_id UUID;

-- Preferences: change to composite uniqueness and add owner_id
ALTER TABLE IF EXISTS preferences
  ADD COLUMN IF NOT EXISTS owner_id UUID;

-- Create mapping temp table for subs -> user ids
DO $$
DECLARE rec RECORD; new_user UUID; sub TEXT; prov TEXT; subj TEXT;
BEGIN
  -- Ensure users for each existing sub in collections
  FOR rec IN SELECT DISTINCT owner_sub AS subval FROM collections WHERE owner_sub IS NOT NULL AND owner_sub <> '' LOOP
    sub := rec.subval;
    prov := split_part(sub, '|', 1);
    subj := CASE WHEN position('|' in sub) > 0 THEN substring(sub from position('|' in sub)+1) ELSE sub END;
    SELECT user_id INTO new_user FROM user_identities WHERE provider = prov AND subject = subj LIMIT 1;
    IF new_user IS NULL THEN
      new_user := gen_random_uuid();
      INSERT INTO users(id, display_name, primary_email, status) VALUES(new_user, NULL, NULL, 'active');
      INSERT INTO user_identities(id, user_id, provider, subject) VALUES(gen_random_uuid(), new_user, prov, subj) ON CONFLICT DO NOTHING;
    END IF;
    UPDATE collections SET owner_id = new_user WHERE owner_sub = sub AND owner_id IS NULL;
  END LOOP;

  -- Environments
  FOR rec IN SELECT DISTINCT owner_sub AS subval FROM environments WHERE owner_sub IS NOT NULL AND owner_sub <> '' LOOP
    sub := rec.subval;
    prov := split_part(sub, '|', 1);
    subj := CASE WHEN position('|' in sub) > 0 THEN substring(sub from position('|' in sub)+1) ELSE sub END;
    SELECT user_id INTO new_user FROM user_identities WHERE provider = prov AND subject = subj LIMIT 1;
    IF new_user IS NULL THEN
      new_user := gen_random_uuid();
      INSERT INTO users(id, display_name, primary_email, status) VALUES(new_user, NULL, NULL, 'active');
      INSERT INTO user_identities(id, user_id, provider, subject) VALUES(gen_random_uuid(), new_user, prov, subj) ON CONFLICT DO NOTHING;
    END IF;
    UPDATE environments SET owner_id = new_user WHERE owner_sub = sub AND owner_id IS NULL;
  END LOOP;

  -- Preferences
  FOR rec IN SELECT DISTINCT owner_sub AS subval FROM preferences WHERE owner_sub IS NOT NULL LOOP
    sub := rec.subval;
    prov := split_part(sub, '|', 1);
    subj := CASE WHEN position('|' in sub) > 0 THEN substring(sub from position('|' in sub)+1) ELSE sub END;
    SELECT user_id INTO new_user FROM user_identities WHERE provider = prov AND subject = subj LIMIT 1;
    IF new_user IS NULL THEN
      new_user := gen_random_uuid();
      INSERT INTO users(id, display_name, primary_email, status) VALUES(new_user, NULL, NULL, 'active');
      INSERT INTO user_identities(id, user_id, provider, subject) VALUES(gen_random_uuid(), new_user, prov, subj) ON CONFLICT DO NOTHING;
    END IF;
    UPDATE preferences SET owner_id = new_user WHERE owner_sub = sub AND owner_id IS NULL;
  END LOOP;
END $$;

-- Enforce not null owner_id going forward
ALTER TABLE collections ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE environments ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE preferences ALTER COLUMN owner_id SET NOT NULL;

-- Add indexes / uniqueness with owner_id
CREATE INDEX IF NOT EXISTS idx_collections_owner_id ON collections(owner_id);
CREATE INDEX IF NOT EXISTS idx_environments_owner_id ON environments(owner_id);

-- environments per-user name uniqueness
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE indexname = 'uniq_envs_owner_name'
  ) THEN
    CREATE UNIQUE INDEX uniq_envs_owner_name ON environments(owner_id, name);
  END IF;
END $$;

-- preferences per-user key uniqueness
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_indexes WHERE indexname = 'preferences_key_key'
  ) THEN
    DROP INDEX preferences_key_key;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE indexname = 'uniq_prefs_owner_key'
  ) THEN
    CREATE UNIQUE INDEX uniq_prefs_owner_key ON preferences(owner_id, key);
  END IF;
END $$;


