package sampleseed

import (
	"context"
	"fmt"

	"github.com/google/uuid"
)

// RPCStatsRecomputeFunc lets a caller (httpapi) recompute a collection's RPC
// method stats after Ensure creates or refreshes a sample collection, without
// this package importing httpapi.
type RPCStatsRecomputeFunc func(ctx context.Context, ownerID uuid.UUID, collectionID string)

// Service orchestrates sample-collection onboarding for an owner. It holds no
// SQL of its own — all persistence goes through the injected SeedWriter.
type Service struct {
	writer    SeedWriter
	recompute RPCStatsRecomputeFunc
}

// Option configures optional Service behavior.
type Option func(*Service)

// WithRPCStatsRecompute registers a best-effort callback invoked after Ensure
// creates a brand-new sample collection, or refreshes an existing one, so RPC
// method counts stay current without this package depending on httpapi.
func WithRPCStatsRecompute(fn RPCStatsRecomputeFunc) Option {
	return func(s *Service) { s.recompute = fn }
}

// NewService builds a Service backed by writer.
func NewService(writer SeedWriter, opts ...Option) *Service {
	s := &Service{writer: writer}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

func (s *Service) recomputeRPCStats(ctx context.Context, ownerID uuid.UUID, collectionID uuid.UUID) {
	if s.recompute == nil {
		return
	}
	s.recompute(ctx, ownerID, collectionID.String())
}

func (s *Service) bundle() SampleBundle {
	return SampleBundle{
		Name:          SampleCollectionName,
		Description:   SampleCollectionDescription,
		ProtoFilename: DemoProtoFilename,
		ProtoContent:  DemoProtoContent,
		Requests:      SampleRequests(),
		Version:       CurrentSampleSeedVersion,
	}
}

// Ensure makes sure ownerID/ownerSub has a seeded, up-to-date sample
// collection. Callers (currently only GET /collections) should treat this as
// best-effort: log the error and continue rather than fail the request.
//
// ownerSub is kept alongside ownerID — rather than requiring ownerID alone —
// so accounts identified only by owner_sub (pre-UUID-backfill installs) are
// still seeded and upgraded correctly, matching the pre-refactor behavior of
// the Gin-local ensureSampleSeeded helper this replaces.
func (s *Service) Ensure(ctx context.Context, ownerID uuid.UUID, ownerSub string) error {
	if s == nil || s.writer == nil {
		return nil
	}
	hasUID := ownerID != uuid.Nil
	if !hasUID && ownerSub == "" {
		return nil
	}

	bundle := s.bundle()

	// Always refresh a stale sample proto / patch template requests for
	// existing installs, regardless of the seeded preference, so long-lived
	// accounts pick up template fixes without waiting on a fresh seed.
	state, err := s.writer.FindSample(ctx, ownerID, ownerSub)
	if err != nil {
		return fmt.Errorf("sampleseed: find sample collection: %w", err)
	}
	if state.CollectionID != uuid.Nil {
		if err := s.writer.UpgradeSample(ctx, ownerID, ownerSub, state.CollectionID, state.SeedVersion, bundle); err != nil {
			return fmt.Errorf("sampleseed: upgrade sample collection: %w", err)
		}
		if hasUID {
			s.recomputeRPCStats(ctx, ownerID, state.CollectionID)
		}
	}

	if s.writer.IsSeeded(ctx, ownerID) {
		return nil
	}

	collectionID, created, err := s.writer.InsertSampleBundle(ctx, ownerID, ownerSub, bundle)
	if err != nil {
		return fmt.Errorf("sampleseed: insert sample bundle: %w", err)
	}
	if created && hasUID {
		s.recomputeRPCStats(ctx, ownerID, collectionID)
	}
	return nil
}
