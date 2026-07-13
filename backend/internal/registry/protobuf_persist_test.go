package registry_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/rs/zerolog"
)

type mockProtobufStore struct {
	listFn       func(ctx context.Context, ownerID uuid.UUID, limit int, cursorName string, cursorUpdated time.Time) ([]registry.ProtobufRecord, error)
	insertFn     func(ctx context.Context, ownerID uuid.UUID, name, content string) (int, error)
	softDeleteFn func(ctx context.Context, ownerID uuid.UUID, name string, version *string) error

	findFn               func(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) (*registry.ExistingProtobufLookup, error)
	deactivateByNameFn   func(ctx context.Context, ownerID uuid.UUID, name string) error
	activateByIDFn       func(ctx context.Context, id int) error
	touchFn              func(ctx context.Context, id int) error
	upsertUploadedFn     func(ctx context.Context, ownerID uuid.UUID, name, content, version, contentSHA string, importPath *string) error
	deactivateOtherFn    func(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) error
}

func (m *mockProtobufStore) ListGlobalProtobufs(ctx context.Context, ownerID uuid.UUID, limit int, cursorName string, cursorUpdated time.Time) ([]registry.ProtobufRecord, error) {
	return m.listFn(ctx, ownerID, limit, cursorName, cursorUpdated)
}

func (m *mockProtobufStore) InsertGlobalProtobuf(ctx context.Context, ownerID uuid.UUID, name, content string) (int, error) {
	return m.insertFn(ctx, ownerID, name, content)
}

func (m *mockProtobufStore) SoftDeleteGlobalProtobufs(ctx context.Context, ownerID uuid.UUID, name string, version *string) error {
	return m.softDeleteFn(ctx, ownerID, name, version)
}

func (m *mockProtobufStore) FindProtobufByNameHashOwner(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) (*registry.ExistingProtobufLookup, error) {
	return m.findFn(ctx, ownerID, name, contentSHA)
}

func (m *mockProtobufStore) DeactivateProtobufsByNameOwner(ctx context.Context, ownerID uuid.UUID, name string) error {
	return m.deactivateByNameFn(ctx, ownerID, name)
}

func (m *mockProtobufStore) ActivateProtobufByID(ctx context.Context, id int) error {
	return m.activateByIDFn(ctx, id)
}

func (m *mockProtobufStore) TouchProtobufUpdatedAt(ctx context.Context, id int) error {
	return m.touchFn(ctx, id)
}

func (m *mockProtobufStore) InsertOrUpsertUploadedProtobuf(ctx context.Context, ownerID uuid.UUID, name, content, version, contentSHA string, importPath *string) error {
	return m.upsertUploadedFn(ctx, ownerID, name, content, version, contentSHA, importPath)
}

func (m *mockProtobufStore) DeactivateOtherProtobufVersions(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) error {
	return m.deactivateOtherFn(ctx, ownerID, name, contentSHA)
}

func TestListGlobalProtobufs_ownerScopedPagination(t *testing.T) {
	owner := uuid.New()
	now := time.Now().UTC()
	store := &mockProtobufStore{
		listFn: func(ctx context.Context, ownerID uuid.UUID, limit int, cursorName string, cursorUpdated time.Time) ([]registry.ProtobufRecord, error) {
			if ownerID != owner {
				t.Fatalf("owner not passed: got %s", ownerID)
			}
			if limit != 3 {
				t.Fatalf("expected limit+1=3 for page size 2, got %d", limit)
			}
			if cursorName != "b.proto" || !cursorUpdated.Equal(now) {
				t.Fatalf("cursor not passed through")
			}
			return []registry.ProtobufRecord{
				{ID: 1, Name: "a.proto", Content: "a", Version: "v1", UpdatedAt: now.Add(-time.Minute)},
				{ID: 2, Name: "c.proto", Content: "c", Version: "v1", UpdatedAt: now.Add(-2 * time.Minute)},
				{ID: 3, Name: "d.proto", Content: "d", Version: "v1", UpdatedAt: now.Add(-3 * time.Minute)},
			}, nil
		},
	}
	svc := registry.NewService().WithProtobufStore(store)
	svc.SetLogger(zerolog.Nop())

	res, err := svc.ListGlobalProtobufs(context.Background(), owner, 2, "b.proto", now)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Items) != 2 {
		t.Fatalf("expected 2 items, got %d", len(res.Items))
	}
	if !res.HasMore {
		t.Fatal("expected HasMore from overflow row")
	}
	if res.NextCursorName != "d.proto" {
		t.Fatalf("expected next cursor from overflow row, got %q", res.NextCursorName)
	}
}

func TestInsertGlobalProtobuf_delegatesOwner(t *testing.T) {
	owner := uuid.New()
	store := &mockProtobufStore{
		insertFn: func(ctx context.Context, ownerID uuid.UUID, name, content string) (int, error) {
			if ownerID != owner || name != "x.proto" || content != "syntax" {
				t.Fatalf("unexpected args")
			}
			return 42, nil
		},
	}
	svc := registry.NewService().WithProtobufStore(store)
	id, err := svc.InsertGlobalProtobuf(context.Background(), owner, "x.proto", "syntax")
	if err != nil {
		t.Fatal(err)
	}
	if id != 42 {
		t.Fatalf("got id %d", id)
	}
}

