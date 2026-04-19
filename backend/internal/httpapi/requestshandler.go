package httpapi

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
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

	if api.pool != nil {
		ctx := c.Request.Context()
		collectionUUID, err := uuid.Parse(collectionID)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid collection ID"})
			return
		}
		// Ownership check
		uid, hasUID := api.getUserID(c)
		var okOwner bool
		if hasUID {
			_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1 AND owner_id=$2)`, collectionUUID, uid).Scan(&okOwner)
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
				_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1 AND owner_sub=$2)`, collectionUUID, ownerSub).Scan(&okOwner)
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
		_, err = api.pool.Exec(ctx, `INSERT INTO requests (id, collection_id, name, verb, url) VALUES ($1,$2,$3,$4,$5)`, id, collectionUUID, req.Name, req.Method, url)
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
	if api.pool != nil {
		ctx := c.Request.Context()
		var uuidID uuid.UUID
		var rname, verb, url string
		uid, hasUID := api.getUserID(c)
		var row pgx.Row
		if hasUID {
			row = api.pool.QueryRow(ctx, `SELECT r.id, r.name, r.verb, r.url FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3`, requestID, collectionID, uid)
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
				row = api.pool.QueryRow(ctx, `SELECT r.id, r.name, r.verb, r.url FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3`, requestID, collectionID, ownerSub)
			} else {
				row = api.pool.QueryRow(ctx, `SELECT r.id, r.name, r.verb, r.url FROM requests r WHERE r.id=$1 AND r.collection_id=$2`, requestID, collectionID)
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

	if api.pool != nil {
		ctx := c.Request.Context()
		// Ownership pre-check
		uid, hasUID := api.getUserID(c)
		var allowed bool
		if hasUID {
			_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3)`, requestID, collectionID, uid).Scan(&allowed)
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
				_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3)`, requestID, collectionID, ownerSub).Scan(&allowed)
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
		ct, err := api.pool.Exec(ctx, `UPDATE requests SET name=$2, verb=$3, url=$4 WHERE id=$1 AND collection_id=$5`, requestID, req.Name, req.Method, url, collectionID)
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
	if api.pool != nil {
		ctx := c.Request.Context()
		// Ownership pre-check
		uid, hasUID := api.getUserID(c)
		var allowed bool
		if hasUID {
			_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3)`, requestID, collectionID, uid).Scan(&allowed)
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
				_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3)`, requestID, collectionID, ownerSub).Scan(&allowed)
			}
		}
		if !allowed {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}

		ct, err := api.pool.Exec(ctx, `DELETE FROM requests WHERE id=$1 AND collection_id=$2`, requestID, collectionID)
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

	if api.pool == nil {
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
	ctx := c.Request.Context()
	uid, hasUID := api.getUserID(c)
	var okOwner bool
	if hasUID {
		_ = api.pool.QueryRow(ctx, `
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
			_ = api.pool.QueryRow(ctx, `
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
	_, updErr := api.pool.Exec(ctx, `UPDATE requests SET last_response=$3, last_response_at=NOW() WHERE id=$1 AND collection_id=$2`, requestUUID, collectionUUID, buf)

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
		if api.pool == nil {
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
			tag, updErr := api.pool.Exec(ctx, `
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

		tag, updErr := api.pool.Exec(ctx, `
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
		if rows, err := api.pool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, req.CollectionId); err == nil {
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
		if rows, err := api.pool.Query(c, `SELECT name, content FROM protobufs WHERE deleted_at IS NULL AND owner_id=$1`, uid); err == nil {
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

	// Validate that the request proto message type matches what the demo endpoint expects.
	// If the user cleared the type (empty), we skip validation so they can freely experiment.
	if expected := expectedRequestType(req.URL, req.Method); expected != "" && req.ProtoMessage != "" && req.ProtoMessage != expected {
		errFields := []types.BodyField{
			{Path: "message", Value: fmt.Sprintf("This endpoint expects %s but received %s", expected, req.ProtoMessage)},
			{Path: "code", Value: "INVALID_REQUEST_TYPE"},
			{Path: "details", Value: []any{
				fmt.Sprintf("Expected: %s", expected),
				fmt.Sprintf("Got: %s", req.ProtoMessage),
				"Change the Request Message Type in the Protobuf Configuration tab",
			}},
			{Path: "metadata.demo", Value: "true"},
		}
		errorType := "demo.v1.ErrorResponse"
		encodedErr, encErr := api.runner.EncodeBody(errorType, errFields)
		if encErr == nil {
			errB64 := base64.StdEncoding.EncodeToString(encodedErr)
			decoded, _ := api.runner.DecodeBody(errorType, encodedErr)
			return &runner.RunRes{
				Status: 400,
				Headers: map[string]string{
					"Content-Type":     "application/x-protobuf",
					"X-Demo-Response":  "true",
					"X-Error-Response": "true",
				},
				Decoded: decoded,
				Raw:     "base64:" + errB64,
			}, nil
		}
		// If encoding fails, fall through to the normal path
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

// ---------------------------------------------------------------------------
// Body-reflection helpers: read values from the request body with fallback
// ---------------------------------------------------------------------------

// extractBodyValue returns the value of a field from the request body by path.
func extractBodyValue(body []types.BodyField, path string) (interface{}, bool) {
	for _, f := range body {
		if f.Path == path {
			return f.Value, true
		}
	}
	return nil, false
}

// bodyStringOr returns the string value at path from body, or the fallback.
func bodyStringOr(body []types.BodyField, path, fallback string) string {
	if v, ok := extractBodyValue(body, path); ok {
		if s, ok := v.(string); ok && s != "" {
			return s
		}
	}
	return fallback
}

// bodyNumericOr returns the numeric value at path from body as an interface{},
// preserving the original type (float64 from JSON, int, int64, etc.), or the fallback.
func bodyNumericOr(body []types.BodyField, path string, fallback interface{}) interface{} {
	if v, ok := extractBodyValue(body, path); ok {
		switch v.(type) {
		case float64, int, int64, int32, uint32, uint64:
			return v
		case string:
			// ignore strings for numeric fields
		}
	}
	return fallback
}

// bodyBoolOr returns the bool value at path from body, or the fallback.
func bodyBoolOr(body []types.BodyField, path string, fallback bool) bool {
	if v, ok := extractBodyValue(body, path); ok {
		if b, ok := v.(bool); ok {
			return b
		}
	}
	return fallback
}

// bodySliceOr returns the []any value at path from body, or the fallback.
func bodySliceOr(body []types.BodyField, path string, fallback []any) []any {
	if v, ok := extractBodyValue(body, path); ok {
		if s, ok := v.([]any); ok && len(s) > 0 {
			return s
		}
	}
	return fallback
}

// bodyHas returns true if the body contains a field with the given path.
func bodyHas(body []types.BodyField, path string) bool {
	_, ok := extractBodyValue(body, path)
	return ok
}

// bodyIntOr returns an int value at path from body, or the fallback.
// JSON numbers arrive as float64, so we convert.
func bodyIntOr(body []types.BodyField, path string, fallback int) int {
	if v, ok := extractBodyValue(body, path); ok {
		switch n := v.(type) {
		case float64:
			return int(math.Round(n))
		case int:
			return n
		case int64:
			return int(n)
		case int32:
			return int(n)
		}
	}
	return fallback
}

// ---------------------------------------------------------------------------
// Request proto message validation for demo endpoints
// ---------------------------------------------------------------------------

// expectedRequestType returns the expected request proto message for a demo URL,
// or "" if no request body is expected (e.g. GET).
func expectedRequestType(rawURL, method string) string {
	u, _ := url.Parse(strings.TrimSpace(rawURL))
	if u == nil {
		return ""
	}
	p := u.Path
	switch {
	case strings.Contains(p, "/api/demo/users/list"):
		return "demo.v1.ListUsersRequest"
	case strings.Contains(p, "/api/demo/users/") && strings.EqualFold(method, "PUT"):
		return "demo.v1.UpdateUserRequest"
	case strings.Contains(p, "/api/demo/users") && strings.EqualFold(method, "POST"):
		return "demo.v1.CreateUserRequest"
	default:
		return ""
	}
}

func generateMockFieldsForType(responseType string, req *runner.RunReq, requestProtoB64 string) []types.BodyField {
	nowSec := time.Now().Unix()

	// The demo types are stable; keep the switch explicit so it's easy to evolve.
	switch strings.TrimSpace(responseType) {
	case "demo.v1.CreateUserResponse":
		// Reflect request body fields (under "user.*") back into the response.
		// Every field falls back to a sensible default when not provided.
		b := req.Body
		userID := bodyStringOr(b, "user.id", "user-123")
		fields := []types.BodyField{
			{Path: "user_id", Value: userID},
			{Path: "status", Value: "success"},
			// UserProfile fields — reflected from request body
			{Path: "created_user.id", Value: userID},
			{Path: "created_user.first_name", Value: bodyStringOr(b, "user.first_name", "John")},
			{Path: "created_user.last_name", Value: bodyStringOr(b, "user.last_name", "Doe")},
			{Path: "created_user.email", Value: bodyStringOr(b, "user.email", "john@example.com")},
			{Path: "created_user.age", Value: bodyNumericOr(b, "user.age", 30)},
			{Path: "created_user.user_id", Value: bodyNumericOr(b, "user.user_id", int64(9007199254740991))},
			{Path: "created_user.score", Value: bodyNumericOr(b, "user.score", 1337)},
			{Path: "created_user.points", Value: bodyNumericOr(b, "user.points", int64(9007199254740990))},
			{Path: "created_user.signed_score", Value: bodyNumericOr(b, "user.signed_score", -42)},
			{Path: "created_user.signed_points", Value: bodyNumericOr(b, "user.signed_points", int64(-1234567))},
			{Path: "created_user.fixed_id", Value: bodyNumericOr(b, "user.fixed_id", 4294967295)},
			{Path: "created_user.fixed_ts", Value: bodyNumericOr(b, "user.fixed_ts", int64(9007199254740991))},
			{Path: "created_user.sfixed_value", Value: bodyNumericOr(b, "user.sfixed_value", 2147483647)},
			{Path: "created_user.sfixed_large", Value: bodyNumericOr(b, "user.sfixed_large", int64(9007199254740991))},
			{Path: "created_user.rating", Value: bodyNumericOr(b, "user.rating", 4.5)},
			{Path: "created_user.balance", Value: bodyNumericOr(b, "user.balance", 1234.5678)},
			{Path: "created_user.is_active", Value: bodyBoolOr(b, "user.is_active", true)},
			{Path: "created_user.is_verified", Value: bodyBoolOr(b, "user.is_verified", false)},
			{Path: "created_user.avatar", Value: bodyStringOr(b, "user.avatar", "aGVsbG8=")},
			{Path: "created_user.signature", Value: bodyStringOr(b, "user.signature", "ZGF0YWhvcHBlcg==")},
			{Path: "created_user.status", Value: bodyStringOr(b, "user.status", "USER_STATUS_ACTIVE")},
			// Timestamps — always server-generated
			{Path: "created_user.created_at.seconds", Value: nowSec - 60},
			{Path: "created_user.created_at.nanos", Value: 0},
			{Path: "created_user.updated_at.seconds", Value: nowSec},
			{Path: "created_user.updated_at.nanos", Value: 0},
			{Path: "created_user.session_duration", Value: bodyStringOr(b, "user.session_duration", "3600s")},
			// Address — reflected
			{Path: "created_user.address.street", Value: bodyStringOr(b, "user.address.street", "123 Main St")},
			{Path: "created_user.address.city", Value: bodyStringOr(b, "user.address.city", "San Francisco")},
			{Path: "created_user.address.state", Value: bodyStringOr(b, "user.address.state", "CA")},
			{Path: "created_user.address.zip_code", Value: bodyStringOr(b, "user.address.zip_code", "94102")},
			{Path: "created_user.address.country", Value: bodyStringOr(b, "user.address.country", "USA")},
			// Repeated fields — reflected
			{Path: "created_user.tags", Value: bodySliceOr(b, "user.tags", []any{"developer", "premium"})},
			{Path: "created_user.scores", Value: bodySliceOr(b, "user.scores", []any{95, 87, 92})},
			// Nested repeated — use defaults (complex structure)
			{Path: "created_user.previous_addresses[0].street", Value: bodyStringOr(b, "user.previous_addresses[0].street", "1 Old Rd")},
			{Path: "created_user.previous_addresses[0].city", Value: bodyStringOr(b, "user.previous_addresses[0].city", "Austin")},
			{Path: "created_user.previous_addresses[0].state", Value: bodyStringOr(b, "user.previous_addresses[0].state", "TX")},
			{Path: "created_user.previous_addresses[0].zip_code", Value: bodyStringOr(b, "user.previous_addresses[0].zip_code", "73301")},
			{Path: "created_user.previous_addresses[0].country", Value: bodyStringOr(b, "user.previous_addresses[0].country", "USA")},
			// Maps — reflected
			{Path: "created_user.metadata.plan", Value: bodyStringOr(b, "user.metadata.plan", "pro")},
			{Path: "created_user.metadata.source", Value: bodyStringOr(b, "user.metadata.source", "demo")},
			{Path: "created_user.address_book.home.street", Value: bodyStringOr(b, "user.address_book.home.street", "10 Home St")},
			{Path: "created_user.address_book.home.city", Value: bodyStringOr(b, "user.address_book.home.city", "Seattle")},
			{Path: "created_user.address_book.home.state", Value: bodyStringOr(b, "user.address_book.home.state", "WA")},
			{Path: "created_user.address_book.home.zip_code", Value: bodyStringOr(b, "user.address_book.home.zip_code", "98101")},
			{Path: "created_user.address_book.home.country", Value: bodyStringOr(b, "user.address_book.home.country", "USA")},
			// Optional fields — reflected
			{Path: "created_user.nickname", Value: bodyStringOr(b, "user.nickname", "JD")},
			{Path: "created_user.optional_age", Value: bodyNumericOr(b, "user.optional_age", 31)},
			// Response-level fields — always server-generated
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
		b := req.Body

		// Reflect fields from "updates.*" in the request body.
		// Track which fields were actually provided so we can build changed_fields dynamically.
		type fieldDef struct {
			respPath string
			reqPath  string
			fallback interface{}
		}
		updateFields := []fieldDef{
			{"updated_user.first_name", "updates.first_name", "Jane"},
			{"updated_user.last_name", "updates.last_name", "Doe"},
			{"updated_user.email", "updates.email", "jane.updated@example.com"},
			{"updated_user.age", "updates.age", 28},
			{"updated_user.status", "updates.status", "USER_STATUS_ACTIVE"},
			{"updated_user.is_active", "updates.is_active", true},
			{"updated_user.rating", "updates.rating", 4.2},
			{"updated_user.balance", "updates.balance", 42.01},
			{"updated_user.nickname", "updates.nickname", ""},
		}

		fields := []types.BodyField{
			{Path: "updated_user.id", Value: id},
		}
		var changedFields []any
		for _, fd := range updateFields {
			val := fd.fallback
			if v, ok := extractBodyValue(b, fd.reqPath); ok {
				val = v
				// Extract the field name from the path (e.g. "updates.first_name" -> "first_name")
				parts := strings.SplitN(fd.reqPath, ".", 2)
				if len(parts) == 2 {
					changedFields = append(changedFields, parts[1])
				}
			}
			// Skip empty-string optional fields that weren't provided
			if s, ok := val.(string); ok && s == "" && !bodyHas(b, fd.reqPath) {
				continue
			}
			fields = append(fields, types.BodyField{Path: fd.respPath, Value: val})
		}

		// Reflect address sub-fields if any updates.address.* are present
		addrFields := []struct{ field, fallback string }{
			{"street", "456 Oak Ave"}, {"city", "San Francisco"}, {"state", "CA"},
			{"zip_code", "94103"}, {"country", "USA"},
		}
		addrChanged := false
		for _, af := range addrFields {
			reqPath := "updates.address." + af.field
			val := bodyStringOr(b, reqPath, af.fallback)
			fields = append(fields, types.BodyField{Path: "updated_user.address." + af.field, Value: val})
			if bodyHas(b, reqPath) {
				addrChanged = true
			}
		}
		if addrChanged {
			changedFields = append(changedFields, "address")
		}

		// If no fields were explicitly changed, fall back to a reasonable default list
		if len(changedFields) == 0 {
			changedFields = []any{"first_name", "email", "status"}
		}

		// Timestamps — always server-generated
		fields = append(fields,
			types.BodyField{Path: "updated_user.updated_at.seconds", Value: nowSec},
			types.BodyField{Path: "updated_user.updated_at.nanos", Value: 0},
			types.BodyField{Path: "updated_at.seconds", Value: nowSec},
			types.BodyField{Path: "updated_at.nanos", Value: 0},
			types.BodyField{Path: "changed_fields", Value: changedFields},
			types.BodyField{Path: "metadata.demo", Value: "true"},
		)
		if requestProtoB64 != "" {
			fields = append(fields, types.BodyField{Path: "metadata.request_proto_base64", Value: requestProtoB64})
		}
		return fields

	case "demo.v1.ListUsersResponse":
		b := req.Body

		// Mock user pool for the list response
		type mockUser struct {
			id, firstName, lastName, email, status string
			age                                    int
			tags                                   []any
		}
		allUsers := []mockUser{
			{"user-1", "Alice", "Anderson", "alice@example.com", "USER_STATUS_ACTIVE", 25, []any{"developer"}},
			{"user-2", "Bob", "Brown", "bob@example.com", "USER_STATUS_INACTIVE", 31, []any{"premium"}},
			{"user-3", "Charlie", "Chen", "charlie@example.com", "USER_STATUS_ACTIVE", 29, []any{"admin"}},
			{"user-4", "Diana", "Davis", "diana@example.com", "USER_STATUS_SUSPENDED", 34, []any{"beta"}},
			{"user-5", "Eve", "Evans", "eve@example.com", "USER_STATUS_ACTIVE", 22, []any{"developer", "premium"}},
		}

		// Respect page_size from request body (capped at 5, default 2)
		pageSize := bodyIntOr(b, "page_size", 2)
		if pageSize < 1 {
			pageSize = 1
		}
		if pageSize > 5 {
			pageSize = 5
		}

		// Optionally filter by status_filter
		statusFilter := bodyStringOr(b, "status_filter", "")
		var filtered []mockUser
		for _, u := range allUsers {
			if statusFilter != "" && statusFilter != "USER_STATUS_UNSPECIFIED" && u.status != statusFilter {
				continue
			}
			filtered = append(filtered, u)
		}
		// If filter produces no results, use all users
		if len(filtered) == 0 {
			filtered = allUsers
		}

		// Limit to pageSize
		if pageSize < len(filtered) {
			filtered = filtered[:pageSize]
		}

		var fields []types.BodyField
		for i, u := range filtered {
			prefix := fmt.Sprintf("users[%d].", i)
			fields = append(fields,
				types.BodyField{Path: prefix + "id", Value: u.id},
				types.BodyField{Path: prefix + "first_name", Value: u.firstName},
				types.BodyField{Path: prefix + "last_name", Value: u.lastName},
				types.BodyField{Path: prefix + "email", Value: u.email},
				types.BodyField{Path: prefix + "age", Value: u.age},
				types.BodyField{Path: prefix + "status", Value: u.status},
				types.BodyField{Path: prefix + "tags", Value: u.tags},
			)
		}

		nextToken := ""
		if pageSize < len(allUsers) {
			nextToken = fmt.Sprintf("token-page2-size%d", pageSize)
		}

		fields = append(fields,
			types.BodyField{Path: "next_page_token", Value: nextToken},
			types.BodyField{Path: "total_count", Value: len(allUsers)},
			types.BodyField{Path: "retrieved_at.seconds", Value: nowSec},
			types.BodyField{Path: "retrieved_at.nanos", Value: 0},
			types.BodyField{Path: "metadata.demo", Value: "true"},
		)
		return fields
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
