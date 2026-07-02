package mcp

import (
	"fmt"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/sidecarhttp"
)

// Service coordinates local workspace reads and sidecar execution.
type Service struct {
	state *sidecarhttp.State
	home  string
}

// NewService creates an MCP workspace service.
func NewService(state *sidecarhttp.State) *Service {
	return &Service{
		state: state,
		home:  localworkspace.HomeDir(),
	}
}

func (s *Service) envConfig() localworkspace.EnvConfig {
	return localworkspace.EnvConfigFromBridge(s.home)
}

func (s *Service) loadRegistryForCollection(col *localworkspace.Collection) (*registry.Service, *runner.Service, error) {
	if col == nil {
		return nil, nil, fmt.Errorf("collection is required")
	}
	reg, err := s.loadCollectionRegistry(col.ID)
	if err != nil {
		return nil, nil, err
	}
	run, err := s.state.Runner()
	if err != nil {
		return nil, nil, err
	}
	return reg, run, nil
}

func (s *Service) registryOptional(collectionID string) *registry.Service {
	reg, err := s.loadCollectionRegistry(collectionID)
	if err != nil {
		return nil
	}
	return reg
}

// loadCollectionRegistry refreshes protos for the collection on every call so a
// prior collection's registry is never reused. An empty proto set is valid for
// HTTP-only collections.
func (s *Service) loadCollectionRegistry(collectionID string) (*registry.Service, error) {
	files, err := localworkspace.MergeProtosForCollection(s.home, collectionID)
	if err != nil {
		return nil, err
	}
	if err := s.state.LoadProtos(files); err != nil {
		return nil, fmt.Errorf("load protos: %w", err)
	}
	reg, err := s.state.Registry()
	if err != nil {
		return nil, err
	}
	return reg, nil
}

func (s *Service) getCollectionByName(name string) (*localworkspace.Collection, error) {
	return localworkspace.GetCollectionByName(s.home, name)
}
