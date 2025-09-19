-- Restore unique constraint on collections.name
ALTER TABLE collections ADD CONSTRAINT collections_name_key UNIQUE (name);

