ALTER TABLE requests
  DROP COLUMN IF EXISTS raw_json_body,
  DROP COLUMN IF EXISTS http_body_mode;

