ALTER TABLE requests
  ADD COLUMN IF NOT EXISTS http_body_mode TEXT,
  ADD COLUMN IF NOT EXISTS raw_json_body TEXT;

