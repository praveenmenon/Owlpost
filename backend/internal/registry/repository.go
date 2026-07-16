package registry

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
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

// --- Owner-aware global protobufs (ProtoPersistence v1) ---

func (r *Repository) requirePool() error {
	if r == nil || r.pool == nil {
		return errors.New("repository not initialized")
	}
	return nil
}

// FindProtobufByNameHashOwner finds a non-deleted row matching name+hash+owner.
func (r *Repository) FindProtobufByNameHashOwner(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) (*ExistingProtobufLookup, error) {
	if err := r.requirePool(); err != nil {
		return nil, err
	}
	var existing ExistingProtobufLookup
	err := r.pool.QueryRow(ctx, `
		SELECT id, version, active FROM protobufs
		WHERE name=$1 AND content_sha256=$2 AND owner_id=$3 AND deleted_at IS NULL
		LIMIT 1`, name, contentSHA, ownerID).Scan(&existing.ID, &existing.Version, &existing.Active)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrProtobufNotFound
		}
		return nil, fmt.Errorf("failed to find protobuf by name+hash+owner: %w", err)
	}
	return &existing, nil
}

// DeactivateProtobufsByNameOwner sets active=FALSE for all versions of name owned by ownerID.
func (r *Repository) DeactivateProtobufsByNameOwner(ctx context.Context, ownerID uuid.UUID, name string) error {
	if err := r.requirePool(); err != nil {
		return err
	}
	_, err := r.pool.Exec(ctx, `UPDATE protobufs SET active=FALSE WHERE name=$1 AND owner_id=$2`, name, ownerID)
	if err != nil {
		return fmt.Errorf("failed to deactivate protobufs by name+owner: %w", err)
	}
	return nil
}

// ActivateProtobufByID marks a row active and touches updated_at.
func (r *Repository) ActivateProtobufByID(ctx context.Context, id int) error {
	if err := r.requirePool(); err != nil {
		return err
	}
	_, err := r.pool.Exec(ctx, `UPDATE protobufs SET active=TRUE, updated_at=NOW() WHERE id=$1`, id)
	if err != nil {
		return fmt.Errorf("failed to activate protobuf: %w", err)
	}
	return nil
}

// TouchProtobufUpdatedAt bumps updated_at for an existing active row.
func (r *Repository) TouchProtobufUpdatedAt(ctx context.Context, id int) error {
	if err := r.requirePool(); err != nil {
		return err
	}
	_, err := r.pool.Exec(ctx, `UPDATE protobufs SET updated_at=NOW() WHERE id=$1`, id)
	if err != nil {
		return fmt.Errorf("failed to touch protobuf updated_at: %w", err)
	}
	return nil
}

// InsertOrUpsertUploadedProtobuf inserts a new versioned row or updates the
// owner's existing (name, content_sha256) row. Uses UPDATE-then-INSERT instead
// of ON CONFLICT so uploads keep working across the 000011 index cutover
// (old global vs owner-scoped unique indexes) in either deploy order.
func (r *Repository) InsertOrUpsertUploadedProtobuf(ctx context.Context, ownerID uuid.UUID, name, content, version, contentSHA string, importPath *string) error {
	if err := r.requirePool(); err != nil {
		return err
	}
	tag, err := r.pool.Exec(ctx, `
		UPDATE protobufs
		SET content=$1, version=$2, import_path=$3, active=TRUE, deleted_at=NULL, updated_at=NOW()
		WHERE owner_id=$4 AND name=$5 AND content_sha256=$6`,
		content, version, importPath, ownerID, name, contentSHA)
	if err != nil {
		return fmt.Errorf("failed to update uploaded protobuf: %w", err)
	}
	if tag.RowsAffected() > 0 {
		return nil
	}
	_, err = r.pool.Exec(ctx, `
		INSERT INTO protobufs (name, content, version, active, content_sha256, import_path, owner_id)
		VALUES ($1, $2, $3, TRUE, $4, $5, $6)`,
		name, content, version, contentSHA, importPath, ownerID)
	if err == nil {
		return nil
	}
	// Concurrent insert or leftover uniqueness: refresh the owner-scoped row.
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		tag, uerr := r.pool.Exec(ctx, `
			UPDATE protobufs
			SET content=$1, version=$2, import_path=$3, active=TRUE, deleted_at=NULL, updated_at=NOW()
			WHERE owner_id=$4 AND name=$5 AND content_sha256=$6`,
			content, version, importPath, ownerID, name, contentSHA)
		if uerr != nil {
			return fmt.Errorf("failed to upsert uploaded protobuf after conflict: %w", uerr)
		}
		if tag.RowsAffected() > 0 {
			return nil
		}
	}
	return fmt.Errorf("failed to insert/upsert uploaded protobuf: %w", err)
}

