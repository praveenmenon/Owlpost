package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/datahopper/backend/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Collections
func (api *API) listCollections(c *gin.Context) {
	if apiRunnerPool != nil {
		ctx := context.Background()
		// Filter by owner_id if present; fall back to owner_sub for legacy
		uid, ok := api.getUserID(c)
		var rows pgx.Rows
		var err error
		if ok {
			rows, err = apiRunnerPool.Query(ctx, `SELECT id, name, description, created_at FROM collections WHERE owner_id=$1 ORDER BY created_at ASC`, uid)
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
				rows, err = apiRunnerPool.Query(ctx, `SELECT id, name, description, created_at FROM collections WHERE owner_sub=$1 ORDER BY created_at ASC`, ownerSub)
			} else {
				rows, err = apiRunnerPool.Query(ctx, `SELECT id, name, description, created_at FROM collections ORDER BY created_at ASC`)
			}
		}
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to query collections")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to list collections"})
			return
		}
		defer rows.Close()
		collections := make([]*types.Collection, 0)
		for rows.Next() {
			var id uuid.UUID
			var name string
			var desc sql.NullString
			var createdAt time.Time
			if err := rows.Scan(&id, &name, &desc, &createdAt); err != nil {
				continue
			}
			// Load requests
			reqRows, _ := apiRunnerPool.Query(ctx, `
				SELECT id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, last_response, last_response_at
				FROM requests WHERE collection_id=$1 ORDER BY created_at ASC`, id)
			requests := make([]*types.Request, 0)
			for reqRows.Next() {
				var rid uuid.UUID
				var rname, verb, url string
				var hdrsJSON, bodyJSON []byte
				var protoFQ, respFQ, errRespFQ sql.NullString
				var lastRespJSON []byte
				var lastRespAt sql.NullTime
				if err := reqRows.Scan(&rid, &rname, &verb, &url, &hdrsJSON, &bodyJSON, &protoFQ, &respFQ, &errRespFQ, &lastRespJSON, &lastRespAt); err == nil {
					headers := parseHeadersJSON(hdrsJSON)
					body := parseBodyJSON(bodyJSON)
					var last map[string]any
					if len(lastRespJSON) > 0 {
						_ = json.Unmarshal(lastRespJSON, &last)
					}
					var lastAtPtr *time.Time
					if lastRespAt.Valid {
						la := lastRespAt.Time
						lastAtPtr = &la
					}
					requests = append(requests, &types.Request{
						ID:                rid.String(),
						Name:              rname,
						Method:            verb,
						URL:               url,
						Headers:           headers,
						Body:              body,
						ProtoMessage:      protoFQ.String,
						ResponseType:      respFQ.String,
						ErrorResponseType: errRespFQ.String,
						LastResponse:      last,
						LastResponseAt:    lastAtPtr,
					})
				}
			}
			reqRows.Close()
			collections = append(collections, &types.Collection{
				ID:          id.String(),
				Name:        name,
				Description: desc.String,
				ProtoRoots:  []string{},
				Variables:   map[string]string{},
				Requests:    requests,
				CreatedAt:   createdAt,
				UpdatedAt:   createdAt,
			})
		}
		c.JSON(http.StatusOK, collections)
		return
	}

	collections, err := api.workspace.ListCollections()
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to list collections")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, collections)
}

func (api *API) createCollection(c *gin.Context) {
	var req types.CreateCollectionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if apiRunnerPool != nil {
		ctx := context.Background()
		id := uuid.New()
		var desc sql.NullString
		if strings.TrimSpace(req.Description) != "" {
			desc = sql.NullString{String: req.Description, Valid: true}
		}
		uid, has := api.getUserID(c)
		var err error
		if has {
			_, err = apiRunnerPool.Exec(ctx, `INSERT INTO collections (id, name, description, owner_id) VALUES ($1,$2,$3,$4)`, id, req.Name, desc, uid)
		} else {
			// legacy fallback to owner_sub
			var ownerSub string
			if sp, ok := c.Get("session_profile"); ok {
				if m, ok := sp.(map[string]any); ok {
					if s, ok := m["sub"].(string); ok {
						ownerSub = strings.TrimSpace(s)
					}
				}
			}
			if ownerSub != "" {
				_, err = apiRunnerPool.Exec(ctx, `INSERT INTO collections (id, name, description, owner_sub) VALUES ($1,$2,$3,$4)`, id, req.Name, desc, ownerSub)
			} else {
				_, err = apiRunnerPool.Exec(ctx, `INSERT INTO collections (id, name, description) VALUES ($1,$2,$3)`, id, req.Name, desc)
			}
		}
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to insert collection")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create collection"})
			return
		}
		c.JSON(http.StatusCreated, &types.Collection{
			ID:          id.String(),
			Name:        req.Name,
			Description: req.Description,
			ProtoRoots:  req.ProtoRoots,
			Variables:   req.Variables,
			Requests:    []*types.Request{},
			CreatedAt:   time.Now(),
			UpdatedAt:   time.Now(),
		})
		return
	}

	collection, err := api.workspace.CreateCollection(&req)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to create collection")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusCreated, collection)
}

