-- DataHopper baseline schema (seed-free)

-- Generic updated_at trigger function
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- =========================
-- Core: registries
-- =========================
CREATE TABLE IF NOT EXISTS registries (
  id                BIGSERIAL PRIMARY KEY,
  name              TEXT NOT NULL UNIQUE,
  descriptor_bytes  BYTEA NOT NULL,
  descriptor_sha256 TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_registries_sha ON registries(descriptor_sha256);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'registries_set_updated_at') THEN
    EXECUTE 'CREATE TRIGGER registries_set_updated_at
             BEFORE UPDATE ON public.registries
             FOR EACH ROW EXECUTE FUNCTION set_updated_at()';
  END IF;
END $$;

-- =========================
-- Collections
-- =========================
CREATE TABLE IF NOT EXISTS collections (
  id          UUID PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  description TEXT,
  owner_sub   TEXT NOT NULL DEFAULT '',
  owner_id    UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_collections_owner_sub ON collections(owner_sub);

-- =========================
-- Requests
-- =========================
CREATE TABLE IF NOT EXISTS requests (
  id                          UUID PRIMARY KEY,
  collection_id               UUID NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  name                        TEXT NOT NULL,
  verb                        TEXT NOT NULL,
  url                         TEXT NOT NULL,
  headers                     JSONB NOT NULL DEFAULT '{}'::jsonb,
  body_model                  JSONB NOT NULL DEFAULT '{}'::jsonb,
  proto_message_fqmn          TEXT,
  response_message_fqmn       TEXT,
  error_response_message_fqmn TEXT,
  timeout_ms                  INTEGER,
  last_response               JSONB,
  last_response_at            TIMESTAMPTZ,
  owner_sub                   TEXT,
  owner_id                    UUID,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (collection_id, name)
);
CREATE INDEX IF NOT EXISTS idx_requests_collection ON requests(collection_id);
CREATE INDEX IF NOT EXISTS idx_requests_owner_sub ON requests(owner_sub);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'requests_set_updated_at') THEN
    EXECUTE 'CREATE TRIGGER requests_set_updated_at
             BEFORE UPDATE ON public.requests
             FOR EACH ROW EXECUTE FUNCTION set_updated_at()';
  END IF;
END $$;

-- =========================
-- Preferences (row-per-key per owner)
-- =========================
CREATE TABLE IF NOT EXISTS preferences (
  id          BIGSERIAL PRIMARY KEY,
  owner_id    UUID,
  key         TEXT NOT NULL,
  bool_value  BOOLEAN,
  text_value  TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One value per (owner_id, key). Allows global keys with owner_id NULL.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_prefs_owner_key ON preferences(owner_id, key);

-- =========================
-- Environments
-- =========================
CREATE TABLE IF NOT EXISTS environments (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  variables   JSONB NOT NULL DEFAULT '{}'::jsonb,
  owner_sub   TEXT NOT NULL DEFAULT '',
  owner_id    UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_env_owner_name ON environments(owner_id, name);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'environments_set_updated_at') THEN
    EXECUTE 'CREATE TRIGGER environments_set_updated_at
             BEFORE UPDATE ON public.environments
             FOR EACH ROW EXECUTE FUNCTION set_updated_at()';
  END IF;
END $$;

-- =========================
-- Collection-scoped protobufs
-- =========================
CREATE TABLE IF NOT EXISTS collection_protobufs (
  id           SERIAL PRIMARY KEY,
  collection_id UUID NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  content      TEXT NOT NULL,
  import_path  TEXT,
  owner_sub    TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(collection_id, name)
);
CREATE INDEX IF NOT EXISTS idx_collection_protobufs_collection_id ON collection_protobufs(collection_id);
CREATE INDEX IF NOT EXISTS idx_collection_protobufs_name         ON collection_protobufs(name);
CREATE INDEX IF NOT EXISTS idx_collection_protobufs_import_path  ON collection_protobufs(import_path);
CREATE INDEX IF NOT EXISTS idx_collection_protobufs_owner_sub    ON collection_protobufs(owner_sub);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'collection_protobufs_set_updated_at') THEN
    EXECUTE 'CREATE TRIGGER collection_protobufs_set_updated_at
             BEFORE UPDATE ON public.collection_protobufs
             FOR EACH ROW EXECUTE FUNCTION set_updated_at()';
  END IF;
END $$;

-- =========================
-- Global protobufs (+ versioning / content hash)
-- =========================
CREATE TABLE IF NOT EXISTS protobufs (
  id             SERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  content        TEXT NOT NULL,
  import_path    TEXT,
  version        TEXT NOT NULL DEFAULT 'v1',
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at     TIMESTAMPTZ,
  content_sha256 TEXT,
  owner_id       UUID,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_protobufs_name        ON protobufs(name);
CREATE INDEX IF NOT EXISTS idx_protobufs_active      ON protobufs(active);
CREATE INDEX IF NOT EXISTS idx_protobufs_deleted_at  ON protobufs(deleted_at);
CREATE INDEX IF NOT EXISTS idx_protobufs_import_path ON protobufs(import_path);
CREATE UNIQUE INDEX IF NOT EXISTS ux_protobufs_name_hash ON protobufs(name, content_sha256);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'protobufs_set_updated_at') THEN
    EXECUTE 'CREATE TRIGGER protobufs_set_updated_at
             BEFORE UPDATE ON public.protobufs
             FOR EACH ROW EXECUTE FUNCTION set_updated_at()';
  END IF;
END $$;

-- Optional: collection -> global proto dependency tracking
CREATE TABLE IF NOT EXISTS collection_proto_deps (
  collection_id UUID NOT NULL,
  dep_name      TEXT NOT NULL,
  dep_version   TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (collection_id, dep_name, dep_version)
);

-- =========================
-- Users & Identities (soft-delete ready)
-- =========================
CREATE TABLE IF NOT EXISTS users (
  id           UUID PRIMARY KEY,
  display_name TEXT,
  primary_email TEXT,
  avatar_url   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at   TIMESTAMPTZ
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'users_set_updated_at') THEN
    EXECUTE 'CREATE TRIGGER users_set_updated_at
             BEFORE UPDATE ON public.users
             FOR EACH ROW EXECUTE FUNCTION set_updated_at()';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS user_identities (
  id         UUID PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='uniq_provider_subject') THEN
    EXECUTE 'ALTER TABLE public.user_identities ADD CONSTRAINT uniq_provider_subject UNIQUE(provider, subject)';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_identities_user_id ON user_identities(user_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'user_identities_set_updated_at') THEN
    EXECUTE 'CREATE TRIGGER user_identities_set_updated_at
             BEFORE UPDATE ON public.user_identities
             FOR EACH ROW EXECUTE FUNCTION set_updated_at()';
  END IF;
END $$;
