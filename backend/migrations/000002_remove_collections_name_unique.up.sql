-- Remove unique constraint on collections.name to allow duplicate collection names
ALTER TABLE collections DROP CONSTRAINT IF EXISTS collections_name_key;

