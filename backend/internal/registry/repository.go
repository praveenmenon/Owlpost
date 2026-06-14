package registry

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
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

// GetRegistriesForCollection fetches all registries for a specific collection
func (r *Repository) GetRegistriesForCollection(ctx context.Context, collectionID string) ([]*RegistryRecord, error) {
	if r == nil || r.pool == nil {
		return nil, errors.New("repository not initialized")
	}

	rows, err := r.pool.Query(ctx, `
        SELECT id, name, descriptor_bytes, descriptor_sha256, created_at, updated_at
        FROM registries
        WHERE name = $1
        ORDER BY updated_at DESC;
    `, "collection:"+collectionID)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var registries []*RegistryRecord
	for rows.Next() {
		var rec RegistryRecord
		if err := rows.Scan(&rec.ID, &rec.Name, &rec.DescriptorBytes, &rec.DescriptorSHA256, &rec.CreatedAt, &rec.UpdatedAt); err != nil {
			return nil, err
		}
		registries = append(registries, &rec)
	}
	return registries, nil
}

// GetAnyAvailableRegistry fetches any available registry (no "default" concept)
func (r *Repository) GetAnyAvailableRegistry(ctx context.Context) (*RegistryRecord, error) {
	if r == nil || r.pool == nil {
		return nil, errors.New("repository not initialized")
	}

	// Get any available registry, ordered by most recent
	row := r.pool.QueryRow(ctx, `
        SELECT id, name, descriptor_bytes, descriptor_sha256, created_at, updated_at
        FROM registries
        ORDER BY updated_at DESC
        LIMIT 1;
    `)

	var registry RegistryRecord
	if err := row.Scan(&registry.ID, &registry.Name, &registry.DescriptorBytes, &registry.DescriptorSHA256, &registry.CreatedAt, &registry.UpdatedAt); err != nil {
		return nil, err
	}
	return &registry, nil
}

// Collection protobuf methods

// GetCollectionProtobufs retrieves all protobuf descriptors for a specific collection
func (r *Repository) GetCollectionProtobufs(collectionID string) ([]types.CollectionProtobuf, error) {
	rows, err := r.pool.Query(context.Background(),
		"SELECT id, collection_id, name, content, import_path, created_at, updated_at FROM collection_protobufs WHERE collection_id = $1 ORDER BY name",
		collectionID)
	if err != nil {
		return nil, fmt.Errorf("failed to query collection protobufs: %w", err)
	}
	defer rows.Close()

	var protos []types.CollectionProtobuf
	for rows.Next() {
		var proto types.CollectionProtobuf
		err := rows.Scan(&proto.ID, &proto.CollectionID, &proto.Name, &proto.Content, &proto.ImportPath, &proto.CreatedAt, &proto.UpdatedAt)
		if err != nil {
			return nil, fmt.Errorf("failed to scan collection protobuf: %w", err)
		}
		protos = append(protos, proto)
	}

	return protos, nil
}

