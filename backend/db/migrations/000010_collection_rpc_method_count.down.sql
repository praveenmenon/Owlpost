ALTER TABLE collections
  DROP COLUMN IF EXISTS protos_ready,
  DROP COLUMN IF EXISTS rpc_method_count;
