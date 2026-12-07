package workspace

import (
	"context"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/store"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// Service provides workspace management functionality
type Service struct {
	store       store.Store
	collections CollectionsRepository
}

// NewService creates a new workspace service. Requests/environments continue
// to go through store.Store. Collections go through repo when provided;
// otherwise a memory adapter wrapping store is constructed so callers that
// don't pass a repository (e.g. the no-DB path) keep working unchanged.
func NewService(s store.Store, repo ...CollectionsRepository) *Service {
	var collectionsRepo CollectionsRepository
	if len(repo) > 0 && repo[0] != nil {
		collectionsRepo = repo[0]
	} else {
		collectionsRepo = newMemoryCollectionsRepository(s)
	}
	return &Service{
		store:       s,
		collections: collectionsRepo,
	}
}

// ListCollections returns collections visible to the given owner.
func (s *Service) ListCollections(ctx context.Context, ownerID uuid.UUID, ownerSub string) ([]*types.Collection, error) {
	return s.collections.ListByOwner(ctx, ownerID, ownerSub)
}

// GetCollection retrieves a collection by ID, scoped to the given owner.
func (s *Service) GetCollection(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string) (*types.Collection, error) {
	return s.collections.GetByID(ctx, id, ownerID, ownerSub)
}

// CreateCollection creates a new collection owned by the given owner.
func (s *Service) CreateCollection(ctx context.Context, ownerID uuid.UUID, ownerSub string, req *types.CreateCollectionRequest) (*types.Collection, error) {
	collection := &types.Collection{
		Name:        req.Name,
		Description: req.Description,
		ProtoRoots:  req.ProtoRoots,
		Variables:   req.Variables,
		Requests:    []*types.Request{},
		CreatedAt:   time.Now(),
		UpdatedAt:   time.Now(),
	}
	if req.ImportedFrom != nil && strings.TrimSpace(req.ImportedFrom.SourceID) != "" {
		collection.ImportedFrom = &types.ImportedFrom{
			SourceID:     strings.TrimSpace(req.ImportedFrom.SourceID),
			ExportedAt:   strings.TrimSpace(req.ImportedFrom.ExportedAt),
			TrustedHosts: []string{},
		}
	}

	if err := s.collections.Create(ctx, ownerID, ownerSub, collection); err != nil {
		return nil, err
	}

	return collection, nil
}

// UpdateCollection updates an existing collection, scoped to the given owner.
// Stored import provenance is kept. A client-supplied ImportedFrom is ignored.
func (s *Service) UpdateCollection(ctx context.Context, ownerID uuid.UUID, ownerSub string, collection *types.Collection) error {
	existing, err := s.collections.GetByID(ctx, collection.ID, ownerID, ownerSub)
	if err != nil {
		return err
	}
	if existing != collection {
		collection.ImportedFrom = existing.ImportedFrom
	}
	collection.UpdatedAt = time.Now()
	return s.collections.Update(ctx, collection, ownerID, ownerSub)
}

// AddTrustedHosts appends hosts to an imported collection's trustedHosts list.
func (s *Service) AddTrustedHosts(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string, hosts []string) error {
	return s.collections.AddTrustedHosts(ctx, id, ownerID, ownerSub, hosts)
}

// DeleteCollection removes a collection, scoped to the given owner.
func (s *Service) DeleteCollection(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string) error {
	return s.collections.Delete(ctx, id, ownerID, ownerSub)
}

// CreateRequest adds a new request to a collection
func (s *Service) CreateRequest(collectionID string, req *types.CreateRequestRequest) (*types.Request, error) {
	request := &types.Request{
		Name:              req.Name,
		Method:            req.Method,
		URL:               req.URL,
		HttpBodyMode:      req.HttpBodyMode,
		RawJSONBody:       req.RawJSONBody,
		ProtoMessage:      req.ProtoMessage,
		ResponseType:      req.ResponseType,
		ErrorResponseType: req.ErrorResponseType,
		Headers:           req.Headers,
		Body:              req.Body,
		TimeoutSeconds:    req.TimeoutSeconds,
		CreatedAt:         time.Now(),
		UpdatedAt:         time.Now(),
	}

	if err := s.store.CreateRequest(collectionID, request); err != nil {
		return nil, err
	}

	return request, nil
}

// GetRequest retrieves a request from a collection
func (s *Service) GetRequest(collectionID, requestID string) (*types.Request, error) {
	return s.store.GetRequest(collectionID, requestID)
}

// UpdateRequest updates an existing request
func (s *Service) UpdateRequest(collectionID string, req *types.UpdateRequestRequest, requestID string) (*types.Request, error) {
	// Get existing request
	existing, err := s.store.GetRequest(collectionID, requestID)
	if err != nil {
		return nil, err
	}

	// Update fields if provided
	if req.Name != "" {
		existing.Name = req.Name
	}
	if req.Method != "" {
		existing.Method = req.Method
	}
	if req.URL != "" {
		existing.URL = req.URL
	}
	if req.HttpBodyMode != nil {
		existing.HttpBodyMode = *req.HttpBodyMode
	}
	if req.RawJSONBody != nil {
		existing.RawJSONBody = *req.RawJSONBody
	}
	if req.ProtoMessage != "" {
		existing.ProtoMessage = req.ProtoMessage
	}
	if req.ResponseType != "" {
		existing.ResponseType = req.ResponseType
	}
	if req.ErrorResponseType != "" {
		existing.ErrorResponseType = req.ErrorResponseType
	}
	if req.Headers != nil {
		existing.Headers = req.Headers
	}
	if req.Body != nil {
		existing.Body = req.Body
	}
	if req.TimeoutSeconds > 0 {
		existing.TimeoutSeconds = req.TimeoutSeconds
	}

	existing.UpdatedAt = time.Now()

	if err := s.store.UpdateRequest(collectionID, existing); err != nil {
		return nil, err
	}

	return existing, nil
}

// DeleteRequest removes a request from a collection
func (s *Service) DeleteRequest(collectionID, requestID string) error {
	return s.store.DeleteRequest(collectionID, requestID)
}

// CreateEnvironment creates a new environment
func (s *Service) CreateEnvironment(env *types.Environment) error {
	return s.store.CreateEnvironment(env)
}

// GetEnvironment retrieves an environment by name
func (s *Service) GetEnvironment(name string) (*types.Environment, error) {
	return s.store.GetEnvironment(name)
}

// ListEnvironments returns all environments
func (s *Service) ListEnvironments() ([]*types.Environment, error) {
	return s.store.ListEnvironments()
}

// UpdateEnvironment updates an existing environment
func (s *Service) UpdateEnvironment(env *types.Environment) error {
	return s.store.UpdateEnvironment(env)
}

// DeleteEnvironment removes an environment
func (s *Service) DeleteEnvironment(name string) error {
	return s.store.DeleteEnvironment(name)
}