func TestSoftDeleteGlobalProtobufs_versionFilter(t *testing.T) {
	owner := uuid.New()
	ver := "v20250101T000000"
	var sawVersion *string
	store := &mockProtobufStore{
		softDeleteFn: func(ctx context.Context, ownerID uuid.UUID, name string, version *string) error {
			if ownerID != owner || name != "gone.proto" {
				t.Fatalf("unexpected args")
			}
			sawVersion = version
			return nil
		},
	}
	svc := registry.NewService().WithProtobufStore(store)
	if err := svc.SoftDeleteGlobalProtobufs(context.Background(), owner, "gone.proto", &ver); err != nil {
		t.Fatal(err)
	}
	if sawVersion == nil || *sawVersion != ver {
		t.Fatalf("version filter not forwarded")
	}
}

func TestSoftDeleteGlobalProtobufs_propagatesError(t *testing.T) {
	boom := errors.New("db down")
	store := &mockProtobufStore{
		softDeleteFn: func(ctx context.Context, ownerID uuid.UUID, name string, version *string) error {
			return boom
		},
	}
	svc := registry.NewService().WithProtobufStore(store)
	err := svc.SoftDeleteGlobalProtobufs(context.Background(), uuid.New(), "x.proto", nil)
	if !errors.Is(err, boom) {
		t.Fatalf("expected boom, got %v", err)
	}
}

func TestPersistUploadedProtobuf_activatesInactiveMatch(t *testing.T) {
	owner := uuid.New()
	var deactivated, activated bool
	store := &mockProtobufStore{
		findFn: func(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) (*registry.ExistingProtobufLookup, error) {
			return &registry.ExistingProtobufLookup{ID: 7, Version: "v1", Active: false}, nil
		},
		deactivateByNameFn: func(ctx context.Context, ownerID uuid.UUID, name string) error {
			deactivated = true
			return nil
		},
		activateByIDFn: func(ctx context.Context, id int) error {
			if id != 7 {
				t.Fatalf("wrong id %d", id)
			}
			activated = true
			return nil
		},
		touchFn: func(ctx context.Context, id int) error {
			t.Fatal("should not touch when reactivating")
			return nil
		},
		upsertUploadedFn: func(ctx context.Context, ownerID uuid.UUID, name, content, version, contentSHA string, importPath *string) error {
			t.Fatal("should not insert when existing match found")
			return nil
		},
	}
	svc := registry.NewService().WithProtobufStore(store)
	if err := svc.PersistUploadedProtobuf(context.Background(), owner, "a.proto", "body", "abc", nil); err != nil {
		t.Fatal(err)
	}
	if !deactivated || !activated {
		t.Fatalf("expected deactivate+activate, got deactivated=%v activated=%v", deactivated, activated)
	}
}

func TestPersistUploadedProtobuf_insertsWhenMissing(t *testing.T) {
	owner := uuid.New()
	path := "pkg/a.proto"
	var upserted, deactivatedOthers bool
	store := &mockProtobufStore{
		findFn: func(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) (*registry.ExistingProtobufLookup, error) {
			return nil, registry.ErrProtobufNotFound
		},
		upsertUploadedFn: func(ctx context.Context, ownerID uuid.UUID, name, content, version, contentSHA string, importPath *string) error {
			if ownerID != owner || name != "a.proto" || content != "body" || contentSHA != "abc" {
				t.Fatalf("unexpected upsert args")
			}
			if importPath == nil || *importPath != path {
				t.Fatalf("import path not passed")
			}
			if version == "" || version[0] != 'v' {
				t.Fatalf("expected generated version, got %q", version)
			}
			upserted = true
			return nil
		},
		deactivateOtherFn: func(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) error {
			deactivatedOthers = true
			return nil
		},
	}
	svc := registry.NewService().WithProtobufStore(store)
	if err := svc.PersistUploadedProtobuf(context.Background(), owner, "a.proto", "body", "abc", &path); err != nil {
		t.Fatal(err)
	}
	if !upserted || !deactivatedOthers {
		t.Fatalf("expected insert+deactivate others")
	}
}

func TestProtobufPersist_requiresStore(t *testing.T) {
	svc := registry.NewService()
	if svc.HasProtobufStore() {
		t.Fatal("expected HasProtobufStore false without store")
	}
	_, err := svc.ListGlobalProtobufs(context.Background(), uuid.New(), 10, "", time.Time{})
	if err == nil {
		t.Fatal("expected error without store")
	}
	_, err = svc.InsertGlobalProtobuf(context.Background(), uuid.New(), "n", "c")
	if err == nil {
		t.Fatal("expected error without store")
	}
	if err := svc.SoftDeleteGlobalProtobufs(context.Background(), uuid.New(), "n", nil); err == nil {
		t.Fatal("expected error without store")
	}
	if err := svc.PersistUploadedProtobuf(context.Background(), uuid.New(), "n", "c", "h", nil); err == nil {
		t.Fatal("expected error without store")
	}

	withStore := registry.NewService().WithProtobufStore(&mockProtobufStore{})
	if !withStore.HasProtobufStore() {
		t.Fatal("expected HasProtobufStore true with store")
	}
}
