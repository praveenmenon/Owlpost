package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/datahopper/backend/internal/runner"
	"github.com/datahopper/backend/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Requests
func (api *API) createRequest(c *gin.Context) {
	collectionID := c.Param("id")
	var req types.CreateRequestRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if apiRunnerPool != nil {
		ctx := context.Background()
		collectionUUID, err := uuid.Parse(collectionID)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid collection ID"})
			return
		}
		// Ownership check
		uid, hasUID := api.getUserID(c)
		var okOwner bool
		if hasUID {
			_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1 AND owner_id=$2)`, collectionUUID, uid).Scan(&okOwner)
		} else {
			var ownerSub string
			if sp, ok := c.Get("session_profile"); ok {
				if m, ok := sp.(map[string]any); ok {
					if s, ok := m["sub"].(string); ok {
						ownerSub = strings.TrimSpace(s)
					}
				}
			}
			if ownerSub != "" {
				_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1 AND owner_sub=$2)`, collectionUUID, ownerSub).Scan(&okOwner)
			}
		}
		if !okOwner {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}

		id := uuid.New()
		var url sql.NullString
		if strings.TrimSpace(req.URL) != "" {
			url = sql.NullString{String: req.URL, Valid: true}
		}
		_, err = apiRunnerPool.Exec(ctx, `INSERT INTO requests (id, collection_id, name, verb, url) VALUES ($1,$2,$3,$4,$5)`, id, collectionUUID, req.Name, req.Method, url)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to insert request")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create request"})
			return
		}
		c.JSON(http.StatusCreated, &types.Request{
			ID:     id.String(),
			Name:   req.Name,
			Method: req.Method,
			URL:    req.URL,
		})
		return
	}

	request, err := api.workspace.CreateRequest(collectionID, &req)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to create request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusCreated, request)
}

// Request CRUD
func (api *API) getRequest(c *gin.Context) {
	collectionID := c.Param("id")
	requestID := c.Param("requestId")
	if apiRunnerPool != nil {
		ctx := context.Background()
		var uuidID uuid.UUID
		var rname, verb, url string
		uid, hasUID := api.getUserID(c)
		var row pgx.Row
		if hasUID {
			row = apiRunnerPool.QueryRow(ctx, `SELECT r.id, r.name, r.verb, r.url FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3`, requestID, collectionID, uid)
		} else {
			var ownerSub string
			if sp, ok := c.Get("session_profile"); ok {
				if m, ok := sp.(map[string]any); ok {
					if s, ok := m["sub"].(string); ok {
						ownerSub = strings.TrimSpace(s)
					}
				}
			}
			if ownerSub != "" {
				row = apiRunnerPool.QueryRow(ctx, `SELECT r.id, r.name, r.verb, r.url FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3`, requestID, collectionID, ownerSub)
			} else {
				row = apiRunnerPool.QueryRow(ctx, `SELECT r.id, r.name, r.verb, r.url FROM requests r WHERE r.id=$1 AND r.collection_id=$2`, requestID, collectionID)
			}
		}
		if err := row.Scan(&uuidID, &rname, &verb, &url); err != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}
		c.JSON(http.StatusOK, &types.Request{ID: uuidID.String(), Name: rname, Method: verb, URL: url})
		return
	}

	request, err := api.workspace.GetRequest(collectionID, requestID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
		return
	}
	c.JSON(http.StatusOK, request)
}

func (api *API) updateRequest(c *gin.Context) {
	collectionID := c.Param("id")
	requestID := c.Param("requestId")
	var req types.UpdateRequestRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if apiRunnerPool != nil {
		ctx := context.Background()
		// Ownership pre-check
		uid, hasUID := api.getUserID(c)
		var allowed bool
		if hasUID {
			_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3)`, requestID, collectionID, uid).Scan(&allowed)
		} else {
			var ownerSub string
			if sp, ok := c.Get("session_profile"); ok {
				if m, ok := sp.(map[string]any); ok {
					if s, ok := m["sub"].(string); ok {
						ownerSub = strings.TrimSpace(s)
					}
				}
			}
			if ownerSub != "" {
				_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3)`, requestID, collectionID, ownerSub).Scan(&allowed)
			}
		}
		if !allowed {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}

		var url sql.NullString
		if strings.TrimSpace(req.URL) != "" {
			url = sql.NullString{String: req.URL, Valid: true}
		}
		ct, err := apiRunnerPool.Exec(ctx, `UPDATE requests SET name=$2, verb=$3, url=$4 WHERE id=$1 AND collection_id=$5`, requestID, req.Name, req.Method, url, collectionID)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to update request")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update request"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}
		c.JSON(http.StatusOK, &types.Request{ID: requestID, Name: req.Name, Method: req.Method, URL: req.URL})
		return
	}

	request, err := api.workspace.UpdateRequest(collectionID, &req, requestID)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to update request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, request)
}

