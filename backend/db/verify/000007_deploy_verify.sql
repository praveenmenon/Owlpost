-- Pre-deploy (dev cloud): confirm 000007 not applied yet
SELECT version FROM schema_migrations WHERE version = 7;

-- Pre-deploy snapshot: save this output before deploy
SELECT id, name, owner_id, owner_sub, is_sample, created_at
FROM collections
WHERE owner_id = 'b47a88fd-3639-4e6c-a44a-a387c7b0d88e'
ORDER BY created_at;

SELECT COUNT(*) AS collection_count
FROM collections
WHERE owner_id = 'b47a88fd-3639-4e6c-a44a-a387c7b0d88e';

-- Post-deploy: migration applied and not dirty
SELECT version, dirty FROM schema_migrations WHERE version = 7;

-- Post-deploy: owner_sub backfilled (expect google-oauth2|115442229651126876811 or your subject)
SELECT id, name, owner_id, owner_sub
FROM collections
WHERE owner_id = 'b47a88fd-3639-4e6c-a44a-a387c7b0d88e'
ORDER BY created_at;

-- Post-deploy: row count unchanged (expect 3 for this user)
SELECT COUNT(*) AS collection_count
FROM collections
WHERE owner_id = 'b47a88fd-3639-4e6c-a44a-a387c7b0d88e';
