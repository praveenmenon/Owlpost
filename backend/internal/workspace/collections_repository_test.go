package workspace

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/store"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// TestMemoryCollectionsRepository exercises the memory adapter directly
// (as used by store.InMemoryStore, the no-DB path) to confirm it satisfies
// CollectionsRepository and ignores owner params as documented.
func TestMemoryCollectionsRepository(t *testing.T) {
	ctx := context.Background()
	repo := newMemoryCollectionsRepository(store.NewInMemoryStore())

	otherOwner := uuid.New()

	t.Run("CreateAndGet", func(t *testing.T) {
		c := &types.Collection{Name: "Repo Collection"}
		if err := repo.Create(ctx, uuid.New(), "sub-a", c); err != nil {
			t.Fatalf("Create: %v", err)
		}
		if c.ID == "" {
			t.Fatal("expected generated ID")
		}

		// Memory mode has no owner isolation: any owner params should find it.
		got, err := repo.GetByID(ctx, c.ID, otherOwner, "sub-b")
		if err != nil {
			t.Fatalf("GetByID: %v", err)
		}
		if got.Name != "Repo Collection" {
			t.Fatalf("expected name %q, got %q", "Repo Collection", got.Name)
		}
	})

	t.Run("ListByOwnerIgnoresOwner", func(t *testing.T) {
		repo := newMemoryCollectionsRepository(store.NewInMemoryStore())
		if err := repo.Create(ctx, uuid.New(), "sub-a", &types.Collection{Name: "A"}); err != nil {
			t.Fatalf("Create: %v", err)
		}
		if err := repo.Create(ctx, uuid.New(), "sub-b", &types.Collection{Name: "B"}); err != nil {
			t.Fatalf("Create: %v", err)
		}

		list, err := repo.ListByOwner(ctx, uuid.Nil, "")
		if err != nil {
			t.Fatalf("ListByOwner: %v", err)
		}
		if len(list) != 2 {
			t.Fatalf("expected 2 collections regardless of owner, got %d", len(list))
		}
	})

	t.Run("UpdateAndDelete", func(t *testing.T) {
		repo := newMemoryCollectionsRepository(store.NewInMemoryStore())
		c := &types.Collection{Name: "Before"}
		if err := repo.Create(ctx, uuid.Nil, "", c); err != nil {
			t.Fatalf("Create: %v", err)
		}

		c.Name = "After"
		if err := repo.Update(ctx, c, otherOwner, "sub-c"); err != nil {
			t.Fatalf("Update: %v", err)
		}
		got, err := repo.GetByID(ctx, c.ID, uuid.Nil, "")
		if err != nil {
			t.Fatalf("GetByID after update: %v", err)
		}
		if got.Name != "After" {
			t.Fatalf("expected updated name %q, got %q", "After", got.Name)
		}

		if err := repo.Delete(ctx, c.ID, otherOwner, "sub-c"); err != nil {
			t.Fatalf("Delete: %v", err)
		}
		if _, err := repo.GetByID(ctx, c.ID, uuid.Nil, ""); err == nil {
			t.Fatal("expected error getting deleted collection")
		}
	})
}

// TestServiceCollections_MemoryBackend exercises the owner-aware Service
// collection methods end-to-end against the real in-memory store, matching
// how NewService is constructed for the no-DB path today.
func TestServiceCollections_MemoryBackend(t *testing.T) {
	ctx := context.Background()
	svc := NewService(store.NewInMemoryStore())

	owner := uuid.New()
	sub := "auth0|test-user"

	created, err := svc.CreateCollection(ctx, owner, sub, &types.CreateCollectionRequest{
		Name:        "My Collection",
		Description: "desc",
	})
	if err != nil {
		t.Fatalf("CreateCollection: %v", err)
	}
	if created.ID == "" {
		t.Fatal("expected generated collection ID")
	}

	got, err := svc.GetCollection(ctx, created.ID, owner, sub)
	if err != nil {
		t.Fatalf("GetCollection: %v", err)
	}
	if got.Name != "My Collection" {
		t.Fatalf("expected name %q, got %q", "My Collection", got.Name)
	}

	// Memory mode has no owner isolation today, so a different owner can
	// still see/manage the same collection (matches pre-existing behavior).
	list, err := svc.ListCollections(ctx, uuid.New(), "someone-else")
	if err != nil {
		t.Fatalf("ListCollections: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("expected 1 collection, got %d", len(list))
	}

	got.Description = "updated desc"
	if err := svc.UpdateCollection(ctx, owner, sub, got); err != nil {
		t.Fatalf("UpdateCollection: %v", err)
	}
	updated, err := svc.GetCollection(ctx, created.ID, owner, sub)
	if err != nil {
		t.Fatalf("GetCollection after update: %v", err)
	}
	if updated.Description != "updated desc" {
		t.Fatalf("expected updated description, got %q", updated.Description)
	}

	if err := svc.DeleteCollection(ctx, created.ID, owner, sub); err != nil {
		t.Fatalf("DeleteCollection: %v", err)
	}
	if _, err := svc.GetCollection(ctx, created.ID, owner, sub); err == nil {
		t.Fatal("expected error getting deleted collection")
	}
}

func TestParseCollectionID(t *testing.T) {
	valid := uuid.New().String()
	got, err := parseCollectionID(valid)
	if err != nil {
		t.Fatalf("expected valid UUID to parse, got %v", err)
	}
	if got.String() != valid {
		t.Fatalf("expected %s, got %s", valid, got)
	}

	if _, err := parseCollectionID("not-a-uuid"); !errors.Is(err, ErrCollectionNotFound) {
		t.Fatalf("expected ErrCollectionNotFound for malformed id, got %v", err)
	}
	if _, err := parseCollectionID(""); !errors.Is(err, ErrCollectionNotFound) {
		t.Fatalf("expected ErrCollectionNotFound for empty id, got %v", err)
	}
}