func (api *API) getCollection(c *gin.Context) {
	id := c.Param("id")
	if apiRunnerPool != nil {
		ctx := context.Background()
		var uuidID uuid.UUID
		var name string
		var desc sql.NullString
		var createdAt time.Time
		row := apiRunnerPool.QueryRow(ctx, `SELECT id, name, description, created_at FROM collections WHERE id=$1`, id)
		if err := row.Scan(&uuidID, &name, &desc, &createdAt); err != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}
		// Load requests
		reqRows, _ := apiRunnerPool.Query(ctx, `
			SELECT id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, last_response, last_response_at
			FROM requests WHERE collection_id=$1 ORDER BY created_at ASC`, uuidID)
		requests := make([]*types.Request, 0)
		for reqRows.Next() {
			var rid uuid.UUID
			var rname, verb, url string
			var hdrsJSON, bodyJSON []byte
			var protoFQ, respFQ, errRespFQ sql.NullString
			var lastRespJSON []byte
			var lastRespAt sql.NullTime
			if err := reqRows.Scan(&rid, &rname, &verb, &url, &hdrsJSON, &bodyJSON, &protoFQ, &respFQ, &errRespFQ, &lastRespJSON, &lastRespAt); err == nil {
				headers := parseHeadersJSON(hdrsJSON)
				body := parseBodyJSON(bodyJSON)
				var last map[string]any
				if len(lastRespJSON) > 0 {
					_ = json.Unmarshal(lastRespJSON, &last)
				}
				var lastAtPtr *time.Time
				if lastRespAt.Valid {
					lastAt := lastRespAt.Time
					lastAtPtr = &lastAt
				}
				requests = append(requests, &types.Request{
					ID:                rid.String(),
					Name:              rname,
					Method:            verb,
					URL:               url,
					Headers:           headers,
					Body:              body,
					ProtoMessage:      protoFQ.String,
					ResponseType:      respFQ.String,
					ErrorResponseType: errRespFQ.String,
					LastResponse:      last,
					LastResponseAt:    lastAtPtr,
				})
			}
		}
		reqRows.Close()
		c.JSON(http.StatusOK, &types.Collection{
			ID:          uuidID.String(),
			Name:        name,
			Description: desc.String,
			ProtoRoots:  []string{},
			Variables:   map[string]string{},
			Requests:    requests,
			CreatedAt:   createdAt,
			UpdatedAt:   createdAt,
		})
		return
	}

	collection, err := api.workspace.GetCollection(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
		return
	}
	c.JSON(http.StatusOK, collection)
}

func (api *API) updateCollection(c *gin.Context) {
	id := c.Param("id")
	var collection types.Collection
	if err := c.ShouldBindJSON(&collection); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if apiRunnerPool != nil {
		ctx := context.Background()
		var desc sql.NullString
		if strings.TrimSpace(collection.Description) != "" {
			desc = sql.NullString{String: collection.Description, Valid: true}
		}
		ct, err := apiRunnerPool.Exec(ctx, `UPDATE collections SET name=$2, description=$3 WHERE id=$1`, id, collection.Name, desc)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to update collection")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update collection"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}
		collection.ID = id
		c.JSON(http.StatusOK, &collection)
		return
	}

	collection.ID = id
	if err := api.workspace.UpdateCollection(&collection); err != nil {
		api.logger.Error().Err(err).Msg("Failed to update collection")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, &collection)
}

func (api *API) deleteCollection(c *gin.Context) {
	id := c.Param("id")
	if apiRunnerPool != nil {
		ctx := context.Background()
		ct, err := apiRunnerPool.Exec(ctx, `DELETE FROM collections WHERE id=$1`, id)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to delete collection")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete collection"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"message": "Collection deleted successfully"})
		return
	}

	if err := api.workspace.DeleteCollection(id); err != nil {
		api.logger.Error().Err(err).Msg("Failed to delete collection")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Collection deleted successfully"})
}

// Helper functions
func toHeaderKV(m map[string]string) []types.HeaderKV {
	if m == nil {
		return nil
	}
	out := make([]types.HeaderKV, 0, len(m))
	for k, v := range m {
		out = append(out, types.HeaderKV{Key: k, Value: v})
	}
	return out
}

func parseHeadersJSON(b []byte) []types.HeaderKV {
	if len(b) == 0 || string(b) == "null" {
		return []types.HeaderKV{}
	}
	m := map[string]string{}
	if err := json.Unmarshal(b, &m); err != nil {
		return []types.HeaderKV{}
	}
	return toHeaderKV(m)
}

func parseBodyJSON(b []byte) []types.BodyField {
	if len(b) == 0 || string(b) == "null" {
		return []types.BodyField{}
	}
	var raw map[string]any
	if err := json.Unmarshal(b, &raw); err != nil {
		return []types.BodyField{}
	}
	fields := make([]types.BodyField, 0, len(raw))
	for k, v := range raw {
		fields = append(fields, types.BodyField{Path: k, Value: v})
	}
	return fields
}
