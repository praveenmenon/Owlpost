package httpapi

import (
	"database/sql"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// SaveRequestPayload represents the incoming payload from the UI
type SaveRequestPayload struct {
	Collection struct {
		ID          *uuid.UUID `json:"id"`
		Name        *string    `json:"name"`
		Description *string    `json:"description"`
	} `json:"collection"`
	Request struct {
		ID                       *uuid.UUID     `json:"id"`
		Name                     string         `json:"name"`
		Verb                     string         `json:"verb"`
		URL                      string         `json:"url"`
		GrpcFullMethod           *string        `json:"grpcFullMethod"`
		HttpBodyMode             *string        `json:"httpBodyMode"`
		RawJSONBody              *string        `json:"rawJsonBody"`
		Headers                  map[string]any `json:"headers"`
		BodyModel                map[string]any `json:"bodyModel"`
		ProtoMessageFQMN         *string        `json:"protoMessageFqmn"`
		ResponseMessageFQMN      *string        `json:"responseMessageFqmn"`
		ErrorResponseMessageFQMN *string        `json:"errorResponseMessageFqmn"`
		TimeoutMS                *int32         `json:"timeoutMs"`
	} `json:"request"`
}

// SaveRequestResponse represents the response shape after saving
type SaveRequestResponse struct {
	Collection map[string]any `json:"collection"`
	Request    map[string]any `json:"request"`
}

// saveRequest handles POST /v1/save-request
func (api *API) saveRequest(c *gin.Context) {
	// Verify we have a DB pool via registry's repo (piggyback for this iteration)
	pool := api.getDBPool()
	if pool == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "database not configured"})
		return
	}

	var payload SaveRequestPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Validate required request fields
	if strings.TrimSpace(payload.Request.Name) == "" || strings.TrimSpace(payload.Request.URL) == "" || strings.TrimSpace(payload.Request.Verb) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "request.name, request.verb, and request.url are required"})
		return
	}
	verb := strings.ToUpper(payload.Request.Verb)
	if !isValidHTTPVerb(verb) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid HTTP verb"})
		return
	}
	if payload.Request.HttpBodyMode != nil {
		mode := strings.ToLower(strings.TrimSpace(*payload.Request.HttpBodyMode))
		if mode != "json" && mode != "protobuf" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "request.httpBodyMode must be json or protobuf"})
			return
		}
		payload.Request.HttpBodyMode = &mode
		if mode != "json" {
			payload.Request.RawJSONBody = nil
		}
	}

	// Normalize maps
	if payload.Request.Headers == nil {
		payload.Request.Headers = map[string]any{}
	}
	if payload.Request.BodyModel == nil {
		payload.Request.BodyModel = map[string]any{}
	}

	ctx := c.Request.Context()
	tx, err := pool.Begin(ctx)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to begin tx"})
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Determine requesting user
	uid, hasUID := api.getUserID(c)
	var ownerSub string
	if !hasUID {
		if sp, ok := c.Get("session_profile"); ok {
			if m, ok := sp.(map[string]any); ok {
				if s, ok := m["sub"].(string); ok {
					ownerSub = strings.TrimSpace(s)
				}
			}
		}
	}

	// 1) Resolve/Upsert collection under this owner only
	var colID uuid.UUID
	if payload.Collection.ID != nil {
		// ID provided: must belong to owner
		if hasUID {
			row := tx.QueryRow(ctx, `SELECT id FROM collections WHERE id=$1 AND owner_id=$2`, payload.Collection.ID, uid)
			if err := row.Scan(&colID); err != nil {
				if err == pgx.ErrNoRows {
					c.JSON(http.StatusNotFound, gin.H{"error": "collection not found"})
					return
				}
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch collection"})
				return
			}
		} else if ownerSub != "" {
			row := tx.QueryRow(ctx, `SELECT id FROM collections WHERE id=$1 AND owner_sub=$2`, payload.Collection.ID, ownerSub)
			if err := row.Scan(&colID); err != nil {
				if err == pgx.ErrNoRows {
					c.JSON(http.StatusNotFound, gin.H{"error": "collection not found"})
					return
				}
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch collection"})
				return
			}
		} else {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
			return
		}
		// Optional update if name/description provided (still owner-scoped)
		if payload.Collection.Name != nil || payload.Collection.Description != nil {
			newName := payload.Collection.Name
			newDesc := payload.Collection.Description
			if newName != nil || newDesc != nil {
				if _, err := tx.Exec(ctx, `UPDATE collections SET name=COALESCE($2,name), description=COALESCE($3,description) WHERE id=$1`, colID, newName, newDesc); err != nil {
					c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update collection"})
					return
				}
			}
		}
	} else if payload.Collection.Name != nil {
		// Resolve by (owner, name) or create
		if hasUID {
			row := tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_id=$1 AND name=$2`, uid, payload.Collection.Name)
			if err := row.Scan(&colID); err != nil {
				if err == pgx.ErrNoRows {
					colID = uuid.New()
					desc := sql.NullString{}
					if payload.Collection.Description != nil {
						desc.String, desc.Valid = *payload.Collection.Description, true
					}
					if _, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, owner_id) VALUES ($1,$2,$3,$4)`, colID, *payload.Collection.Name, desc, uid); err != nil {
						c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create collection"})
						return
					}
				} else {
					c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch collection by name"})
					return
				}
			}
		} else if ownerSub != "" {
			row := tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_sub=$1 AND name=$2`, ownerSub, payload.Collection.Name)
			if err := row.Scan(&colID); err != nil {
				if err == pgx.ErrNoRows {
					colID = uuid.New()
					desc := sql.NullString{}
					if payload.Collection.Description != nil {
						desc.String, desc.Valid = *payload.Collection.Description, true
					}
					if _, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, owner_sub) VALUES ($1,$2,$3,$4)`, colID, *payload.Collection.Name, desc, ownerSub); err != nil {
						c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create collection"})
						return
					}
				} else {
					c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch collection by name"})
					return
				}
			}
		} else {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
			return
		}
	} else {
		c.JSON(http.StatusBadRequest, gin.H{"error": "collection id or name required"})
		return
	}

	// 2) Upsert request under collection (owner already verified)
	var reqID uuid.UUID
	var grpcMethod string
	if payload.Request.GrpcFullMethod != nil {
		grpcMethod = strings.TrimSpace(*payload.Request.GrpcFullMethod)
	}
	if grpcMethod != "" {
		// Option C: upsert by (collection_id, grpc_full_method)
		row := tx.QueryRow(ctx, `SELECT id FROM requests WHERE collection_id=$1 AND grpc_full_method=$2`, colID, grpcMethod)
		if err := row.Scan(&reqID); err != nil {
			if err == pgx.ErrNoRows {
				reqID = uuid.New()
				_, err := tx.Exec(ctx, `INSERT INTO requests (id, collection_id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, timeout_ms, grpc_full_method, http_body_mode, raw_json_body) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
					reqID, colID, payload.Request.Name, verb, payload.Request.URL, payload.Request.Headers, payload.Request.BodyModel, payload.Request.ProtoMessageFQMN, payload.Request.ResponseMessageFQMN, payload.Request.ErrorResponseMessageFQMN, payload.Request.TimeoutMS, grpcMethod, payload.Request.HttpBodyMode, payload.Request.RawJSONBody,
				)
				if err != nil {
					if pgErr, ok := err.(*pgconn.PgError); ok && pgErr.ConstraintName == "idx_requests_collection_grpc" {
						c.JSON(http.StatusConflict, gin.H{"error": "request for this gRPC method already exists in this collection"})
						return
					}
					c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create request"})
					return
				}
			} else {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch request by grpc method"})
				return
			}
		} else {
			_, err := tx.Exec(ctx, `UPDATE requests SET name=$2, verb=$3, url=$4, headers=$5, body_model=$6, proto_message_fqmn=$7, response_message_fqmn=$8, error_response_message_fqmn=$9, timeout_ms=$10, http_body_mode=$11, raw_json_body=$12, updated_at=NOW() WHERE id=$1`,
				reqID, payload.Request.Name, verb, payload.Request.URL, payload.Request.Headers, payload.Request.BodyModel, payload.Request.ProtoMessageFQMN, payload.Request.ResponseMessageFQMN, payload.Request.ErrorResponseMessageFQMN, payload.Request.TimeoutMS, payload.Request.HttpBodyMode, payload.Request.RawJSONBody,
			)
			if err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update request"})
				return
			}
		}
	} else if payload.Request.ID != nil {
		var existingColID uuid.UUID
		row := tx.QueryRow(ctx, `SELECT id, collection_id FROM requests WHERE id=$1`, payload.Request.ID)
		if err := row.Scan(&reqID, &existingColID); err != nil {
			if err == pgx.ErrNoRows {
				c.JSON(http.StatusNotFound, gin.H{"error": "request not found"})
				return
			}
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch request by id"})
			return
		}
		if existingColID != colID {
			c.JSON(http.StatusBadRequest, gin.H{"error": "request does not belong to the provided collection"})
			return
		}
		_, err := tx.Exec(ctx, `UPDATE requests SET name=$2, verb=$3, url=$4, headers=$5, body_model=$6, proto_message_fqmn=$7, response_message_fqmn=$8, error_response_message_fqmn=$9, timeout_ms=$10, http_body_mode=$11, raw_json_body=$12, updated_at=NOW() WHERE id=$1`,
			reqID, payload.Request.Name, verb, payload.Request.URL, payload.Request.Headers, payload.Request.BodyModel, payload.Request.ProtoMessageFQMN, payload.Request.ResponseMessageFQMN, payload.Request.ErrorResponseMessageFQMN, payload.Request.TimeoutMS, payload.Request.HttpBodyMode, payload.Request.RawJSONBody,
		)
		if err != nil {
			if pgErr, ok := err.(*pgconn.PgError); ok && pgErr.ConstraintName == "requests_collection_id_name_key" {
				c.JSON(http.StatusConflict, gin.H{"error": "request name already exists in this collection"})
				return
			}
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update request"})
			return
		}
	} else {
		row := tx.QueryRow(ctx, `SELECT id FROM requests WHERE collection_id=$1 AND name=$2`, colID, payload.Request.Name)
		if err := row.Scan(&reqID); err != nil {
			if err == pgx.ErrNoRows {
				reqID = uuid.New()
				_, err := tx.Exec(ctx, `INSERT INTO requests (id, collection_id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, timeout_ms, http_body_mode, raw_json_body) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
					reqID, colID, payload.Request.Name, verb, payload.Request.URL, payload.Request.Headers, payload.Request.BodyModel, payload.Request.ProtoMessageFQMN, payload.Request.ResponseMessageFQMN, payload.Request.ErrorResponseMessageFQMN, payload.Request.TimeoutMS, payload.Request.HttpBodyMode, payload.Request.RawJSONBody,
				)
				if err != nil {
					if pgErr, ok := err.(*pgconn.PgError); ok && pgErr.ConstraintName == "requests_collection_id_name_key" {
						c.JSON(http.StatusConflict, gin.H{"error": "request name already exists in this collection"})
						return
					}
					c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create request"})
					return
				}
			} else {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch existing request"})
				return
			}
		} else {
			_, err := tx.Exec(ctx, `UPDATE requests SET verb=$2, url=$3, headers=$4, body_model=$5, proto_message_fqmn=$6, response_message_fqmn=$7, error_response_message_fqmn=$8, timeout_ms=$9, http_body_mode=$10, raw_json_body=$11, updated_at=NOW() WHERE id=$1`,
				reqID, verb, payload.Request.URL, payload.Request.Headers, payload.Request.BodyModel, payload.Request.ProtoMessageFQMN, payload.Request.ResponseMessageFQMN, payload.Request.ErrorResponseMessageFQMN, payload.Request.TimeoutMS, payload.Request.HttpBodyMode, payload.Request.RawJSONBody,
			)
			if err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update request"})
				return
			}
		}
	}

	if err := tx.Commit(ctx); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to commit transaction"})
		return
	}

	resp := SaveRequestResponse{
		Collection: map[string]any{"id": colID},
		Request:    map[string]any{"id": reqID, "collectionId": colID, "name": payload.Request.Name, "verb": verb, "url": payload.Request.URL, "headers": payload.Request.Headers, "bodyModel": payload.Request.BodyModel, "httpBodyMode": payload.Request.HttpBodyMode, "rawJsonBody": payload.Request.RawJSONBody, "protoMessageFqmn": payload.Request.ProtoMessageFQMN, "timeoutMs": payload.Request.TimeoutMS},
	}
	c.JSON(http.StatusOK, resp)
}

func isValidHTTPVerb(v string) bool {
	switch strings.ToUpper(v) {
	case "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE":
		return true
	default:
		return false
	}
}

// getDBPool returns the database pool for handlers that need direct DB access.
func (api *API) getDBPool() *pgxpool.Pool {
	return api.pool
}
