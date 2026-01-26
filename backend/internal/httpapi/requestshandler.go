package httpapi

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"
	"time"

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

func (api *API) saveLastResponse(c *gin.Context) {
	collectionID := c.Param("id")
	requestID := c.Param("requestId")

	if apiRunnerPool == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database not configured"})
		return
	}

	type payload struct {
		Status      int               `json:"status"`
		Headers     map[string]string `json:"headers"`
		Decoded     string            `json:"decoded"`
		Raw         string            `json:"raw"`
		DecodeError string            `json:"decodeError"`
	}
	var p payload
	if err := c.ShouldBindJSON(&p); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	collectionUUID, err := uuid.Parse(collectionID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid collection ID"})
		return
	}
	requestUUID, err := uuid.Parse(requestID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request ID"})
		return
	}

	// Ownership check (same approach as other handlers)
	ctx := context.Background()
	uid, hasUID := api.getUserID(c)
	var okOwner bool
	if hasUID {
		_ = apiRunnerPool.QueryRow(ctx, `
			SELECT EXISTS(
				SELECT 1
				FROM requests r
				JOIN collections c ON c.id=r.collection_id
				WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3
			)`, requestUUID, collectionUUID, uid).Scan(&okOwner)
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
			_ = apiRunnerPool.QueryRow(ctx, `
				SELECT EXISTS(
					SELECT 1
					FROM requests r
					JOIN collections c ON c.id=r.collection_id
					WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3
				)`, requestUUID, collectionUUID, ownerSub).Scan(&okOwner)
		}
	}
	if !okOwner {
		c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
		return
	}

	respObj := map[string]any{
		"status":      p.Status,
		"headers":     p.Headers,
		"decoded":     p.Decoded,
		"raw":         p.Raw,
		"decodeError": p.DecodeError,
	}
	buf, err := json.Marshal(respObj)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid response payload"})
		return
	}
	_, updErr := apiRunnerPool.Exec(ctx, `UPDATE requests SET last_response=$3, last_response_at=NOW() WHERE id=$1 AND collection_id=$2`, requestUUID, collectionUUID, buf)

	if updErr != nil {
		api.logger.Error().Err(updErr).Str("requestId", requestID).Msg("Failed to save last response to database (local-exec)")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save last response"})
		return
	}
	c.Status(http.StatusNoContent)
}