// CreateCollectionProtobuf creates a new collection-specific protobuf descriptor
func (r *Repository) CreateCollectionProtobuf(collectionID, name, content string, importPath *string) (*types.CollectionProtobuf, error) {
	var proto types.CollectionProtobuf
	err := r.pool.QueryRow(context.Background(),
		"INSERT INTO collection_protobufs (collection_id, name, content, import_path) VALUES ($1, $2, $3, $4) RETURNING id, collection_id, name, content, import_path, created_at, updated_at",
		collectionID, name, content, importPath).Scan(&proto.ID, &proto.CollectionID, &proto.Name, &proto.Content, &proto.ImportPath, &proto.CreatedAt, &proto.UpdatedAt)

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

// GetGlobalProtobufs retrieves all active, non-deleted global protobuf descriptors
func (r *Repository) GetGlobalProtobufs() ([]types.ProtobufDescriptor, error) {
	if r == nil || r.pool == nil {
		return nil, errors.New("repository not initialized")
	}
	rows, err := r.pool.Query(context.Background(),
		"SELECT id, name, content, version, import_path, created_at, updated_at FROM protobufs WHERE active = TRUE AND deleted_at IS NULL ORDER BY name")
	if err != nil {
		return nil, fmt.Errorf("failed to query global protobufs: %w", err)
	}
	defer rows.Close()

	var protos []types.ProtobufDescriptor
	for rows.Next() {
		var proto types.ProtobufDescriptor
		if err := rows.Scan(&proto.ID, &proto.Name, &proto.Content, &proto.Version, &proto.ImportPath, &proto.CreatedAt, &proto.UpdatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan global protobuf: %w", err)
		}
		proto.Scope = "global"
		protos = append(protos, proto)
	}
	return protos, nil
}

// GetGlobalProtobufsForOwner retrieves active global protobuf descriptors for one owner.
func (r *Repository) GetGlobalProtobufsForOwner(ownerID uuid.UUID) ([]types.ProtobufDescriptor, error) {
	if r == nil || r.pool == nil {
		return nil, errors.New("repository not initialized")
	}
	if ownerID == uuid.Nil {
		return []types.ProtobufDescriptor{}, nil
	}
	rows, err := r.pool.Query(context.Background(),
		`SELECT id, name, content, version, import_path, created_at, updated_at
		 FROM protobufs
		 WHERE active = TRUE AND deleted_at IS NULL AND owner_id = $1
		 ORDER BY name`, ownerID)
	if err != nil {
		return nil, fmt.Errorf("failed to query global protobufs for owner: %w", err)
	}
	defer rows.Close()

	var protos []types.ProtobufDescriptor
	for rows.Next() {
		var proto types.ProtobufDescriptor
		if err := rows.Scan(&proto.ID, &proto.Name, &proto.Content, &proto.Version, &proto.ImportPath, &proto.CreatedAt, &proto.UpdatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan global protobuf: %w", err)
		}
		proto.Scope = "global"
		protos = append(protos, proto)
	}
	return protos, nil
}

// Versioned globals and dependency tracking

// InsertGlobalProtoVersion inserts a new global proto version (no overwrite)
func (r *Repository) InsertGlobalProtoVersion(ctx context.Context, name string, content string, version string, active bool, importPath *string, contentSHA *string) error {
	if r == nil || r.pool == nil {
		return errors.New("repository not initialized")
	}
	_, err := r.pool.Exec(ctx, `
        INSERT INTO protobufs (name, content, version, active, import_path, content_sha256)
        VALUES ($1, $2, $3, $4, $5, COALESCE($6, content_sha256))
    `, name, content, version, active, importPath, contentSHA)
	return err
}

// ActivateGlobalProtoVersion marks exactly one version active for a given name
func (r *Repository) ActivateGlobalProtoVersion(ctx context.Context, name string, version string) error {
	if r == nil || r.pool == nil {
		return errors.New("repository not initialized")
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `UPDATE protobufs SET active=FALSE WHERE name=$1`, name); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE protobufs SET active=TRUE WHERE name=$1 AND version=$2`, name, version); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// SoftDeleteGlobalProto marks all versions of a name as deleted (or a specific version)
func (r *Repository) SoftDeleteGlobalProto(ctx context.Context, name string, version *string) error {
	if r == nil || r.pool == nil {
		return errors.New("repository not initialized")
	}
	if version == nil {
		_, err := r.pool.Exec(ctx, `UPDATE protobufs SET deleted_at=NOW() WHERE name=$1 AND deleted_at IS NULL`, name)
		return err
	}
	_, err := r.pool.Exec(ctx, `UPDATE protobufs SET deleted_at=NOW() WHERE name=$1 AND version=$2 AND deleted_at IS NULL`, name, *version)
	return err
}

// UpsertCollectionDep records a dependency from a collection to a global proto version
func (r *Repository) UpsertCollectionDep(ctx context.Context, collectionID string, depName string, depVersion string) error {
	if r == nil || r.pool == nil {
		return errors.New("repository not initialized")
	}
	_, err := r.pool.Exec(ctx, `
        INSERT INTO collection_proto_deps(collection_id, dep_name, dep_version)
        VALUES ($1, $2, $3)
        ON CONFLICT (collection_id, dep_name, dep_version) DO NOTHING
    `, collectionID, depName, depVersion)
	return err
}
