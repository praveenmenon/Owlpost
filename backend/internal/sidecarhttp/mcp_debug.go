package sidecarhttp

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
)

// LoadProtos replaces the in-memory registry with the given proto files and
// returns the registry and runner installed atomically.
func (s *State) LoadProtos(fileContents map[string][]byte) (*registry.Service, *runner.Service, error) {
	return s.refreshRegistry(fileContents)
}

// Registry returns the loaded registry service.
func (s *State) Registry() (*registry.Service, error) {
	return s.registry()
}

// Runner returns the runner bound to the loaded registry.
func (s *State) Runner() (*runner.Service, error) {
	return s.runnerSvc()
}

// RegisterMCPDebugRoutes adds read-only workspace debug endpoints.
func (s *State) RegisterMCPDebugRoutes(v1 *gin.RouterGroup) {
	v1.GET("/mcp/collections", func(c *gin.Context) {
		home := localworkspace.HomeDir()
		cols, err := localworkspace.ReadCollections(home)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		out := gin.H{"collections": localworkspace.SummarizeCollectionsForAgent(cols)}
		if c.Query("debug") == "1" {
			out["home"] = home
		}
		c.JSON(http.StatusOK, out)
	})
}
