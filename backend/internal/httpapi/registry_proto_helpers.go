package httpapi

import (
	"errors"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
)

// loadOwnerGlobalProtos loads the authenticated user's global protobuf files.
func (api *API) loadOwnerGlobalProtos(c *gin.Context) (map[string][]byte, error) {
	fileContents := make(map[string][]byte)
	if api.pool == nil {
		return fileContents, nil
	}
	user, ok := api.authUserFromContext(c)
	if !ok || user.UserID == uuid.Nil {
		return fileContents, nil
	}
	ctx := c.Request.Context()
	rows, err := api.pool.Query(ctx, `SELECT name, content, import_path FROM protobufs WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1`, user.UserID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var name, content string
		var importPath *string
		if scanErr := rows.Scan(&name, &content, &importPath); scanErr == nil {
			key := filepath.ToSlash(name)
			if importPath != nil && strings.TrimSpace(*importPath) != "" {
				key = filepath.ToSlash(strings.TrimSpace(*importPath))
			}
			fileContents[key] = []byte(content)
		}
	}
	return fileContents, nil
}

// loadProtosForUser loads owner globals, optionally merged with an owned collection's protos.
func (api *API) loadProtosForUser(c *gin.Context, collectionID string) (map[string][]byte, error) {
	collectionID = strings.TrimSpace(collectionID)
	if collectionID != "" {
		return api.loadCollectionAndGlobalProtos(c, collectionID)
	}
	return api.loadOwnerGlobalProtos(c)
}

// ephemeralRegistryForUser builds an isolated registry for the authenticated user.
func (api *API) ephemeralRegistryForUser(c *gin.Context, collectionID string) (*registry.Service, error) {
	fileContents, err := api.loadProtosForUser(c, collectionID)
	if err != nil {
		return nil, err
	}
	return registry.NewEphemeralFromVirtualFS(fileContents, api.logger)
}

// runnerForUserProtos returns a runner backed by an ephemeral owner-scoped registry.
func (api *API) runnerForUserProtos(c *gin.Context, collectionID string) (*runner.Service, error) {
	reg, err := api.ephemeralRegistryForUser(c, collectionID)
	if err != nil {
		return nil, err
	}
	return runner.NewService(reg), nil
}

// runnerForRequest selects an owner-scoped runner when protos are available, else the shared runner.
func (api *API) runnerForRequest(c *gin.Context, collectionID string) (*runner.Service, error) {
	fileContents, err := api.loadProtosForUser(c, collectionID)
	if err != nil {
		if errors.Is(err, ErrCollectionNotFound) || errors.Is(err, ErrInvalidCollectionID) {
			return nil, err
		}
		api.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to load protos for request")
		return api.runner, nil
	}
	if len(fileContents) == 0 {
		return api.runner, nil
	}
	reg, err := registry.NewEphemeralFromVirtualFS(fileContents, api.logger)
	if err != nil {
		api.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to build ephemeral registry for request")
		return api.runner, nil
	}
	return runner.NewService(reg), nil
}
