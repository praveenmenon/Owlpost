package registry

import (
    "context"
    "errors"
    "fmt"
    "time"

    "github.com/jackc/pgx/v5/pgxpool"
    "github.com/datahopper/backend/internal/types"
)

// RegistryRecord represents a row in the registries table
type RegistryRecord struct {
    ID               int64
    Name             string
    DescriptorBytes  []byte
    DescriptorSHA256 string
    CreatedAt        time.Time
    UpdatedAt        time.Time
}

// Repository provides persistence for compiled protobuf descriptor images
type Repository struct {
    pool *pgxpool.Pool
}

func NewRepository(pool *pgxpool.Pool) *Repository {
    return &Repository{pool: pool}
}

// UpsertRegistry stores or updates the descriptor image for a registry name.
// If the incoming SHA is the same as the existing, only touch updated_at.
func (r *Repository) UpsertRegistry(ctx context.Context, name string, descriptorBytes []byte, sha256 string) error {
    if r == nil || r.pool == nil {
        return errors.New("repository not initialized")
    }

    // Perform an upsert keyed by unique name
    // If SHA matches, only update updated_at. Else update descriptor columns.
    _, err := r.pool.Exec(ctx, `
        INSERT INTO registries (name, descriptor_bytes, descriptor_sha256)
        VALUES ($1, $2, $3)
        ON CONFLICT (name)
        DO UPDATE SET
            descriptor_bytes = CASE WHEN registries.descriptor_sha256 = EXCLUDED.descriptor_sha256 THEN registries.descriptor_bytes ELSE EXCLUDED.descriptor_bytes END,
            descriptor_sha256 = CASE WHEN registries.descriptor_sha256 = EXCLUDED.descriptor_sha256 THEN registries.descriptor_sha256 ELSE EXCLUDED.descriptor_sha256 END,
            updated_at = NOW();
    `, name, descriptorBytes, sha256)
    return err
}

// GetLatestByName fetches the latest descriptor for a registry name.
func (r *Repository) GetLatestByName(ctx context.Context, name string) (*RegistryRecord, error) {
    if r == nil || r.pool == nil {
        return nil, errors.New("repository not initialized")
    }

    row := r.pool.QueryRow(ctx, `
        SELECT id, name, descriptor_bytes, descriptor_sha256, created_at, updated_at
        FROM registries
        WHERE name = $1
        ORDER BY updated_at DESC
        LIMIT 1;
    `, name)

    var rec RegistryRecord
    if err := row.Scan(&rec.ID, &rec.Name, &rec.DescriptorBytes, &rec.DescriptorSHA256, &rec.CreatedAt, &rec.UpdatedAt); err != nil {
        return nil, err
    }
    return &rec, nil
}

// Collection protobuf methods

// GetCollectionProtobufs retrieves all protobuf descriptors for a specific collection
func (r *Repository) GetCollectionProtobufs(collectionID string) ([]types.CollectionProtobuf, error) {
	rows, err := r.pool.Query(context.Background(), 
		"SELECT id, collection_id, name, content, created_at, updated_at FROM collection_protobufs WHERE collection_id = $1 ORDER BY name",
		collectionID)
	if err != nil {
		return nil, fmt.Errorf("failed to query collection protobufs: %w", err)
	}
	defer rows.Close()

	var protos []types.CollectionProtobuf
	for rows.Next() {
		var proto types.CollectionProtobuf
		err := rows.Scan(&proto.ID, &proto.CollectionID, &proto.Name, &proto.Content, &proto.CreatedAt, &proto.UpdatedAt)
		if err != nil {
			return nil, fmt.Errorf("failed to scan collection protobuf: %w", err)
		}
		protos = append(protos, proto)
	}

	return protos, nil
}

// CreateCollectionProtobuf creates a new collection-specific protobuf descriptor
func (r *Repository) CreateCollectionProtobuf(collectionID, name, content string) (*types.CollectionProtobuf, error) {
	var proto types.CollectionProtobuf
	err := r.pool.QueryRow(context.Background(),
		"INSERT INTO collection_protobufs (collection_id, name, content) VALUES ($1, $2, $3) RETURNING id, collection_id, name, content, created_at, updated_at",
		collectionID, name, content).Scan(&proto.ID, &proto.CollectionID, &proto.Name, &proto.Content, &proto.CreatedAt, &proto.UpdatedAt)
	
	if err != nil {
		return nil, fmt.Errorf("failed to create collection protobuf: %w", err)
	}

	return &proto, nil
}

// DeleteCollectionProtobuf removes a collection-specific protobuf descriptor
func (r *Repository) DeleteCollectionProtobuf(id int, collectionID string) error {
	result, err := r.pool.Exec(context.Background(),
		"DELETE FROM collection_protobufs WHERE id = $1 AND collection_id = $2",
		id, collectionID)
	if err != nil {
		return fmt.Errorf("failed to delete collection protobuf: %w", err)
	}

	if result.RowsAffected() == 0 {
		return fmt.Errorf("collection protobuf not found")
	}

	return nil
}

// GetGlobalProtobufs retrieves all global protobuf descriptors
func (r *Repository) GetGlobalProtobufs() ([]types.ProtobufDescriptor, error) {
	if r == nil || r.pool == nil {
		return nil, errors.New("repository not initialized")
	}
	rows, err := r.pool.Query(context.Background(),
		"SELECT id, name, content, created_at, updated_at FROM protobufs ORDER BY name")
	if err != nil {
		return nil, fmt.Errorf("failed to query global protobufs: %w", err)
	}
	defer rows.Close()

	var protos []types.ProtobufDescriptor
	for rows.Next() {
		var proto types.ProtobufDescriptor
		if err := rows.Scan(&proto.ID, &proto.Name, &proto.Content, &proto.CreatedAt, &proto.UpdatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan global protobuf: %w", err)
		}
		proto.Scope = "global"
		protos = append(protos, proto)
	}
	return protos, nil
}


