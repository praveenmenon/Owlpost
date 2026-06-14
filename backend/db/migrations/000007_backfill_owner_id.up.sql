-- Bidirectional ownership backfill for auth scoping (UPDATE only; no deletes).
-- 1) owner_sub set, owner_id NULL  -> set owner_id from user_identities
-- 2) owner_id set, owner_sub empty -> set owner_sub from user_identities
-- Ghost owner_id rows (no user_identities match) are handled at runtime on login.
--
-- Local Docker: if version 7 is already in schema_migrations, migrate down 1 then up
-- to re-apply after editing this file. Dev/prod first deploy applies this once.

UPDATE collections c
SET owner_id = ui.user_id
FROM user_identities ui
WHERE c.owner_id IS NULL
  AND c.owner_sub <> ''
  AND c.owner_sub = (ui.provider || '|' || ui.subject);

UPDATE environments e
SET owner_id = ui.user_id
FROM user_identities ui
WHERE e.owner_id IS NULL
  AND e.owner_sub <> ''
  AND e.owner_sub = (ui.provider || '|' || ui.subject);

UPDATE requests r
SET owner_id = c.owner_id
FROM collections c
WHERE r.owner_id IS NULL
  AND r.collection_id = c.id
  AND c.owner_id IS NOT NULL;

-- Backfill owner_sub from user_identities where owner_id is already set.
UPDATE collections c
SET owner_sub = ui.provider || '|' || ui.subject
FROM user_identities ui
WHERE c.owner_id = ui.user_id
  AND (c.owner_sub IS NULL OR c.owner_sub = '');

UPDATE environments e
SET owner_sub = ui.provider || '|' || ui.subject
FROM user_identities ui
WHERE e.owner_id = ui.user_id
  AND (e.owner_sub IS NULL OR e.owner_sub = '');
