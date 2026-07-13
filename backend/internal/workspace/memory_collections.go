package workspace

import (
	"context"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/store"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// memoryCollectionsRepository adapts store.Store's collection methods to the
// owner-aware CollectionsRepository interface. The no-DB/in-memory path has
// historically had no per-user isolation, so owner params are accepted for
// interface compatibility but do not filter results.
type memoryCollectionsRepository struct {
	store store.Store
}

// newMemoryCollectionsRepository wraps a store.Store as a CollectionsRepository.
func newMemoryCollectionsRepository(s store.Store) *memoryCollectionsRepository {
	return &memoryCollectionsRepository{store: s}
}

func (r *memoryCollectionsRepository) ListByOwner(_ context.Context, _ uuid.UUID, _ string) ([]*types.Collection, error) {
	return r.store.ListCollections()
}

func (r *memoryCollectionsRepository) GetByID(_ context.Context, id string, _ uuid.UUID, _ string) (*types.Collection, error) {
	return r.store.GetCollection(id)
}

func (r *memoryCollectionsRepository) Create(_ context.Context, _ uuid.UUID, _ string, c *types.Collection) error {
	return r.store.CreateCollection(c)
}

func (r *memoryCollectionsRepository) Update(_ context.Context, c *types.Collection, _ uuid.UUID, _ string) error {
	return r.store.UpdateCollection(c)
}

func (r *memoryCollectionsRepository) Delete(_ context.Context, id string, _ uuid.UUID, _ string) error {
	return r.store.DeleteCollection(id)
}
