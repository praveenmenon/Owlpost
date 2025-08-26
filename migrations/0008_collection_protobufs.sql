-- Add collection-specific protobuf descriptors
-- This allows collections to have their own protobuf definitions that take precedence over global ones

-- Create collection_protobufs table
CREATE TABLE IF NOT EXISTS collection_protobufs (
  id SERIAL PRIMARY KEY,
  collection_id UUID NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(collection_id, name)
);

-- Create index for faster lookups
CREATE INDEX IF NOT EXISTS idx_collection_protobufs_collection_id ON collection_protobufs(collection_id);
CREATE INDEX IF NOT EXISTS idx_collection_protobufs_name ON collection_protobufs(name);

-- Add comment for documentation
COMMENT ON TABLE collection_protobufs IS 'Collection-specific protobuf descriptor files that take precedence over global ones';
COMMENT ON COLUMN collection_protobufs.collection_id IS 'Reference to the collection this protobuf belongs to (UUID)';
COMMENT ON COLUMN collection_protobufs.name IS 'Name/identifier for the protobuf file';
COMMENT ON COLUMN collection_protobufs.content IS 'The actual protobuf content';

-- Grant permissions to the datahopper user
GRANT ALL PRIVILEGES ON TABLE collection_protobufs TO datahopper;
GRANT USAGE, SELECT ON SEQUENCE collection_protobufs_id_seq TO datahopper;
