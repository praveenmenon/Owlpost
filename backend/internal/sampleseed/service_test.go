package sampleseed

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
)

// mockWriter is an in-memory SeedWriter for exercising Service.Ensure control
// flow without a database.
type mockWriter struct {
	state  SampleState
	seeded bool

	findSampleErr error
	upgradeErr    error
	insertErr     error

	findSampleCalls int
	upgradeCalls    int
	isSeededCalls   int
	insertCalls     int

	upgradeCollectionID uuid.UUID
	upgradeFromVersion  int
	upgradeBundle       SampleBundle

	insertResultID      uuid.UUID
	insertResultCreated bool
}

func (m *mockWriter) FindSample(ctx context.Context, ownerID uuid.UUID, ownerSub string) (SampleState, error) {
	m.findSampleCalls++
	if m.findSampleErr != nil {
		return SampleState{}, m.findSampleErr
	}
	return m.state, nil
}

func (m *mockWriter) UpgradeSample(ctx context.Context, ownerID uuid.UUID, ownerSub string, collectionID uuid.UUID, fromVersion int, bundle SampleBundle) error {
	m.upgradeCalls++
	m.upgradeCollectionID = collectionID
	m.upgradeFromVersion = fromVersion
	m.upgradeBundle = bundle
	return m.upgradeErr
}

func (m *mockWriter) IsSeeded(ctx context.Context, ownerID uuid.UUID) bool {
	m.isSeededCalls++
	return m.seeded
}

func (m *mockWriter) InsertSampleBundle(ctx context.Context, ownerID uuid.UUID, ownerSub string, bundle SampleBundle) (uuid.UUID, bool, error) {
	m.insertCalls++
	if m.insertErr != nil {
		return uuid.Nil, false, m.insertErr
	}
	if m.insertResultID == uuid.Nil {
		m.insertResultID = uuid.New()
	}
	return m.insertResultID, m.insertResultCreated, nil
}

func TestEnsure_NoOwnerIsNoop(t *testing.T) {
	t.Parallel()
	w := &mockWriter{}
	var recomputed bool
	svc := NewService(w, WithRPCStatsRecompute(func(ctx context.Context, ownerID uuid.UUID, collectionID string) {
		recomputed = true
	}))

	if err := svc.Ensure(context.Background(), uuid.Nil, ""); err != nil {
		t.Fatalf("expected nil error for no-owner Ensure, got %v", err)
	}
	if w.findSampleCalls != 0 {
		t.Fatalf("expected no writer calls for no-owner Ensure, got FindSample=%d", w.findSampleCalls)
	}
	if recomputed {
		t.Fatal("expected no RPC stats recompute for no-owner Ensure")
	}
}

func TestEnsure_InsertsWhenNoSampleAndNotSeeded(t *testing.T) {
	t.Parallel()
	ownerID := uuid.New()
	newColID := uuid.New()
	w := &mockWriter{
		state:               SampleState{CollectionID: uuid.Nil, SeedVersion: 1},
		seeded:              false,
		insertResultID:      newColID,
		insertResultCreated: true,
	}
	var recomputedOwner uuid.UUID
	var recomputedCollection string
	svc := NewService(w, WithRPCStatsRecompute(func(ctx context.Context, ownerID uuid.UUID, collectionID string) {
		recomputedOwner = ownerID
		recomputedCollection = collectionID
	}))

	if err := svc.Ensure(context.Background(), ownerID, "auth0|insert"); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if w.upgradeCalls != 0 {
		t.Fatalf("expected UpgradeSample not called when no existing sample collection, got %d calls", w.upgradeCalls)
	}
	if w.insertCalls != 1 {
		t.Fatalf("expected InsertSampleBundle called once, got %d", w.insertCalls)
	}
	if recomputedOwner != ownerID || recomputedCollection != newColID.String() {
		t.Fatalf("expected RPC stats recompute for new collection %s, got owner=%s collection=%s", newColID, recomputedOwner, recomputedCollection)
	}
}

