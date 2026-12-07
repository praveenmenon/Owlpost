-- Track collections created from a share bundle so the Send host guard applies
-- on every device. trustedHosts starts empty and is only appended via update.
ALTER TABLE collections
  ADD COLUMN IF NOT EXISTS imported_from JSONB;
