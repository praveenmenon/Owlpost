package workspace

import (
	"context"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// CollectionsRepository defines owner-scoped persistence for collections.
//
// Owner params (ownerID, ownerSub) let adapters build an owner predicate
// equivalent to httpapi's collectionOwnerWhereSQL: a row is visible when
// owner_id matches, or owner_sub matches a non-empty legacy sub. Adapters
// that have no notion of ownership (e.g. the in-memory/no-DB path) may
// accept and ignore these params.
type CollectionsRepository interface {
	ListByOwner(ctx context.Context, ownerID uuid.UUID, ownerSub string) ([]*types.Collection, error)
	GetByID(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string) (*types.Collection, error)
	Create(ctx context.Context, ownerID uuid.UUID, ownerSub string, c *types.Collection) error
	Update(ctx context.Context, c *types.Collection, ownerID uuid.UUID, ownerSub string) error
	Delete(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string) error
	AddTrustedHosts(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string, hosts []string) error
}
