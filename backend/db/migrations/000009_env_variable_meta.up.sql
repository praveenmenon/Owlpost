-- Persist explicit per-variable secret classifications from clients.
ALTER TABLE environments
  ADD COLUMN IF NOT EXISTS variable_meta JSONB NOT NULL DEFAULT '{}'::jsonb;
