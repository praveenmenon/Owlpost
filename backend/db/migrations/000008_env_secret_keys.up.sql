-- Add secret_keys metadata for environment variables (values stay local-only on new clients).
ALTER TABLE environments
  ADD COLUMN IF NOT EXISTS secret_keys JSONB NOT NULL DEFAULT '[]'::jsonb;
