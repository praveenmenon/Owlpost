package ownership

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
)

// ErrStaleOwnerDifferentIdentity is returned when a stale owner_id is linked
// to a different OIDC subject than the current user. Callers must omit that
// stale ID from the "reconciled" set so it is not dropped from the session
// retry queue (and so foreign-identity data is never claimed as migrated).
var ErrStaleOwnerDifferentIdentity = errors.New("stale owner linked to a different identity")

// PostgresRepository implements Repository against PostgreSQL.
type PostgresRepository struct {
	pool   *pgxpool.Pool
	logger zerolog.Logger
}

func NewPostgresRepository(pool *pgxpool.Pool, logger zerolog.Logger) *PostgresRepository {
	return &PostgresRepository{pool: pool, logger: logger}
}

// DeleteLocalData permanently deletes all local Owlpost data owned by userID
// and/or ownerSub. The caller's Auth0 (or other IdP) account is untouched.
func (r *PostgresRepository) DeleteLocalData(ctx context.Context, userID uuid.UUID, ownerSub string) error {
	if r == nil || r.pool == nil {
		return errors.New("ownership repository not configured")
	}

	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Clean up optional dependency table (no FK). Matches prior handler: ignore errors.
	if userID != uuid.Nil {
		_, _ = tx.Exec(ctx, `DELETE FROM collection_proto_deps WHERE collection_id IN (SELECT id FROM collections WHERE owner_id=$1 OR owner_sub=$2)`, userID, ownerSub)
	} else {
		_, _ = tx.Exec(ctx, `DELETE FROM collection_proto_deps WHERE collection_id IN (SELECT id FROM collections WHERE owner_sub=$1)`, ownerSub)
	}

	if userID != uuid.Nil {
		// Collections delete is hard-fail (same as authDeleteAccount).
		if _, err := tx.Exec(ctx, `DELETE FROM collections WHERE owner_id=$1 OR owner_sub=$2`, userID, ownerSub); err != nil {
			return err
		}
		_, _ = tx.Exec(ctx, `DELETE FROM environments WHERE owner_id=$1 OR owner_sub=$2`, userID, ownerSub)
		_, _ = tx.Exec(ctx, `DELETE FROM preferences WHERE owner_id=$1`, userID)
		_, _ = tx.Exec(ctx, `DELETE FROM protobufs WHERE owner_id=$1`, userID)

		// Delete user records last.
		_, _ = tx.Exec(ctx, `DELETE FROM user_identities WHERE user_id=$1`, userID)
		_, _ = tx.Exec(ctx, `DELETE FROM users WHERE id=$1`, userID)
	} else {
		// Best-effort for legacy rows that only have owner_sub.
		if _, err := tx.Exec(ctx, `DELETE FROM collections WHERE owner_sub=$1`, ownerSub); err != nil {
			return err
		}
		_, _ = tx.Exec(ctx, `DELETE FROM environments WHERE owner_sub=$1`, ownerSub)
	}

	return tx.Commit(ctx)
}

// ReconcileAndReclaim migrates rows owned by any of staleOwnerIDs onto
// canonical (reconcileStaleSessionUserID logic, once per stale ID), then
// reclaims rows owned by sub via owner_sub onto canonical
// (reclaimCollectionsByOwnerSub logic, once). Stats are aggregated across all
// steps and also broken out per stale ID so callers can tell which stale IDs
// actually migrated (a failed per-stale reconcile is omitted from perStale,
// not merely zero, so it can be distinguished from "nothing to migrate").
// Returns (nil, nil, nil) if canonical is nil or nothing was migrated.
func (r *PostgresRepository) ReconcileAndReclaim(ctx context.Context, canonical uuid.UUID, sub string, staleOwnerIDs []uuid.UUID) (map[string]int64, map[uuid.UUID]map[string]int64, error) {
	if r == nil || r.pool == nil || canonical == uuid.Nil {
		return nil, nil, nil
	}

	stats := map[string]int64{}
	perStale := map[uuid.UUID]map[string]int64{}
	// Match resolveAuthUser: per-stale reconcile failures are logged and skipped so
	// remaining candidates and owner_sub reclaim still run. Failed IDs are omitted
	// from perStale so the caller knows to retry them rather than treating them as
	// fully reconciled.
	for _, staleID := range staleOwnerIDs {
		migrated, err := r.reconcileStaleOwnerID(ctx, staleID, canonical, sub)
		if err != nil {
			r.logger.Warn().Err(err).
				Str("staleUserID", staleID.String()).
				Str("canonicalUserID", canonical.String()).
				Msg("ownership: stale owner reconcile failed")
			continue
		}
		perStale[staleID] = migrated
		for k, v := range migrated {
			stats[k] += v
		}
	}

	// Soft-fail reclaim like the old resolveAuthUser path: a reclaim error must
	// not discard perStale, or the caller would skip session cleanup for stale
	// IDs that already migrated successfully and leave them stuck forever.
	reclaimed, err := r.reclaimCollectionsByOwnerSub(ctx, canonical, sub)
	if err != nil {
		r.logger.Warn().Err(err).
			Str("canonicalUserID", canonical.String()).
			Str("sub", sub).
			Msg("ownership: owner_sub reclaim failed")
	} else {
		for k, v := range reclaimed {
			stats[k] += v
		}
	}

	if len(stats) == 0 {
		return nil, perStale, nil
	}
	return stats, perStale, nil
}

