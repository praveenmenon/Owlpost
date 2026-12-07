package workspace

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/rs/zerolog"
	"golang.org/x/sync/singleflight"
)

// ErrCollectionNotFound is returned when a collection is missing or not
// visible to the requesting owner.
var ErrCollectionNotFound = errors.New("collection not found")

// PostgresCollectionsRepository implements CollectionsRepository against a
// Postgres pool, scoping every query by owner (owner_id or legacy owner_sub).
type PostgresCollectionsRepository struct {
	pool   *pgxpool.Pool
	logger zerolog.Logger

	// Positive probe results are sticky in hasIsSample/hasRPCStats/hasImportedFrom;
	// misses and probe errors are not. singleflight only deduplicates concurrent
	// in-flight probes (it does not memoize results), so migrations applied after
	// process start are still discovered on a later request.
	hasIsSample     atomic.Bool
	hasRPCStats     atomic.Bool
	hasImportedFrom atomic.Bool
	schemaSF        singleflight.Group
}

// NewPostgresCollectionsRepository builds a CollectionsRepository backed by pool.
func NewPostgresCollectionsRepository(pool *pgxpool.Pool, logger zerolog.Logger) *PostgresCollectionsRepository {
	return &PostgresCollectionsRepository{pool: pool, logger: logger}
}

// collectionsOwnerWhereSQL returns the owner predicate used across all
// collections queries, matching httpapi's collectionOwnerWhereSQL("", ...).
func collectionsOwnerWhereSQL(uidParam, subParam int) string {
	return fmt.Sprintf("(owner_id = $%d OR (owner_sub = $%d AND owner_sub <> ''))", uidParam, subParam)
}

// parseCollectionID returns ErrCollectionNotFound for non-UUID ids so path
// lookups match the historical handler behavior (404, not 500 from Postgres
// "invalid input syntax for type uuid").
func parseCollectionID(id string) (uuid.UUID, error) {
	parsed, err := uuid.Parse(strings.TrimSpace(id))
	if err != nil {
		return uuid.Nil, ErrCollectionNotFound
	}
	return parsed, nil
}

