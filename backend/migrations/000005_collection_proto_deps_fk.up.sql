-- Remove orphaned collection_proto_deps rows (collection_id no longer exists)
DELETE FROM collection_proto_deps
WHERE collection_id NOT IN (SELECT id FROM collections);

-- Add FK so collection deletes cascade to dependency tracking
ALTER TABLE collection_proto_deps
  ADD CONSTRAINT fk_collection_proto_deps_collection_id
  FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE;
