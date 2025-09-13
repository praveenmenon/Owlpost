-- Rollback script for baseline schema
-- Drop tables in reverse dependency order

DROP TABLE IF EXISTS user_identities CASCADE;
DROP TABLE IF EXISTS users CASCADE;
DROP TABLE IF EXISTS collection_proto_deps CASCADE;
DROP TABLE IF EXISTS protobufs CASCADE;
DROP TABLE IF EXISTS collection_protobufs CASCADE;
DROP TABLE IF EXISTS environments CASCADE;
DROP TABLE IF EXISTS preferences CASCADE;
DROP TABLE IF EXISTS requests CASCADE;
DROP TABLE IF EXISTS collections CASCADE;
DROP TABLE IF EXISTS registries CASCADE;

-- Drop the trigger function
DROP FUNCTION IF EXISTS set_updated_at() CASCADE;
