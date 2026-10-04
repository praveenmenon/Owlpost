package registry

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
)

// ErrProtobufNotFound is returned when no matching global protobuf row exists.
var ErrProtobufNotFound = errors.New("protobuf not found")

// ProtobufRecord is a global protobufs row as returned by list APIs.
type ProtobufRecord struct {
	ID         int
	Name       string
	Content    string
	Version    string
	ImportPath *string
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// ExistingProtobufLookup is the find-by-name+hash+owner result used by upload persist.
type ExistingProtobufLookup struct {
	ID      int
	Version string
	Active  bool
}

// ListGlobalProtobufsResult is a page of global protobufs plus keyset cursor hints.
type ListGlobalProtobufsResult struct {
	Items             []ProtobufRecord
	HasMore           bool
	NextCursorName    string
	NextCursorUpdated time.Time
}

// ProtobufStore persists owner-aware global protobufs CRUD.
// *Repository implements this interface.
type ProtobufStore interface {
	FindProtobufByNameHashOwner(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) (*ExistingProtobufLookup, error)
	DeactivateProtobufsByNameOwner(ctx context.Context, ownerID uuid.UUID, name string) error
	ActivateProtobufByID(ctx context.Context, id int) error
	TouchProtobufUpdatedAt(ctx context.Context, id int) error
	InsertOrUpsertUploadedProtobuf(ctx context.Context, ownerID uuid.UUID, name, content, version, contentSHA string, importPath *string) error
	DeactivateOtherProtobufVersions(ctx context.Context, ownerID uuid.UUID, name, contentSHA string) error
	ListGlobalProtobufs(ctx context.Context, ownerID uuid.UUID, limit int, cursorName string, cursorUpdated time.Time) ([]ProtobufRecord, error)
	InsertGlobalProtobuf(ctx context.Context, ownerID uuid.UUID, name, content string) (int, error)
	SoftDeleteGlobalProtobufs(ctx context.Context, ownerID uuid.UUID, name string, version *string) error
}
