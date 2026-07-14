package sampleseed

import (
	"context"

	"github.com/google/uuid"
)

// SampleBundle is the versioned content Ensure seeds or upgrades into an
// owner's sample collection. Service builds one from the package template
// (template.go) on every Ensure call; writers never construct their own.
type SampleBundle struct {
	Name          string
	Description   string
	ProtoFilename string
	ProtoContent  string
	Requests      []RequestSpec
	Version       int
}

// SampleState reports what FindSample discovered about an owner's sample
// collection: its id (uuid.Nil if none exists yet) and the owner's current
// sample_collection_seed_version preference (defaults to 1 when unset or the
// owner has no UUID).
type SampleState struct {
	CollectionID uuid.UUID
	SeedVersion  int
}

// SeedWriter is the persistence port for sample-collection seeding. All SQL
// (advisory locks, preference reads/writes, collection/proto/request rows)
// lives in implementations of this interface so Service.Ensure stays pure
// control flow. Methods are coarse — shaped around what Ensure needs to
// decide insert vs upgrade vs no-op — not a fine-grained CRUD mirror.
type SeedWriter interface {
	// FindSample resolves the owner's current sample collection (by is_sample
	// flag, falling back to a name match for pre-migration installs) plus
	// their seed-version preference. It does not take locks; writers that
	// mutate state re-verify under an owner-scoped lock internally.
	FindSample(ctx context.Context, ownerID uuid.UUID, ownerSub string) (SampleState, error)

	// UpgradeSample refreshes an existing sample collection in place: stale
	// stock demo.proto replacement, template-request upsert/patch, is_sample
	// backfill, and (when fromVersion is behind bundle.Version) a seed
	// version bump. Runs under an owner-scoped advisory lock. Called on every
	// Ensure for any owner who already has a sample collection, regardless of
	// the seeded preference, so long-lived installs stay current.
	UpgradeSample(ctx context.Context, ownerID uuid.UUID, ownerSub string, collectionID uuid.UUID, fromVersion int, bundle SampleBundle) error

	// IsSeeded reports the owner's sample_collection_seeded preference
	// (always false for owners without a UUID, matching the pre-refactor
	// behavior where that preference is keyed on owner_id only).
	IsSeeded(ctx context.Context, ownerID uuid.UUID) bool

	// InsertSampleBundle seeds a brand-new sample collection (demo proto +
	// template requests) for an owner with none yet, and marks them seeded at
	// bundle.Version. Runs under the same owner-scoped advisory lock as
	// UpgradeSample and re-verifies seeded/existing state under that lock
	// (guarding against a concurrent Ensure call racing this one). When a
	// sample collection is found to already exist under the lock, it is left
	// as-is (already handled by UpgradeSample) and only the seeded
	// preference is set. created reports whether a new collection was
	// actually inserted, so Service knows whether to recompute RPC stats.
	InsertSampleBundle(ctx context.Context, ownerID uuid.UUID, ownerSub string, bundle SampleBundle) (collectionID uuid.UUID, created bool, err error)
}
