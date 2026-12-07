package workspace

import (
	"context"
	"fmt"
	"strings"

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
	c, err := r.store.GetCollection(id)
	if err != nil {
		return nil, ErrCollectionNotFound
	}
	return c, nil
}

func (r *memoryCollectionsRepository) Create(_ context.Context, _ uuid.UUID, _ string, c *types.Collection) error {
	return r.store.CreateCollection(c)
}

func (r *memoryCollectionsRepository) Update(_ context.Context, c *types.Collection, _ uuid.UUID, _ string) error {
	// store.Store's only failure mode for Update is "not found"; normalize to
	// the shared sentinel so callers get consistent 404 handling regardless
	// of backend.
	if err := r.store.UpdateCollection(c); err != nil {
		return ErrCollectionNotFound
	}
	return nil
}

func (r *memoryCollectionsRepository) Delete(_ context.Context, id string, _ uuid.UUID, _ string) error {
	if err := r.store.DeleteCollection(id); err != nil {
		return ErrCollectionNotFound
	}
	return nil
}

func (r *memoryCollectionsRepository) AddTrustedHosts(_ context.Context, id string, _ uuid.UUID, _ string, hosts []string) error {
	mut, ok := r.store.(interface {
		MutateCollection(id string, fn func(*types.Collection) error) error
	})
	if !ok {
		return fmt.Errorf("collection store cannot update trusted hosts safely")
	}
	err := mut.MutateCollection(id, func(c *types.Collection) error {
		if c.ImportedFrom == nil {
			return fmt.Errorf("collection is not imported")
		}
		seen := map[string]bool{}
		for _, h := range c.ImportedFrom.TrustedHosts {
			seen[strings.ToLower(strings.TrimSpace(h))] = true
		}
		next := append([]string(nil), c.ImportedFrom.TrustedHosts...)
		for _, h := range hosts {
			h = strings.TrimSpace(h)
			if h == "" {
				continue
			}
			key := strings.ToLower(h)
			if seen[key] {
				continue
			}
			seen[key] = true
			next = append(next, h)
		}
		c.ImportedFrom.TrustedHosts = next
		return nil
	})
	if err != nil && strings.Contains(err.Error(), "collection not found") {
		return ErrCollectionNotFound
	}
	return err
}