// reconcileStaleOwnerID moves rows owned by a stale user_id to the canonical
// user when the stale UUID is not linked to a different identity subject.
// Mirrors httpapi.reconcileStaleSessionUserID.
func (r *PostgresRepository) reconcileStaleOwnerID(ctx context.Context, staleOwnerID, canonical uuid.UUID, sub string) (map[string]int64, error) {
	if staleOwnerID == uuid.Nil || canonical == uuid.Nil || staleOwnerID == canonical {
		return nil, nil
	}

	var staleIdentitySub string
	err := r.pool.QueryRow(ctx, `
		SELECT provider || '|' || subject
		  FROM user_identities
		 WHERE user_id=$1
		 LIMIT 1`, staleOwnerID).Scan(&staleIdentitySub)
	if err == nil && staleIdentitySub != sub {
		// Do not return success: ReconcileAndReclaim would put this ID in
		// perStale and the session retry queue would drop it while rows stay
		// under the other identity. Returning an error omits it from perStale
		// so resolveAuthUser / auth callback keep retrying (and never migrate
		// foreign-owned data).
		return nil, ErrStaleOwnerDifferentIdentity
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	migrated := map[string]int64{}
	runWithSub := func(label, sql string) error {
		tag, e := tx.Exec(ctx, sql, staleOwnerID, canonical, sub)
		if e != nil {
			return e
		}
		migrated[label] = tag.RowsAffected()
		return nil
	}
	runOwnerOnly := func(label, sql string) error {
		tag, e := tx.Exec(ctx, sql, staleOwnerID, canonical)
		if e != nil {
			return e
		}
		migrated[label] = tag.RowsAffected()
		return nil
	}

	ownerSubSet := `CASE WHEN owner_sub = '' OR owner_sub IS NULL THEN $3 ELSE owner_sub END`
	if err := runWithSub("collections", `UPDATE collections SET owner_id=$2, owner_sub=`+ownerSubSet+` WHERE owner_id=$1`); err != nil {
		return nil, err
	}
	if err := runWithSub("environments", `UPDATE environments SET owner_id=$2, owner_sub=`+ownerSubSet+` WHERE owner_id=$1`); err != nil {
		return nil, err
	}
	if err := runOwnerOnly("protobufs", `UPDATE protobufs SET owner_id=$2 WHERE owner_id=$1`); err != nil {
		return nil, err
	}
	if err := runOwnerOnly("preferences", `UPDATE preferences SET owner_id=$2 WHERE owner_id=$1`); err != nil {
		return nil, err
	}
	if err := runOwnerOnly("requests", `UPDATE requests SET owner_id=$2 WHERE owner_id=$1`); err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return migrated, nil
}

// reclaimCollectionsByOwnerSub reassigns collections owned by sub (owner_sub)
// onto canonical. Mirrors httpapi.reclaimCollectionsByOwnerSub.
func (r *PostgresRepository) reclaimCollectionsByOwnerSub(ctx context.Context, canonical uuid.UUID, sub string) (map[string]int64, error) {
	if canonical == uuid.Nil || strings.TrimSpace(sub) == "" {
		return nil, nil
	}
	tag, err := r.pool.Exec(ctx, `
		UPDATE collections
		   SET owner_id = $1
		 WHERE owner_sub = $2
		   AND owner_sub <> ''
		   AND owner_id IS DISTINCT FROM $1`, canonical, sub)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, nil
	}
	return map[string]int64{"collections_by_sub": tag.RowsAffected()}, nil
}