// Request execution
func (api *API) runRequest(c *gin.Context) {
	var req runner.RunReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Persist last response only when we can validate request ownership.
	// This prevents cross-tenant writes when /api/run is used without auth (e.g., when collectionId is empty).
	persistLastResponse := func(respObj map[string]any) {
		if apiRunnerPool == nil {
			return
		}

		requestID := strings.TrimSpace(req.RequestId)
		if requestID == "" {
			return
		}
		collectionID := strings.TrimSpace(req.CollectionId)
		if collectionID == "" {
			// Without collectionId we can't safely validate ownership; skip persistence.
			api.logger.Warn().Str("requestId", requestID).Msg("Skipping last response persistence: missing collectionId")
			return
		}

		requestUUID, err := uuid.Parse(requestID)
		if err != nil {
			api.logger.Warn().Str("requestId", requestID).Msg("Skipping last response persistence: invalid requestId")
			return
		}
		collectionUUID, err := uuid.Parse(collectionID)
		if err != nil {
			api.logger.Warn().Str("collectionId", collectionID).Str("requestId", requestID).Msg("Skipping last response persistence: invalid collectionId")
			return
		}

		buf, err := json.Marshal(respObj)
		if err != nil {
			api.logger.Warn().Err(err).Str("requestId", requestID).Msg("Skipping last response persistence: failed to marshal response")
			return
		}

		ctx := c.Request.Context()

		uid, hasUID := api.getUserID(c)
		if hasUID {
			// Update only if the request belongs to a collection owned by this user.
			tag, updErr := apiRunnerPool.Exec(ctx, `
				UPDATE requests r
				SET last_response=$1, last_response_at=NOW()
				FROM collections c
				WHERE r.id=$2 AND r.collection_id=$3 AND c.id=r.collection_id AND c.owner_id=$4`,
				buf, requestUUID, collectionUUID, uid,
			)
			if updErr != nil {
				api.logger.Error().Err(updErr).Str("requestId", requestID).Str("collectionId", collectionID).Msg("Failed to save last response to database")
				return
			}
			if tag.RowsAffected() == 0 {
				api.logger.Warn().Str("requestId", requestID).Str("collectionId", collectionID).Msg("Skipping last response persistence: request not found or not owned by user")
			}
			return
		}

		// Legacy fallback to owner_sub when no internal user_id is available.
		var ownerSub string
		if sp, ok := c.Get("session_profile"); ok {
			if m, ok := sp.(map[string]any); ok {
				if s, ok := m["sub"].(string); ok {
					ownerSub = strings.TrimSpace(s)
				}
			}
		}
		if ownerSub == "" {
			api.logger.Warn().Str("requestId", requestID).Str("collectionId", collectionID).Msg("Skipping last response persistence: user not authenticated")
			return
		}

		tag, updErr := apiRunnerPool.Exec(ctx, `
			UPDATE requests r
			SET last_response=$1, last_response_at=NOW()
			FROM collections c
			WHERE r.id=$2 AND r.collection_id=$3 AND c.id=r.collection_id AND c.owner_sub=$4`,
			buf, requestUUID, collectionUUID, ownerSub,
		)
		if updErr != nil {
			api.logger.Error().Err(updErr).Str("requestId", requestID).Str("collectionId", collectionID).Msg("Failed to save last response to database")
			return
		}
		if tag.RowsAffected() == 0 {
			api.logger.Warn().Str("requestId", requestID).Str("collectionId", collectionID).Msg("Skipping last response persistence: request not found or not owned by user")
		}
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

	// Demo URLs are handled via a safe, in-process mock. This avoids any network calls and is safe for prod.
	if isDemoURL(req.URL) {
		mock, err := api.generateMockDemoResponse(&req)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to generate demo mock response")
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		// Persist demo response too (so saved requests keep their last response on refresh),
		// but only after validating ownership.
		persistLastResponse(map[string]any{
			"status":      mock.Status,
			"headers":     mock.Headers,
			"decoded":     mock.Decoded,
			"raw":         mock.Raw,
			"decodeError": mock.DecodeError,
		})
		c.JSON(http.StatusOK, mock)
		return
	}

	// Execute request
	result, err := api.runner.Run(&req)
	if err != nil {
		// If errorResponseType is provided, try to encode the error as a structured error response
		if req.ErrorResponseType != "" {
			errorFields := generateErrorResponseFields(req.ErrorResponseType, err.Error())
			errorBytes, encodeErr := api.runner.EncodeBody(req.ErrorResponseType, errorFields)
			if encodeErr == nil {
				// Successfully encoded error response - decode it and return as RunRes
				errorB64 := base64.StdEncoding.EncodeToString(errorBytes)
				decoded, _ := api.runner.DecodeBody(req.ErrorResponseType, errorBytes)
				errorResult := &runner.RunRes{
					Status: 400,
					Headers: map[string]string{
						"Content-Type":     "application/x-protobuf",
						"X-Error-Response": "true",
					},
					Decoded: decoded,
					Raw:     "base64:" + errorB64,
				}
				c.JSON(http.StatusOK, errorResult)
				return
			}
			// If encoding error response also fails, fall through to plain error
		}
		api.logger.Error().Err(err).Msg("Failed to execute request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	// Persist last response only after validating ownership.
	persistLastResponse(map[string]any{
		"status":      result.Status,
		"headers":     result.Headers,
		"decoded":     result.Decoded,
		"raw":         result.Raw,
		"decodeError": result.DecodeError,
	})

	c.JSON(http.StatusOK, result)
}

var demoPathRe = regexp.MustCompile(`(?i)/api/demo/`)

func isDemoURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	// Absolute URL
	if u, err := url.Parse(trimmed); err == nil && u != nil {
		if demoPathRe.MatchString(u.Path) {
			return true
		}
	}
	// Fallback for odd inputs
	return demoPathRe.MatchString(trimmed)
}

func (api *API) generateMockDemoResponse(req *runner.RunReq) (*runner.RunRes, error) {
	// For demo requests, we still run the protobuf encoding pipeline for the request body.
	// This validates field types/oneofs and gives users realistic feedback.
	requestProtoB64 := ""
	if strings.TrimSpace(req.ProtoMessage) != "" && len(req.Body) > 0 {
		encodedReq, err := api.runner.EncodeBody(req.ProtoMessage, req.Body)
		if err != nil {
			// If errorResponseType is provided, try to encode the error as a structured error response
			if req.ErrorResponseType != "" {
				errorFields := generateErrorResponseFields(req.ErrorResponseType, err.Error())
				errorBytes, encodeErr := api.runner.EncodeBody(req.ErrorResponseType, errorFields)
				if encodeErr == nil {
					// Successfully encoded error response - return it with 400 status
					errorB64 := base64.StdEncoding.EncodeToString(errorBytes)
					decoded, _ := api.runner.DecodeBody(req.ErrorResponseType, errorBytes)
					return &runner.RunRes{
						Status: 400,
						Headers: map[string]string{
							"Content-Type":     "application/x-protobuf",
							"X-Error-Response": "true",
						},
						Decoded: decoded,
						Raw:     "base64:" + errorB64,
					}, nil
				}
			}
			// If encoding error response also fails, return original error
			return nil, err
		}
		requestProtoB64 = base64.StdEncoding.EncodeToString(encodedReq)
	}

	status := 200
	respType := strings.TrimSpace(req.ResponseType)
	if respType == "" {
		// If not specified, fall back to a sensible default based on URL.
		respType = defaultDemoResponseType(req.URL)
	}

	fields := generateMockFieldsForType(respType, req, requestProtoB64)

	// Encode the mock response as protobuf bytes.
	encodedResp, err := api.runner.EncodeBody(respType, fields)
	if err != nil {
		return nil, err
	}
	respB64 := base64.StdEncoding.EncodeToString(encodedResp)

	decoded, decErr := api.runner.DecodeBody(respType, encodedResp)
	decodeError := ""
	if decErr != nil {
		decodeError = decErr.Error()
	}

	return &runner.RunRes{
		Status: status,
		Headers: map[string]string{
			"Content-Type":    "application/x-protobuf",
			"X-Demo-Response": "true",
			"X-Demo-Type":     respType,
		},
		Decoded:     decoded,
		Raw:         "base64:" + respB64,
		DecodeError: decodeError,
	}, nil
}

func defaultDemoResponseType(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u == nil {
		return "demo.v1.CreateUserResponse"
	}
	p := u.Path
	if strings.Contains(p, "/api/demo/users/list") {
		return "demo.v1.ListUsersResponse"
	}
	if strings.Contains(p, "/api/demo/users/") {
		return "demo.v1.GetUserResponse"
	}
	return "demo.v1.CreateUserResponse"
}

func generateMockFieldsForType(responseType string, req *runner.RunReq, requestProtoB64 string) []types.BodyField {
	nowSec := time.Now().Unix()

	// The demo types are stable; keep the switch explicit so it's easy to evolve.
	switch strings.TrimSpace(responseType) {
	case "demo.v1.CreateUserResponse":
		fields := []types.BodyField{
			{Path: "user_id", Value: "user-123"},
			{Path: "status", Value: "success"},
			{Path: "created_user.id", Value: "user-123"},
			{Path: "created_user.first_name", Value: "John"},
			{Path: "created_user.last_name", Value: "Doe"},
			{Path: "created_user.email", Value: "john@example.com"},
			{Path: "created_user.age", Value: 30},
			{Path: "created_user.user_id", Value: int64(9007199254740991)},
			{Path: "created_user.score", Value: 1337},
			{Path: "created_user.points", Value: int64(9007199254740990)},
			{Path: "created_user.signed_score", Value: -42},
			{Path: "created_user.signed_points", Value: int64(-1234567)},
			{Path: "created_user.fixed_id", Value: 4294967295},
			{Path: "created_user.fixed_ts", Value: int64(9007199254740991)},
			{Path: "created_user.sfixed_value", Value: 2147483647},
			{Path: "created_user.sfixed_large", Value: int64(9007199254740991)},
			{Path: "created_user.rating", Value: 4.5},
			{Path: "created_user.balance", Value: 1234.5678},
			{Path: "created_user.is_active", Value: true},
			{Path: "created_user.is_verified", Value: false},
			{Path: "created_user.avatar", Value: "aGVsbG8="},
			{Path: "created_user.signature", Value: "ZGF0YWhvcHBlcg=="},
			{Path: "created_user.status", Value: "USER_STATUS_ACTIVE"},
			{Path: "created_user.created_at.seconds", Value: nowSec - 60},
			{Path: "created_user.created_at.nanos", Value: 0},
			{Path: "created_user.updated_at.seconds", Value: nowSec},
			{Path: "created_user.updated_at.nanos", Value: 0},
			{Path: "created_user.session_duration", Value: "3600s"},
			{Path: "created_user.address.street", Value: "123 Main St"},
			{Path: "created_user.address.city", Value: "San Francisco"},
			{Path: "created_user.address.state", Value: "CA"},
			{Path: "created_user.address.zip_code", Value: "94102"},
			{Path: "created_user.address.country", Value: "USA"},
			{Path: "created_user.tags", Value: []any{"developer", "premium"}},
			{Path: "created_user.scores", Value: []any{95, 87, 92}},
			{Path: "created_user.previous_addresses[0].street", Value: "1 Old Rd"},
			{Path: "created_user.previous_addresses[0].city", Value: "Austin"},
			{Path: "created_user.previous_addresses[0].state", Value: "TX"},
			{Path: "created_user.previous_addresses[0].zip_code", Value: "73301"},
			{Path: "created_user.previous_addresses[0].country", Value: "USA"},
			{Path: "created_user.metadata.plan", Value: "pro"},
			{Path: "created_user.metadata.source", Value: "demo"},
			{Path: "created_user.address_book.home.street", Value: "10 Home St"},
			{Path: "created_user.address_book.home.city", Value: "Seattle"},
			{Path: "created_user.address_book.home.state", Value: "WA"},
			{Path: "created_user.address_book.home.zip_code", Value: "98101"},
			{Path: "created_user.address_book.home.country", Value: "USA"},
			{Path: "created_user.nickname", Value: "JD"},
			{Path: "created_user.optional_age", Value: 31},
			{Path: "created_at.seconds", Value: nowSec},
			{Path: "created_at.nanos", Value: 0},
			{Path: "warnings", Value: []any{"This is demo data", "Edit fields to explore types"}},
			{Path: "metadata.demo", Value: "true"},
			{Path: "metadata.request_url", Value: strings.TrimSpace(req.URL)},
		}
		if requestProtoB64 != "" {
			fields = append(fields, types.BodyField{Path: "metadata.request_proto_base64", Value: requestProtoB64})
		}
		return fields

	case "demo.v1.GetUserResponse":
		id := extractDemoUserID(req.URL)
		fields := []types.BodyField{
			{Path: "user.id", Value: id},
			{Path: "user.first_name", Value: "Jane"},
			{Path: "user.last_name", Value: "Doe"},
			{Path: "user.email", Value: "jane@example.com"},
			{Path: "user.age", Value: 28},
			{Path: "user.user_id", Value: int64(123456789)},
			{Path: "user.score", Value: 100},
			{Path: "user.points", Value: int64(9999)},
			{Path: "user.rating", Value: 4.2},
			{Path: "user.balance", Value: 42.01},
			{Path: "user.is_active", Value: true},
			{Path: "user.is_verified", Value: true},
			{Path: "user.avatar", Value: "aGVsbG8="},
			{Path: "user.signature", Value: "ZGF0YWhvcHBlcg=="},
			{Path: "user.status", Value: "USER_STATUS_ACTIVE"},
			{Path: "user.created_at.seconds", Value: nowSec - 3600},
			{Path: "user.created_at.nanos", Value: 0},
			{Path: "user.updated_at.seconds", Value: nowSec},
			{Path: "user.updated_at.nanos", Value: 0},
			{Path: "user.session_duration", Value: "1800s"},
			{Path: "user.address.street", Value: "456 Oak Ave"},
			{Path: "user.address.city", Value: "San Francisco"},
			{Path: "user.address.state", Value: "CA"},
			{Path: "user.address.zip_code", Value: "94103"},
			{Path: "user.address.country", Value: "USA"},
			{Path: "user.tags", Value: []any{"designer", "beta"}},
			{Path: "user.scores", Value: []any{10, 20, 30}},
			{Path: "user.metadata.key1", Value: "value1"},
			{Path: "user.metadata.key2", Value: "value2"},
			{Path: "retrieved_at.seconds", Value: nowSec},
			{Path: "retrieved_at.nanos", Value: 0},
			{Path: "metadata.demo", Value: "true"},
			{Path: "metadata.user_id", Value: id},
		}
		return fields

	case "demo.v1.UpdateUserResponse":
		id := extractDemoUserID(req.URL)
		fields := []types.BodyField{
			{Path: "updated_user.id", Value: id},
			{Path: "updated_user.first_name", Value: "Jane"},
			{Path: "updated_user.last_name", Value: "Doe"},
			{Path: "updated_user.email", Value: "jane.updated@example.com"},
			{Path: "updated_user.status", Value: "USER_STATUS_ACTIVE"},
			{Path: "updated_user.updated_at.seconds", Value: nowSec},
			{Path: "updated_user.updated_at.nanos", Value: 0},
			{Path: "updated_at.seconds", Value: nowSec},
			{Path: "updated_at.nanos", Value: 0},
			{Path: "changed_fields", Value: []any{"first_name", "email", "status"}},
			{Path: "metadata.demo", Value: "true"},
		}
		if requestProtoB64 != "" {
			fields = append(fields, types.BodyField{Path: "metadata.request_proto_base64", Value: requestProtoB64})
		}
		return fields

	case "demo.v1.ListUsersResponse":
		return []types.BodyField{
			{Path: "users[0].id", Value: "user-1"},
			{Path: "users[0].first_name", Value: "Alice"},
			{Path: "users[0].last_name", Value: "Anderson"},
			{Path: "users[0].email", Value: "alice@example.com"},
			{Path: "users[0].age", Value: 25},
			{Path: "users[0].status", Value: "USER_STATUS_ACTIVE"},
			{Path: "users[0].tags", Value: []any{"developer"}},

			{Path: "users[1].id", Value: "user-2"},
			{Path: "users[1].first_name", Value: "Bob"},
			{Path: "users[1].last_name", Value: "Brown"},
			{Path: "users[1].email", Value: "bob@example.com"},
			{Path: "users[1].age", Value: 31},
			{Path: "users[1].status", Value: "USER_STATUS_INACTIVE"},
			{Path: "users[1].tags", Value: []any{"premium"}},

			{Path: "next_page_token", Value: "token-123"},
			{Path: "total_count", Value: 42},
			{Path: "retrieved_at.seconds", Value: nowSec},
			{Path: "retrieved_at.nanos", Value: 0},
			{Path: "metadata.demo", Value: "true"},
		}
	default:
		// Generic fallback for any other message types
		return []types.BodyField{
			{Path: "metadata.demo", Value: "true"},
		}
	}
}

func extractDemoUserID(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u == nil {
		return "user-123"
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	for i := 0; i < len(parts); i++ {
		if parts[i] == "users" && i+1 < len(parts) && parts[i+1] != "" {
			return parts[i+1]
		}
	}
	return "user-123"
}