func (api *API) deleteRequest(c *gin.Context) {
	collectionID := c.Param("id")
	requestID := c.Param("requestId")
	if apiRunnerPool != nil {
		ctx := context.Background()
		// Ownership pre-check
		uid, hasUID := api.getUserID(c)
		var allowed bool
		if hasUID {
			_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3)`, requestID, collectionID, uid).Scan(&allowed)
		} else {
			var ownerSub string
			if sp, ok := c.Get("session_profile"); ok {
				if m, ok := sp.(map[string]any); ok {
					if s, ok := m["sub"].(string); ok {
						ownerSub = strings.TrimSpace(s)
					}
				}
			}
			if ownerSub != "" {
				_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3)`, requestID, collectionID, ownerSub).Scan(&allowed)
			}
		}
		if !allowed {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}

		ct, err := apiRunnerPool.Exec(ctx, `DELETE FROM requests WHERE id=$1 AND collection_id=$2`, requestID, collectionID)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to delete request")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete request"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"message": "Request deleted successfully"})
		return
	}

	if err := api.workspace.DeleteRequest(collectionID, requestID); err != nil {
		api.logger.Error().Err(err).Msg("Failed to delete request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Request deleted successfully"})
}

// Request execution
func (api *API) runRequest(c *gin.Context) {
	var req runner.RunReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Load proto files for the collection so we can encode/decode properly
	if req.CollectionId != "" {
		// Get user ID for filtering global protobufs
		uid, hasUID := api.getUserID(c)
		if !hasUID {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
			return
		}

		// Load collection protobufs
		collectionProtos := []struct{ Name, Content string }{}
		if rows, err := apiRunnerPool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, req.CollectionId); err == nil {
			defer rows.Close()
			for rows.Next() {
				var name, content string
				if scanErr := rows.Scan(&name, &content); scanErr == nil {
					collectionProtos = append(collectionProtos, struct{ Name, Content string }{name, content})
				}
			}
		}

		// Load global protobufs (user-scoped)
		globalProtos := []struct{ Name, Content string }{}
		if rows, err := apiRunnerPool.Query(c, `SELECT name, content FROM protobufs WHERE deleted_at IS NULL AND owner_id=$1`, uid); err == nil {
			defer rows.Close()
			for rows.Next() {
				var name, content string
				if scanErr := rows.Scan(&name, &content); scanErr == nil {
					globalProtos = append(globalProtos, struct{ Name, Content string }{name, content})
				}
			}
		}

		// Build fileContents map with collection precedence
		fileContents := make(map[string][]byte)
		// Add globals first
		for _, g := range globalProtos {
			fileContents[filepath.ToSlash(g.Name)] = []byte(g.Content)
		}
		// Add collection files (overwrites globals if same name)
		for _, p := range collectionProtos {
			fileContents[filepath.ToSlash(p.Name)] = []byte(p.Content)
		}

		// Register proto files if we have any
		if len(fileContents) > 0 {
			if err := api.registry.RegisterFromVirtualFS(fileContents); err != nil {
				api.logger.Warn().Err(err).Str("collectionId", req.CollectionId).Msg("Failed to load proto files for collection")
				// Continue anyway - the request might not need proto encoding/decoding
			}
		}
	}

	// Execute request
	result, err := api.runner.Run(&req)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to execute request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	// Persist last response if requestId provided and DB configured
	if apiRunnerPool != nil {
		var ids struct {
			CollectionId *string `json:"collectionId"`
			RequestId    *string `json:"requestId"`
		}
		// Ignore bind error; we'll persist only if present
		_ = c.ShouldBindJSON(&ids)
		if ids.RequestId != nil {
			respObj := map[string]any{
				"status":      result.Status,
				"headers":     result.Headers,
				"decoded":     result.Decoded,
				"raw":         result.Raw,
				"decodeError": result.DecodeError,
			}
			if buf, err := json.Marshal(respObj); err == nil {
				ctx := context.Background()
				if _, err := apiRunnerPool.Exec(ctx, `UPDATE requests SET last_response=$2, last_response_at=NOW() WHERE id=$1`, *ids.RequestId, buf); err != nil {
					api.logger.Error().Err(err).Str("requestId", *ids.RequestId).Msg("Failed to save last response to database")
				}
			}
		}
	}

	c.JSON(http.StatusOK, result)
}
