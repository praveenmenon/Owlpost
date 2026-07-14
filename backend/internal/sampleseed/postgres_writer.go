package sampleseed

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// PostgresWriter implements SeedWriter against PostgreSQL. It is the only
// place in this package that issues SQL.
type PostgresWriter struct {
	pool *pgxpool.Pool
}

// NewPostgresWriter builds a SeedWriter backed by pool.
func NewPostgresWriter(pool *pgxpool.Pool) *PostgresWriter {
	return &PostgresWriter{pool: pool}
}

// querier is satisfied by both *pgxpool.Pool and pgx.Tx, letting the read/
// write helpers below run against either without duplicating SQL per caller.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

func (w *PostgresWriter) hasIsSampleColumn(ctx context.Context) bool {
	var exists bool
	_ = w.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='collections' AND column_name='is_sample')`).Scan(&exists)
	return exists
}

func (w *PostgresWriter) lockOwner(ctx context.Context, tx pgx.Tx, ownerID uuid.UUID, ownerSub string, hasUID bool) {
	if hasUID {
		_, _ = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, ownerID.String())
	} else {
		_, _ = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, ownerSub)
	}
}

// findSampleID resolves the owner's sample collection id by is_sample flag
// (when the migration is applied), falling back to a name match. Works
// against either the pool or an in-flight transaction via querier.
func findSampleID(ctx context.Context, q querier, ownerID uuid.UUID, ownerSub string, hasUID, colExists bool) uuid.UUID {
	var id uuid.UUID
	if hasUID {
		if colExists {
			_ = q.QueryRow(ctx, `SELECT id FROM collections WHERE owner_id=$1 AND is_sample=true LIMIT 1`, ownerID).Scan(&id)
		}
		if id == uuid.Nil {
			_ = q.QueryRow(ctx, `SELECT id FROM collections WHERE owner_id=$1 AND name=$2 LIMIT 1`, ownerID, SampleCollectionName).Scan(&id)
		}
		return id
	}
	if colExists {
		_ = q.QueryRow(ctx, `SELECT id FROM collections WHERE owner_sub=$1 AND is_sample=true LIMIT 1`, ownerSub).Scan(&id)
	}
	if id == uuid.Nil {
		_ = q.QueryRow(ctx, `SELECT id FROM collections WHERE owner_sub=$1 AND name=$2 LIMIT 1`, ownerSub, SampleCollectionName).Scan(&id)
	}
	return id
}

func seedVersion(ctx context.Context, q querier, ownerID uuid.UUID, hasUID bool) int {
	if !hasUID {
		return 1
	}
	var v sql.NullString
	_ = q.QueryRow(ctx, `SELECT text_value FROM preferences WHERE owner_id=$1 AND key=$2`, ownerID, SampleSeedVersionPreferenceKey).Scan(&v)
	if !v.Valid || strings.TrimSpace(v.String) == "" {
		return 1
	}
	n, err := strconv.Atoi(strings.TrimSpace(v.String))
	if err != nil || n < 1 {
		return 1
	}
	return n
}

func setSeedVersion(ctx context.Context, q querier, ownerID uuid.UUID, version int) error {
	if ownerID == uuid.Nil {
		return nil
	}
	_, err := q.Exec(ctx, `INSERT INTO preferences(owner_id,key,text_value) VALUES($1,$2,$3)
		ON CONFLICT (owner_id, key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`,
		ownerID, SampleSeedVersionPreferenceKey, strconv.Itoa(version))
	return err
}

func markSeeded(ctx context.Context, q querier, ownerID uuid.UUID) error {
	if ownerID == uuid.Nil {
		return nil
	}
	_, err := q.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,$2,true)
		ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`,
		ownerID, SampleSeedPreferenceKey)
	return err
}

func nullIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// FindSample implements SeedWriter.
func (w *PostgresWriter) FindSample(ctx context.Context, ownerID uuid.UUID, ownerSub string) (SampleState, error) {
	if w == nil || w.pool == nil {
		return SampleState{}, fmt.Errorf("sampleseed: postgres writer not configured")
	}
	hasUID := ownerID != uuid.Nil
	colExists := w.hasIsSampleColumn(ctx)

	id := findSampleID(ctx, w.pool, ownerID, ownerSub, hasUID, colExists)
	version := seedVersion(ctx, w.pool, ownerID, hasUID)

	return SampleState{CollectionID: id, SeedVersion: version}, nil
}

// IsSeeded implements SeedWriter.
func (w *PostgresWriter) IsSeeded(ctx context.Context, ownerID uuid.UUID) bool {
	if w == nil || w.pool == nil || ownerID == uuid.Nil {
		return false
	}
	var seeded sql.NullBool
	_ = w.pool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key=$2`, ownerID, SampleSeedPreferenceKey).Scan(&seeded)
	return seeded.Valid && seeded.Bool
}

// UpgradeSample implements SeedWriter.
func (w *PostgresWriter) UpgradeSample(ctx context.Context, ownerID uuid.UUID, ownerSub string, collectionID uuid.UUID, fromVersion int, bundle SampleBundle) error {
	if w == nil || w.pool == nil {
		return fmt.Errorf("sampleseed: postgres writer not configured")
	}
	if collectionID == uuid.Nil {
		return nil
	}
	hasUID := ownerID != uuid.Nil
	colExists := w.hasIsSampleColumn(ctx)

	tx, err := w.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	w.lockOwner(ctx, tx, ownerID, ownerSub, hasUID)

	if err := upgradeSampleTx(ctx, tx, collectionID, ownerID, ownerSub, hasUID, fromVersion, bundle, colExists); err != nil {
		return err
	}

	return tx.Commit(ctx)
}

// upgradeSampleTx mirrors the old httpapi upgradeSampleCollectionTx: when the
// stored seed version is behind the bundle version, run the full version
// bump; otherwise only apply lightweight collection upgrades.
func upgradeSampleTx(
	ctx context.Context,
	tx pgx.Tx,
	collectionID uuid.UUID,
	ownerID uuid.UUID,
	ownerSub string,
	hasUID bool,
	fromVersion int,
	bundle SampleBundle,
	colExists bool,
) error {
	if hasUID && fromVersion < bundle.Version {
		_, err := applyVersionUpgrade(ctx, tx, collectionID, ownerID, ownerSub, fromVersion, bundle, colExists)
		return err
	}
	_, err := applyCollectionUpgrades(ctx, tx, collectionID, bundle, colExists)
	return err
}

// InsertSampleBundle implements SeedWriter.
func (w *PostgresWriter) InsertSampleBundle(ctx context.Context, ownerID uuid.UUID, ownerSub string, bundle SampleBundle) (uuid.UUID, bool, error) {
	if w == nil || w.pool == nil {
		return uuid.Nil, false, fmt.Errorf("sampleseed: postgres writer not configured")
	}
	hasUID := ownerID != uuid.Nil
	colExists := w.hasIsSampleColumn(ctx)

	tx, err := w.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	w.lockOwner(ctx, tx, ownerID, ownerSub, hasUID)

	// Re-check seeded within the transaction; a concurrent Ensure call may
	// have already committed by the time we acquired the lock.
	if hasUID {
		var seeded sql.NullBool
		_ = tx.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key=$2`, ownerID, SampleSeedPreferenceKey).Scan(&seeded)
		if seeded.Valid && seeded.Bool {
			return uuid.Nil, false, tx.Commit(ctx)
		}
	}

	// Check whether a sample collection already exists (race with a
	// concurrent Ensure, or a legacy row without the seeded preference set).
	sampleColID := findSampleID(ctx, tx, ownerID, ownerSub, hasUID, colExists)
	if sampleColID != uuid.Nil {
		// Match the pre-refactor insert race path: run the full upgrade
		// (version bump + request upserts when behind) before marking seeded.
		// applyCollectionUpgrades alone would leave missing requests in place
		// and never persist the seed-version preference.
		fromVersion := seedVersion(ctx, tx, ownerID, hasUID)
		if err := upgradeSampleTx(ctx, tx, sampleColID, ownerID, ownerSub, hasUID, fromVersion, bundle, colExists); err != nil {
			return uuid.Nil, false, err
		}
		if err := markSeeded(ctx, tx, ownerID); err != nil {
			return uuid.Nil, false, err
		}
		return sampleColID, false, tx.Commit(ctx)
	}

	colID := uuid.New()
	if err := insertSampleCollection(ctx, tx, colID, ownerID, ownerSub, hasUID, colExists, bundle); err != nil {
		return uuid.Nil, false, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO collection_protobufs (collection_id, name, content) VALUES ($1,$2,$3)`, colID, bundle.ProtoFilename, bundle.ProtoContent); err != nil {
		return uuid.Nil, false, err
	}
	for _, r := range bundle.Requests {
		if err := upsertRequest(ctx, tx, colID, r, ownerSub, ownerID); err != nil {
			return uuid.Nil, false, fmt.Errorf("insert sample request %q: %w", r.Name, err)
		}
	}
	if err := markSeeded(ctx, tx, ownerID); err != nil {
		return uuid.Nil, false, err
	}
	if err := setSeedVersion(ctx, tx, ownerID, bundle.Version); err != nil {
		return uuid.Nil, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return uuid.Nil, false, err
	}
	return colID, true, nil
}

func insertSampleCollection(ctx context.Context, tx pgx.Tx, colID, ownerID uuid.UUID, ownerSub string, hasUID, colExists bool, bundle SampleBundle) error {
	desc := sql.NullString{String: bundle.Description, Valid: true}
	if hasUID {
		if colExists {
			_, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, is_sample, owner_id, owner_sub) VALUES ($1,$2,$3,true,$4,$5)`, colID, bundle.Name, desc, ownerID, ownerSub)
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, owner_id, owner_sub) VALUES ($1,$2,$3,$4,$5)`, colID, bundle.Name, desc, ownerID, ownerSub)
		return err
	}
	if colExists {
		_, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, is_sample, owner_sub) VALUES ($1,$2,$3,true,$4)`, colID, bundle.Name, desc, ownerSub)
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, owner_sub) VALUES ($1,$2,$3,$4)`, colID, bundle.Name, desc, ownerSub)
	return err
}

// applyCollectionUpgrades backfills is_sample, patches missing
// error_response_message_fqmn on template requests, and replaces a known
// stale-stock demo.proto. It does not touch the seed-version preference —
// that only happens on an explicit version bump (applyVersionUpgrade).
func applyCollectionUpgrades(ctx context.Context, tx pgx.Tx, collectionID uuid.UUID, bundle SampleBundle, colExists bool) (bool, error) {
	if colExists {
		_, _ = tx.Exec(ctx, `UPDATE collections SET is_sample=true WHERE id=$1`, collectionID)
	}

	for _, r := range bundle.Requests {
		if r.ErrorResponseFQMN != "" {
			_, _ = tx.Exec(ctx, `
				UPDATE requests
				SET error_response_message_fqmn = $1
				WHERE collection_id = $2
				  AND name = $3
				  AND verb = $4
				  AND url = $5
				  AND (error_response_message_fqmn IS NULL OR error_response_message_fqmn = '')
			`, r.ErrorResponseFQMN, collectionID, r.Name, r.Method, r.URL)
		}
	}

	var protoContent string
	if err := tx.QueryRow(ctx, `SELECT content FROM collection_protobufs WHERE collection_id=$1 AND name=$2`, collectionID, bundle.ProtoFilename).Scan(&protoContent); err != nil {
		return false, nil
	}

	if !DemoProtoIsKnownStaleStock(protoContent) {
		return false, nil
	}

	if _, err := tx.Exec(ctx, `UPDATE collection_protobufs SET content=$1 WHERE collection_id=$2 AND name=$3`, bundle.ProtoContent, collectionID, bundle.ProtoFilename); err != nil {
		return false, err
	}
	return true, nil
}

// applyVersionUpgrade brings a sample collection from fromVersion up to
// bundle.Version: replaces a replaceable stale demo.proto (inserting it if
// somehow missing), upserts every template request, and persists the new
// seed version preference.
func applyVersionUpgrade(
	ctx context.Context,
	tx pgx.Tx,
	collectionID uuid.UUID,
	ownerID uuid.UUID,
	ownerSub string,
	fromVersion int,
	bundle SampleBundle,
	colExists bool,
) (bool, error) {
	if fromVersion >= bundle.Version {
		return false, nil
	}

	if colExists {
		_, _ = tx.Exec(ctx, `UPDATE collections SET is_sample=true WHERE id=$1`, collectionID)
	}

	protoUpdated := false
	var protoContent string
	err := tx.QueryRow(ctx, `SELECT content FROM collection_protobufs WHERE collection_id=$1 AND name=$2`, collectionID, bundle.ProtoFilename).Scan(&protoContent)
	switch {
	case err == nil:
		if DemoProtoIsReplaceableStock(protoContent) {
			if _, err := tx.Exec(ctx, `UPDATE collection_protobufs SET content=$1 WHERE collection_id=$2 AND name=$3`, bundle.ProtoContent, collectionID, bundle.ProtoFilename); err != nil {
				return false, err
			}
			protoUpdated = true
		}
	case errors.Is(err, pgx.ErrNoRows):
		if _, err := tx.Exec(ctx, `INSERT INTO collection_protobufs (collection_id, name, content) VALUES ($1,$2,$3)`, collectionID, bundle.ProtoFilename, bundle.ProtoContent); err != nil {
			return false, err
		}
		protoUpdated = true
	default:
		return false, err
	}

	for _, r := range bundle.Requests {
		if err := upsertRequest(ctx, tx, collectionID, r, ownerSub, ownerID); err != nil {
			return false, err
		}
	}

	if ownerID != uuid.Nil {
		if err := setSeedVersion(ctx, tx, ownerID, bundle.Version); err != nil {
			return false, err
		}
	}

	return protoUpdated, nil
}

func upsertRequest(ctx context.Context, tx pgx.Tx, collectionID uuid.UUID, r RequestSpec, ownerSub string, ownerID uuid.UUID) error {
	hdrJSON, _ := json.Marshal(r.Headers)
	bodyJSON, _ := json.Marshal(r.BodyModel)

	var existingID uuid.UUID
	err := tx.QueryRow(ctx, `
		SELECT id FROM requests
		WHERE collection_id=$1 AND name=$2 AND verb=$3 AND url=$4
		LIMIT 1
	`, collectionID, r.Name, r.Method, r.URL).Scan(&existingID)
	if err == nil {
		_, err = tx.Exec(ctx, `
			UPDATE requests SET
				headers=$1::jsonb,
				body_model=$2::jsonb,
				proto_message_fqmn=$3,
				response_message_fqmn=$4,
				error_response_message_fqmn=$5,
				timeout_ms=$6
			WHERE id=$7
		`,
			string(hdrJSON), string(bodyJSON),
			nullIfEmpty(r.ProtoMessageFQMN), nullIfEmpty(r.ResponseFQMN), nullIfEmpty(r.ErrorResponseFQMN),
			r.TimeoutMS, existingID,
		)
		return err
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}

	reqID := uuid.New()
	hasUID := ownerID != uuid.Nil
	_, err = tx.Exec(ctx, `
		INSERT INTO requests (
			id, collection_id, name, verb, url,
			headers, body_model,
			proto_message_fqmn, response_message_fqmn, error_response_message_fqmn,
			timeout_ms, owner_sub, owner_id
		) VALUES (
			$1,$2,$3,$4,$5,
			$6::jsonb,$7::jsonb,
			$8,$9,$10,
			$11,$12,$13
		)
	`,
		reqID, collectionID, r.Name, r.Method, r.URL,
		string(hdrJSON), string(bodyJSON),
		nullIfEmpty(r.ProtoMessageFQMN), nullIfEmpty(r.ResponseFQMN), nullIfEmpty(r.ErrorResponseFQMN),
		r.TimeoutMS, ownerSub, func() any {
			if hasUID {
				return ownerID
			}
			return nil
		}(),
	)
	return err
}
