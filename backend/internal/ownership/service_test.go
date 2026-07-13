package ownership_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/ownership"
	"github.com/rs/zerolog"
)

type mockRepo struct {
	deleteFn    func(ctx context.Context, userID uuid.UUID, ownerSub string) error
	reconcileFn func(ctx context.Context, canonical uuid.UUID, sub string, staleOwnerIDs []uuid.UUID) (map[string]int64, map[uuid.UUID]map[string]int64, error)
}

func (m *mockRepo) DeleteLocalData(ctx context.Context, userID uuid.UUID, ownerSub string) error {
	return m.deleteFn(ctx, userID, ownerSub)
}

func (m *mockRepo) ReconcileAndReclaim(ctx context.Context, canonical uuid.UUID, sub string, staleOwnerIDs []uuid.UUID) (map[string]int64, map[uuid.UUID]map[string]int64, error) {
	return m.reconcileFn(ctx, canonical, sub, staleOwnerIDs)
}

func TestService_DeleteLocalData_delegates(t *testing.T) {
	userID := uuid.New()
	called := false
	repo := &mockRepo{
		deleteFn: func(ctx context.Context, gotUserID uuid.UUID, gotOwnerSub string) error {
			called = true
			if gotUserID != userID || gotOwnerSub != "auth0|abc" {
				t.Fatalf("unexpected args %s %s", gotUserID, gotOwnerSub)
			}
			return nil
		},
	}
	svc := ownership.NewService(repo, zerolog.Nop())
	if err := svc.DeleteLocalData(context.Background(), userID, "auth0|abc"); err != nil {
		t.Fatal(err)
	}
	if !called {
		t.Fatal("expected repo.DeleteLocalData to be called")
	}
}

func TestService_DeleteLocalData_propagatesError(t *testing.T) {
	boom := errors.New("db down")
	repo := &mockRepo{
		deleteFn: func(ctx context.Context, userID uuid.UUID, ownerSub string) error {
			return boom
		},
	}
	svc := ownership.NewService(repo, zerolog.Nop())
	err := svc.DeleteLocalData(context.Background(), uuid.New(), "auth0|abc")
	if !errors.Is(err, boom) {
		t.Fatalf("expected wrapped boom, got %v", err)
	}
}

func TestService_SyncWorkspaceOwnership_delegates(t *testing.T) {
	canonical := uuid.New()
	stale := []uuid.UUID{uuid.New(), uuid.New()}
	called := false
	wantPerStale := map[uuid.UUID]map[string]int64{
		stale[0]: {"collections": 2},
	}
	repo := &mockRepo{
		reconcileFn: func(ctx context.Context, gotCanonical uuid.UUID, gotSub string, gotStale []uuid.UUID) (map[string]int64, map[uuid.UUID]map[string]int64, error) {
			called = true
			if gotCanonical != canonical || gotSub != "auth0|abc" || len(gotStale) != len(stale) {
				t.Fatalf("unexpected args %s %s %v", gotCanonical, gotSub, gotStale)
			}
			return map[string]int64{"collections": 2}, wantPerStale, nil
		},
	}
	svc := ownership.NewService(repo, zerolog.Nop())
	perStale, err := svc.SyncWorkspaceOwnership(context.Background(), canonical, "auth0|abc", stale)
	if err != nil {
		t.Fatal(err)
	}
	if !called {
		t.Fatal("expected repo.ReconcileAndReclaim to be called")
	}
	if len(perStale) != len(wantPerStale) || perStale[stale[0]]["collections"] != 2 {
		t.Fatalf("unexpected perStale %v", perStale)
	}
}

func TestService_SyncWorkspaceOwnership_returnsRepoError(t *testing.T) {
	boom := errors.New("tx failed")
	repo := &mockRepo{
		reconcileFn: func(ctx context.Context, canonical uuid.UUID, sub string, staleOwnerIDs []uuid.UUID) (map[string]int64, map[uuid.UUID]map[string]int64, error) {
			return nil, nil, boom
		},
	}
	svc := ownership.NewService(repo, zerolog.Nop())
	perStale, err := svc.SyncWorkspaceOwnership(context.Background(), uuid.New(), "auth0|abc", nil)
	if !errors.Is(err, boom) {
		t.Fatalf("expected wrapped boom, got %v", err)
	}
	if perStale != nil {
		t.Fatalf("expected nil perStale on bare error, got %v", perStale)
	}
}

func TestService_SyncWorkspaceOwnership_preservesPartialPerStaleOnError(t *testing.T) {
	boom := errors.New("reclaim failed")
	migratedID := uuid.New()
	partial := map[uuid.UUID]map[string]int64{
		migratedID: {"collections": 3},
	}
	repo := &mockRepo{
		reconcileFn: func(ctx context.Context, canonical uuid.UUID, sub string, staleOwnerIDs []uuid.UUID) (map[string]int64, map[uuid.UUID]map[string]int64, error) {
			return map[string]int64{"collections": 3}, partial, boom
		},
	}
	svc := ownership.NewService(repo, zerolog.Nop())
	perStale, err := svc.SyncWorkspaceOwnership(context.Background(), uuid.New(), "auth0|abc", []uuid.UUID{migratedID})
	if !errors.Is(err, boom) {
		t.Fatalf("expected wrapped boom, got %v", err)
	}
	if perStale[migratedID]["collections"] != 3 {
		t.Fatalf("expected partial perStale preserved on error, got %v", perStale)
	}
}

func TestService_SyncWorkspaceOwnership_omitsFailedStaleIDs(t *testing.T) {
	canonical := uuid.New()
	migratedID := uuid.New()
	failedID := uuid.New()
	repo := &mockRepo{
		reconcileFn: func(ctx context.Context, gotCanonical uuid.UUID, gotSub string, gotStale []uuid.UUID) (map[string]int64, map[uuid.UUID]map[string]int64, error) {
			// Simulate ReconcileAndReclaim swallowing a per-stale reconcile error:
			// migratedID succeeded, failedID is omitted from perStale.
			return map[string]int64{"collections": 1}, map[uuid.UUID]map[string]int64{
				migratedID: {"collections": 1},
			}, nil
		},
	}
	svc := ownership.NewService(repo, zerolog.Nop())
	perStale, err := svc.SyncWorkspaceOwnership(context.Background(), canonical, "auth0|abc", []uuid.UUID{migratedID, failedID})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := perStale[failedID]; ok {
		t.Fatalf("expected failedID to be omitted from perStale, got %v", perStale)
	}
	if perStale[migratedID]["collections"] != 1 {
		t.Fatalf("expected migratedID to be present in perStale, got %v", perStale)
	}
}

func TestService_NilSafe(t *testing.T) {
	var svc *ownership.Service
	if err := svc.DeleteLocalData(context.Background(), uuid.New(), "auth0|abc"); err == nil {
		t.Fatal("expected error for nil service")
	}
	if _, err := svc.SyncWorkspaceOwnership(context.Background(), uuid.New(), "auth0|abc", nil); err == nil {
		t.Fatal("expected error for nil service")
	}
}

func TestService_NilRepo(t *testing.T) {
	svc := ownership.NewService(nil, zerolog.Nop())
	if err := svc.DeleteLocalData(context.Background(), uuid.New(), "auth0|abc"); err == nil {
		t.Fatal("expected error for nil repo")
	}
	if _, err := svc.SyncWorkspaceOwnership(context.Background(), uuid.New(), "auth0|abc", nil); err == nil {
		t.Fatal("expected error for nil repo")
	}
}