// DeactivateOtherProtobufVersions deactivates other hashes for the same name+owner.
func (r *Repository) DeactivateOtherProtobufVersions(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) error {
	if err := r.requirePool(); err != nil {
		return err
	}
	_, err := r.pool.Exec(ctx, `UPDATE protobufs SET active=FALSE WHERE name=$1 AND content_sha256<>$2 AND owner_id=$3`, name, contentSHA, ownerID)
	if err != nil {
		return fmt.Errorf("failed to deactivate other protobuf versions: %w", err)
	}
	return nil
}

// ListGlobalProtobufs lists active, non-deleted globals for an owner with keyset pagination.
// Pass a zero cursorUpdated and empty cursorName for the first page.
func (r *Repository) ListGlobalProtobufs(ctx context.Context, ownerID uuid.UUID, limit int, cursorName string, cursorUpdated time.Time) ([]ProtobufRecord, error) {
	if err := r.requirePool(); err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 50
	}

	var rows pgx.Rows
	var err error
	if !cursorUpdated.IsZero() || cursorName != "" {
		rows, err = r.pool.Query(ctx, `
			SELECT id, name, content, version, import_path, created_at, updated_at
			FROM protobufs
			WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1 AND (updated_at, name) < ($2, $3)
			ORDER BY updated_at DESC, name ASC
			LIMIT $4`, ownerID, cursorUpdated, cursorName, limit)
	} else {
		rows, err = r.pool.Query(ctx, `
			SELECT id, name, content, version, import_path, created_at, updated_at
			FROM protobufs
			WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1
			ORDER BY updated_at DESC, name ASC
			LIMIT $2`, ownerID, limit)
	}
	if err != nil {
		return nil, fmt.Errorf("failed to list global protobufs: %w", err)
	}
	defer rows.Close()

	out := make([]ProtobufRecord, 0)
	for rows.Next() {
		var rec ProtobufRecord
		if err := rows.Scan(&rec.ID, &rec.Name, &rec.Content, &rec.Version, &rec.ImportPath, &rec.CreatedAt, &rec.UpdatedAt); err != nil {
			// Match prior handler behavior: skip a bad row rather than fail the whole list.
			continue
		}
		out = append(out, rec)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed iterating global protobufs: %w", err)
	}
	return out, nil
}

// InsertGlobalProtobuf inserts a simple global row (name, content, owner_id) and returns id.
func (r *Repository) InsertGlobalProtobuf(ctx context.Context, ownerID uuid.UUID, name, content string) (int, error) {
	if err := r.requirePool(); err != nil {
		return 0, err
	}
	var id int
	err := r.pool.QueryRow(ctx,
		`INSERT INTO protobufs (name, content, owner_id) VALUES ($1, $2, $3) RETURNING id`,
		name, content, ownerID).Scan(&id)
	if err != nil {
		return 0, fmt.Errorf("failed to insert global protobuf: %w", err)
	}
	return id, nil
}

// SoftDeleteGlobalProtobufs soft-deletes all versions of a name for an owner, or a specific version.
func (r *Repository) SoftDeleteGlobalProtobufs(ctx context.Context, ownerID uuid.UUID, name string, version *string) error {
	if err := r.requirePool(); err != nil {
		return err
	}
	var err error
	if version == nil {
		_, err = r.pool.Exec(ctx,
			`UPDATE protobufs SET deleted_at=NOW() WHERE name=$1 AND owner_id=$2 AND deleted_at IS NULL`,
			name, ownerID)
	} else {
		_, err = r.pool.Exec(ctx,
			`UPDATE protobufs SET deleted_at=NOW() WHERE name=$1 AND version=$2 AND owner_id=$3 AND deleted_at IS NULL`,
			name, *version, ownerID)
	}
	if err != nil {
		return fmt.Errorf("failed to soft-delete global protobufs: %w", err)
	}
	return nil
}
