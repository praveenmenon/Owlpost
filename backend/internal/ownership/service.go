// Package ownership handles cross-cutting collection/environment/etc. ownership
// concerns that don't belong in identity (login) or workspace (CRUD):
// permanently deleting a user's local data, and reconciling rows left behind
// under stale session user_ids or a bare owner_sub onto the canonical user_id.
//
// This package intentionally has no dependency on internal/identity: ownership
// operates purely on user_id/sub values handed to it by callers.
package ownership

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
)

// Repository persists ownership mutations: purging a user's local data and
// reconciling/reclaiming rows onto a canonical user_id.
type Repository interface {
	// DeleteLocalData permanently deletes all local Owlpost data owned by
	// userID and/or ownerSub (collections, environments, protobufs,
	// preferences, requests, and the user/identity rows themselves).
	DeleteLocalData(ctx context.Context, userID uuid.UUID, ownerSub string) error

	// ReconcileAndReclaim migrates rows owned by any of staleOwnerIDs onto
	// canonical, then reclaims any rows owned by sub (via owner_sub) onto
	// canonical. It returns per-table counts of migrated rows.
	ReconcileAndReclaim(ctx context.Context, canonical uuid.UUID, sub string, staleOwnerIDs []uuid.UUID) (map[string]int64, error)
}

// Service exposes ownership operations to handlers. It has no knowledge of
// HTTP, sessions, or OIDC — callers resolve user_id/sub themselves.
type Service struct {
	repo   Repository
	logger zerolog.Logger
}

func NewService(repo Repository, logger zerolog.Logger) *Service {
	return &Service{repo: repo, logger: logger}
}

// DeleteLocalData permanently deletes a user's local data. Errors are
// propagated: callers should hard-fail (e.g. return 500) rather than treat
// this as best-effort, since a partial/failed delete should not be reported
// as success to the user.
func (s *Service) DeleteLocalData(ctx context.Context, userID uuid.UUID, ownerSub string) error {
	if s == nil || s.repo == nil {
		return fmt.Errorf("ownership service not configured")
	}
	if err := s.repo.DeleteLocalData(ctx, userID, ownerSub); err != nil {
		return fmt.Errorf("delete local data: %w", err)
	}
	return nil
}

// SyncWorkspaceOwnership reconciles rows left behind under staleOwnerIDs and
// reclaims rows owned by sub onto the canonical user_id. It returns whatever
// error the repository produces; callers treat this as best-effort (e.g. log
// a warning and continue serving the request) rather than hard-failing.
func (s *Service) SyncWorkspaceOwnership(ctx context.Context, canonical uuid.UUID, sub string, staleOwnerIDs []uuid.UUID) error {
	if s == nil || s.repo == nil {
		return fmt.Errorf("ownership service not configured")
	}
	if _, err := s.repo.ReconcileAndReclaim(ctx, canonical, sub, staleOwnerIDs); err != nil {
		return fmt.Errorf("sync workspace ownership: %w", err)
	}
	return nil
}