func TestEnsure_UpgradesExistingSampleRegardlessOfSeeded(t *testing.T) {
	t.Parallel()
	ownerID := uuid.New()
	existingColID := uuid.New()
	w := &mockWriter{
		state:  SampleState{CollectionID: existingColID, SeedVersion: 1},
		seeded: true, // already seeded, but stale version — must still upgrade
	}
	var recomputeCalls int
	svc := NewService(w, WithRPCStatsRecompute(func(ctx context.Context, ownerID uuid.UUID, collectionID string) {
		recomputeCalls++
	}))

	if err := svc.Ensure(context.Background(), ownerID, "auth0|upgrade"); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if w.upgradeCalls != 1 {
		t.Fatalf("expected UpgradeSample called once for existing sample collection, got %d", w.upgradeCalls)
	}
	if w.upgradeCollectionID != existingColID {
		t.Fatalf("expected UpgradeSample called with existing collection id %s, got %s", existingColID, w.upgradeCollectionID)
	}
	if w.upgradeFromVersion != 1 {
		t.Fatalf("expected UpgradeSample called with fromVersion=1, got %d", w.upgradeFromVersion)
	}
	if w.upgradeBundle.Version != CurrentSampleSeedVersion {
		t.Fatalf("expected bundle version %d, got %d", CurrentSampleSeedVersion, w.upgradeBundle.Version)
	}
	if w.insertCalls != 0 {
		t.Fatalf("expected InsertSampleBundle not called when already seeded, got %d calls", w.insertCalls)
	}
	if recomputeCalls != 1 {
		t.Fatalf("expected exactly one RPC stats recompute (from the upgrade phase), got %d", recomputeCalls)
	}
}

func TestEnsure_AlreadySeededAndUpToDateSkipsInsert(t *testing.T) {
	t.Parallel()
	ownerID := uuid.New()
	existingColID := uuid.New()
	w := &mockWriter{
		state:  SampleState{CollectionID: existingColID, SeedVersion: CurrentSampleSeedVersion},
		seeded: true,
	}
	svc := NewService(w)

	if err := svc.Ensure(context.Background(), ownerID, "auth0|uptodate"); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	// UpgradeSample still runs (it's a no-op refresh check at the writer
	// level), but Insert must never be reached once IsSeeded reports true.
	if w.upgradeCalls != 1 {
		t.Fatalf("expected UpgradeSample called once, got %d", w.upgradeCalls)
	}
	if w.insertCalls != 0 {
		t.Fatalf("expected no InsertSampleBundle call once already seeded and up to date, got %d", w.insertCalls)
	}
}

func TestEnsure_SubOnlyOwnerSkipsSeededCheckButCanInsert(t *testing.T) {
	t.Parallel()
	w := &mockWriter{
		state:               SampleState{CollectionID: uuid.Nil, SeedVersion: 1},
		seeded:              false,
		insertResultCreated: true,
	}
	svc := NewService(w)

	if err := svc.Ensure(context.Background(), uuid.Nil, "auth0|sub-only"); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if w.insertCalls != 1 {
		t.Fatalf("expected InsertSampleBundle called for sub-only owner with no sample yet, got %d", w.insertCalls)
	}
}

func TestEnsure_PropagatesFindSampleError(t *testing.T) {
	t.Parallel()
	w := &mockWriter{findSampleErr: errors.New("boom")}
	svc := NewService(w)

	if err := svc.Ensure(context.Background(), uuid.New(), "auth0|err"); err == nil {
		t.Fatal("expected FindSample error to propagate")
	}
}

func TestEnsure_PropagatesUpgradeError(t *testing.T) {
	t.Parallel()
	w := &mockWriter{
		state:      SampleState{CollectionID: uuid.New(), SeedVersion: 1},
		upgradeErr: errors.New("upgrade boom"),
	}
	svc := NewService(w)

	if err := svc.Ensure(context.Background(), uuid.New(), "auth0|upgrade-err"); err == nil {
		t.Fatal("expected UpgradeSample error to propagate")
	}
}

func TestEnsure_PropagatesInsertError(t *testing.T) {
	t.Parallel()
	w := &mockWriter{
		state:     SampleState{CollectionID: uuid.Nil, SeedVersion: 1},
		seeded:    false,
		insertErr: errors.New("insert boom"),
	}
	svc := NewService(w)

	if err := svc.Ensure(context.Background(), uuid.New(), "auth0|insert-err"); err == nil {
		t.Fatal("expected InsertSampleBundle error to propagate")
	}
}

func TestEnsure_NilServiceIsNoop(t *testing.T) {
	t.Parallel()
	var svc *Service
	if err := svc.Ensure(context.Background(), uuid.New(), "auth0|nil-service"); err != nil {
		t.Fatalf("expected nil-receiver Ensure to be a no-op, got %v", err)
	}
}