func (r *PostgresCollectionsRepository) probeColumn(ctx context.Context, column string) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM information_schema.columns
			WHERE table_schema = current_schema()
			  AND table_name = 'collections'
			  AND column_name = $1
		)`, column).Scan(&exists)
	return exists, err
}

// schemaProbeTimeout bounds information_schema probes that run under
// singleflight. They must not inherit a caller's request ctx: the first
// coalesced request's cancel would abort discovery for every waiter.
const schemaProbeTimeout = 5 * time.Second

type schemaColumnProbe func(ctx context.Context) (bool, error)

// checkSchemaColumn probes information_schema for a collections column. Only a
// positive hit is sticky; misses and probe errors are retried on later calls.
// Concurrent probes for the same key coalesce via singleflight.
func checkSchemaColumn(
	sf *singleflight.Group,
	key string,
	sticky *atomic.Bool,
	probe schemaColumnProbe,
	logger zerolog.Logger,
	logLabel string,
) bool {
	if sticky.Load() {
		return true
	}
	v, err, _ := sf.Do(key, func() (any, error) {
		if sticky.Load() {
			return true, nil
		}
		probeCtx, cancel := context.WithTimeout(context.Background(), schemaProbeTimeout)
		defer cancel()
		exists, err := probe(probeCtx)
		if err != nil {
			logger.Warn().Err(err).Str("column", logLabel).Msg("failed to probe collections column")
			return false, err
		}
		if exists {
			sticky.Store(true)
		}
		return exists, nil
	})
	if err != nil {
		return false
	}
	ok, _ := v.(bool)
	return ok
}

func (r *PostgresCollectionsRepository) hasIsSampleColumn() bool {
	return checkSchemaColumn(
		&r.schemaSF,
		"is_sample",
		&r.hasIsSample,
		func(ctx context.Context) (bool, error) { return r.probeColumn(ctx, "is_sample") },
		r.logger,
		"is_sample",
	)
}

func (r *PostgresCollectionsRepository) hasRPCStatsColumns() bool {
	return checkSchemaColumn(
		&r.schemaSF,
		"rpc_method_count",
		&r.hasRPCStats,
		func(ctx context.Context) (bool, error) { return r.probeColumn(ctx, "rpc_method_count") },
		r.logger,
		"rpc_method_count",
	)
}

func (r *PostgresCollectionsRepository) hasImportedFromColumn() bool {
	return checkSchemaColumn(
		&r.schemaSF,
		"imported_from",
		&r.hasImportedFrom,
		func(ctx context.Context) (bool, error) { return r.probeColumn(ctx, "imported_from") },
		r.logger,
		"imported_from",
	)
}

func parseImportedFromJSON(raw []byte) *types.ImportedFrom {
	if len(raw) == 0 {
		return nil
	}
	var out types.ImportedFrom
	if err := json.Unmarshal(raw, &out); err != nil || strings.TrimSpace(out.SourceID) == "" {
		return nil
	}
	if out.TrustedHosts == nil {
		out.TrustedHosts = []string{}
	}
	return &out
}

func marshalImportedFrom(from *types.ImportedFrom) []byte {
	if from == nil || strings.TrimSpace(from.SourceID) == "" {
		return nil
	}
	cp := *from
	if cp.TrustedHosts == nil {
		cp.TrustedHosts = []string{}
	}
	b, err := json.Marshal(cp)
	if err != nil {
		return nil
	}
	return b
}

// ListByOwner returns collections visible to ownerID/ownerSub. Requests are
// left empty; callers that need them attach via their own loader (httpapi
// keeps this responsibility for now since it owns the requests table compat
// logic).
func (r *PostgresCollectionsRepository) ListByOwner(ctx context.Context, ownerID uuid.UUID, ownerSub string) ([]*types.Collection, error) {
	ownerWhere := collectionsOwnerWhereSQL(1, 2)
	colExists := r.hasIsSampleColumn()
	hasRPCStats := colExists && r.hasRPCStatsColumns()
	hasImported := r.hasImportedFromColumn()

	var rows pgx.Rows
	var err error
	if colExists {
		if hasRPCStats && hasImported {
			rows, err = r.pool.Query(ctx,
				`SELECT id, name, description, is_sample, created_at, rpc_method_count, protos_ready, imported_from FROM collections WHERE `+ownerWhere+` ORDER BY created_at ASC`,
				ownerID, ownerSub)
		} else if hasRPCStats {
			rows, err = r.pool.Query(ctx,
				`SELECT id, name, description, is_sample, created_at, rpc_method_count, protos_ready FROM collections WHERE `+ownerWhere+` ORDER BY created_at ASC`,
				ownerID, ownerSub)
		} else if hasImported {
			rows, err = r.pool.Query(ctx,
				`SELECT id, name, description, is_sample, created_at, imported_from FROM collections WHERE `+ownerWhere+` ORDER BY created_at ASC`,
				ownerID, ownerSub)
		} else {
			rows, err = r.pool.Query(ctx,
				`SELECT id, name, description, is_sample, created_at FROM collections WHERE `+ownerWhere+` ORDER BY created_at ASC`,
				ownerID, ownerSub)
		}
	} else {
		r.logger.Warn().Msg("Migration not applied - using old query without is_sample")
		rows, err = r.pool.Query(ctx,
			`SELECT id, name, description, created_at FROM collections WHERE `+ownerWhere+` ORDER BY created_at ASC`,
			ownerID, ownerSub)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	collections := make([]*types.Collection, 0)
	for rows.Next() {
		var id uuid.UUID
		var name string
		var desc sql.NullString
		var isSample bool
		var createdAt time.Time
		var rpcMethodCount int
		protosReady := true
		var importedRaw []byte
		var scanErr error
		if colExists {
			if hasRPCStats && hasImported {
				scanErr = rows.Scan(&id, &name, &desc, &isSample, &createdAt, &rpcMethodCount, &protosReady, &importedRaw)
			} else if hasRPCStats {
				scanErr = rows.Scan(&id, &name, &desc, &isSample, &createdAt, &rpcMethodCount, &protosReady)
			} else if hasImported {
				scanErr = rows.Scan(&id, &name, &desc, &isSample, &createdAt, &importedRaw)
			} else {
				scanErr = rows.Scan(&id, &name, &desc, &isSample, &createdAt)
			}
		} else {
			scanErr = rows.Scan(&id, &name, &desc, &createdAt)
			isSample = false
		}
		if scanErr != nil {
			continue
		}
		col := &types.Collection{
			ID:           id.String(),
			Name:         name,
			Description:  desc.String,
			IsSample:     isSample,
			ProtoRoots:   []string{},
			Variables:    map[string]string{},
			Requests:     []*types.Request{},
			ImportedFrom: parseImportedFromJSON(importedRaw),
			CreatedAt:    createdAt,
			UpdatedAt:    createdAt,
		}
		if hasRPCStats {
			// HttpRequestCount/ItemCount are recomputed by the caller once
			// requests are loaded; RpcMethodCount/ProtosReady are the durable
			// values persisted on the row.
			col.Stats = &types.CollectionStats{RpcMethodCount: rpcMethodCount, ProtosReady: protosReady}
		}
		collections = append(collections, col)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return collections, nil
}

// GetByID returns a single collection visible to ownerID/ownerSub.
func (r *PostgresCollectionsRepository) GetByID(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string) (*types.Collection, error) {
	collectionID, err := parseCollectionID(id)
	if err != nil {
		return nil, err
	}
	ownerWhere := collectionsOwnerWhereSQL(2, 3)
	colExists := r.hasIsSampleColumn()
	hasImported := r.hasImportedFromColumn()

	var uuidID uuid.UUID
	var name string
	var desc sql.NullString
	var isSample bool
	var createdAt time.Time
	var importedRaw []byte
	if colExists && hasImported {
		row := r.pool.QueryRow(ctx,
			`SELECT id, name, description, is_sample, created_at, imported_from FROM collections WHERE id=$1 AND `+ownerWhere,
			collectionID, ownerID, ownerSub)
		err = row.Scan(&uuidID, &name, &desc, &isSample, &createdAt, &importedRaw)
	} else if colExists {
		row := r.pool.QueryRow(ctx,
			`SELECT id, name, description, is_sample, created_at FROM collections WHERE id=$1 AND `+ownerWhere,
			collectionID, ownerID, ownerSub)
		err = row.Scan(&uuidID, &name, &desc, &isSample, &createdAt)
	} else {
		row := r.pool.QueryRow(ctx,
			`SELECT id, name, description, created_at FROM collections WHERE id=$1 AND `+ownerWhere,
			collectionID, ownerID, ownerSub)
		err = row.Scan(&uuidID, &name, &desc, &createdAt)
		isSample = false
	}
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrCollectionNotFound
		}
		return nil, err
	}
	return &types.Collection{
		ID:           uuidID.String(),
		Name:         name,
		Description:  desc.String,
		IsSample:     isSample,
		ProtoRoots:   []string{},
		Variables:    map[string]string{},
		Requests:     []*types.Request{},
		ImportedFrom: parseImportedFromJSON(importedRaw),
		CreatedAt:    createdAt,
		UpdatedAt:    createdAt,
	}, nil
}

// Create inserts c, generating an ID and timestamps when unset.
func (r *PostgresCollectionsRepository) Create(ctx context.Context, ownerID uuid.UUID, ownerSub string, c *types.Collection) error {
	if strings.TrimSpace(c.ID) == "" {
		c.ID = uuid.New().String()
	}
	id, err := uuid.Parse(c.ID)
	if err != nil {
		return fmt.Errorf("parse collection id: %w", err)
	}
	now := time.Now()
	if c.CreatedAt.IsZero() {
		c.CreatedAt = now
	}
	if c.UpdatedAt.IsZero() {
		c.UpdatedAt = now
	}

	var desc sql.NullString
	if strings.TrimSpace(c.Description) != "" {
		desc = sql.NullString{String: c.Description, Valid: true}
	}

	if c.ImportedFrom != nil && strings.TrimSpace(c.ImportedFrom.SourceID) != "" && !r.hasImportedFromColumn() {
		return fmt.Errorf("imported collection provenance cannot be stored")
	}
	if r.hasImportedFromColumn() {
		importedJSON := marshalImportedFrom(c.ImportedFrom)
		if _, err := r.pool.Exec(ctx,
			`INSERT INTO collections (id, name, description, owner_id, owner_sub, imported_from) VALUES ($1,$2,$3,$4,$5,$6)`,
			id, c.Name, desc, ownerID, ownerSub, importedJSON,
		); err != nil {
			return fmt.Errorf("insert collection: %w", err)
		}
		return nil
	}
	if _, err := r.pool.Exec(ctx,
		`INSERT INTO collections (id, name, description, owner_id, owner_sub) VALUES ($1,$2,$3,$4,$5)`,
		id, c.Name, desc, ownerID, ownerSub,
	); err != nil {
		return fmt.Errorf("insert collection: %w", err)
	}
	return nil
}

// AddTrustedHosts appends hosts to imported_from.trustedHosts for an owned collection.
// It never clears or replaces imported_from itself.
func (r *PostgresCollectionsRepository) AddTrustedHosts(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string, hosts []string) error {
	if !r.hasImportedFromColumn() {
		return fmt.Errorf("imported_from column not available")
	}
	collectionID, err := parseCollectionID(id)
	if err != nil {
		return err
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin trusted hosts update: %w", err)
	}
	defer tx.Rollback(ctx)

	ownerWhere := collectionsOwnerWhereSQL(2, 3)
	var raw []byte
	err = tx.QueryRow(ctx,
		`SELECT imported_from FROM collections WHERE id=$1 AND `+ownerWhere+` FOR UPDATE`,
		collectionID, ownerID, ownerSub,
	).Scan(&raw)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrCollectionNotFound
		}
		return fmt.Errorf("lock trusted hosts: %w", err)
	}
	imported := parseImportedFromJSON(raw)
	if imported == nil {
		return fmt.Errorf("collection is not imported")
	}
	seen := map[string]bool{}
	for _, h := range imported.TrustedHosts {
		seen[strings.ToLower(strings.TrimSpace(h))] = true
	}
	for _, h := range hosts {
		h = strings.TrimSpace(h)
		if h == "" || strings.ContainsAny(h, "/ \\") {
			continue
		}
		key := strings.ToLower(h)
		if seen[key] {
			continue
		}
		seen[key] = true
		imported.TrustedHosts = append(imported.TrustedHosts, h)
	}
	ct, err := tx.Exec(ctx,
		`UPDATE collections SET imported_from=$2 WHERE id=$1 AND `+collectionsOwnerWhereSQL(3, 4),
		collectionID, marshalImportedFrom(imported), ownerID, ownerSub)
	if err != nil {
		return fmt.Errorf("update trusted hosts: %w", err)
	}
	if ct.RowsAffected() == 0 {
		return ErrCollectionNotFound
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit trusted hosts: %w", err)
	}
	return nil
}

// Update updates c's name/description, scoped to ownerID/ownerSub.
func (r *PostgresCollectionsRepository) Update(ctx context.Context, c *types.Collection, ownerID uuid.UUID, ownerSub string) error {
	collectionID, err := parseCollectionID(c.ID)
	if err != nil {
		return err
	}
	var desc sql.NullString
	if strings.TrimSpace(c.Description) != "" {
		desc = sql.NullString{String: c.Description, Valid: true}
	}
	ownerWhere := collectionsOwnerWhereSQL(4, 5)
	ct, err := r.pool.Exec(ctx,
		`UPDATE collections SET name=$2, description=$3 WHERE id=$1 AND `+ownerWhere,
		collectionID, c.Name, desc, ownerID, ownerSub)
	if err != nil {
		return fmt.Errorf("update collection: %w", err)
	}
	if ct.RowsAffected() == 0 {
		return ErrCollectionNotFound
	}
	return nil
}

// Delete removes the collection identified by id, scoped to ownerID/ownerSub.
func (r *PostgresCollectionsRepository) Delete(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string) error {
	collectionID, err := parseCollectionID(id)
	if err != nil {
		return err
	}
	ownerWhere := collectionsOwnerWhereSQL(2, 3)
	ct, err := r.pool.Exec(ctx,
		`DELETE FROM collections WHERE id=$1 AND `+ownerWhere,
		collectionID, ownerID, ownerSub)
	if err != nil {
		return fmt.Errorf("delete collection: %w", err)
	}
	if ct.RowsAffected() == 0 {
		return ErrCollectionNotFound
	}
	return nil
}
