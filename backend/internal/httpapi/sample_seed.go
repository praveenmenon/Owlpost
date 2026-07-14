package httpapi

import (
	"context"

	"github.com/google/uuid"

	"github.com/praveenmenon/Owlpost/backend/internal/sampleseed"
)

// Re-exported so other httpapi files/tests can keep referring to these by
// their pre-refactor package-local names; the canonical definitions (and all
// sample-seed SQL) now live in internal/sampleseed.
const (
	sampleCollectionName           = sampleseed.SampleCollectionName
	sampleCollectionDescription    = sampleseed.SampleCollectionDescription
	sampleSeedPreferenceKey        = sampleseed.SampleSeedPreferenceKey
	sampleSeedVersionPreferenceKey = sampleseed.SampleSeedVersionPreferenceKey
	// Keep in sync with desktop/src/sample-collection-seed.ts CURRENT_SAMPLE_SEED_VERSION.
	CURRENT_SAMPLE_SEED_VERSION = sampleseed.CurrentSampleSeedVersion
	demoProtoFilename           = sampleseed.DemoProtoFilename
)

var demoProtoContent = sampleseed.DemoProtoContent

func demoProtoIsKnownStaleStock(content string) bool {
	return sampleseed.DemoProtoIsKnownStaleStock(content)
}

func demoProtoIsReplaceableStock(content string) bool {
	return sampleseed.DemoProtoIsReplaceableStock(content)
}

func sampleRequests() []sampleseed.RequestSpec {
	return sampleseed.SampleRequests()
}

// ensureSampleSeeded is a thin delegate to internal/sampleseed.Service.Ensure.
// It stays here (rather than being called directly from listCollections)
// until the API struct wires a persistent *sampleseed.Service in
// RegisterRoutes; behavior is otherwise unchanged.
func (api *API) ensureSampleSeeded(ctx context.Context, uid uuid.UUID, ownerSub string) error {
	if api.pool == nil {
		return nil
	}
	svc := sampleseed.NewService(
		sampleseed.NewPostgresWriter(api.pool),
		sampleseed.WithRPCStatsRecompute(func(ctx context.Context, ownerID uuid.UUID, collectionID string) {
			api.recomputeCollectionRPCStatsBestEffort(ctx, ownerID, collectionID)
		}),
	)
	return svc.Ensure(ctx, uid, ownerSub)
}
