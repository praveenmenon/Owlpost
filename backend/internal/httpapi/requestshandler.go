package httpapi

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/demo"
	"github.com/praveenmenon/Owlpost/backend/internal/localapi"
	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/praveenmenon/Owlpost/backend/internal/workspace"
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
		collectionUUID, ok := api.requireCollectionOwned(c, collectionID)
		if !ok {
			return
		}

		id := uuid.New()
		var url sql.NullString
		if strings.TrimSpace(req.URL) != "" {
			url = sql.NullString{String: req.URL, Valid: true}
		}
		_, err := api.pool.Exec(ctx, `INSERT INTO requests (id, collection_id, name, verb, url) VALUES ($1,$2,$3,$4,$5)`, id, collectionUUID, req.Name, req.Method, url)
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
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}
		var uuidID uuid.UUID
		var rname, verb, url string
		row := api.pool.QueryRow(ctx, `
			SELECT r.id, r.name, r.verb, r.url FROM requests r
			JOIN collections c ON r.collection_id = c.id
			WHERE r.id = $1 AND r.collection_id = $2
			  AND (c.owner_id = $3 OR (c.owner_sub = $4 AND c.owner_sub <> ''))`,
			requestID, collectionID, user.UserID, user.Sub)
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
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}
		allowed, err := api.requestInOwnedCollection(ctx, collectionID, requestID, user)
		if err != nil {
			api.logger.Error().Err(err).Msg("request ownership check failed")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to verify request access"})
			return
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
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}
		allowed, err := api.requestInOwnedCollection(ctx, collectionID, requestID, user)
		if err != nil {
			api.logger.Error().Err(err).Msg("request ownership check failed")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to verify request access"})
			return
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

	// Ownership check
	ctx := c.Request.Context()
	user, ok := api.authUserFromContext(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
		return
	}
	okOwner, err := api.requestInOwnedCollection(ctx, collectionUUID.String(), requestUUID.String(), user)
	if err != nil {
		api.logger.Error().Err(err).Msg("saveLastResponse: ownership check failed")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to verify request access"})
		return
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
		user, ok := api.authUserFromContext(c)
		if !ok {
			api.logger.Warn().Str("requestId", requestID).Str("collectionId", collectionID).Msg("Skipping last response persistence: user not authenticated")
			return
		}
		okOwner, err := api.requestInOwnedCollection(ctx, collectionUUID.String(), requestUUID.String(), user)
		if err != nil {
			api.logger.Error().Err(err).Str("requestId", requestID).Str("collectionId", collectionID).Msg("Failed to verify request ownership for last response persistence")
			return
		}
		if !okOwner {
			api.logger.Warn().Str("requestId", requestID).Str("collectionId", collectionID).Msg("Skipping last response persistence: request not found or not owned by user")
			return
		}
		_, updErr := api.pool.Exec(ctx, `UPDATE requests SET last_response=$3, last_response_at=NOW() WHERE id=$1 AND collection_id=$2`, requestUUID, collectionUUID, buf)
		if updErr != nil {
			api.logger.Error().Err(updErr).Str("requestId", requestID).Str("collectionId", collectionID).Msg("Failed to save last response to database")
		}
	}

	// Load owner-scoped protos for encode/decode when collectionId is set or owner globals exist.
	reqRunner, err := api.runnerForRequest(c, req.CollectionId)
	if err != nil {
		if errors.Is(err, ErrCollectionNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "collection not found"})
			return
		}
		if errors.Is(err, ErrInvalidCollectionID) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid collection id"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	// Demo URLs are handled via a safe, in-process mock. This avoids any network calls and is safe for prod.
	if demo.IsDemoURL(req.URL) {
		mock, err := demo.GenerateMockResponse(reqRunner, &req)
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

	// Imported collections may only follow redirects to an already trusted host.
	// A failed provenance lookup must not run as an unrestricted native collection.
	if user, ok := api.authUserFromContext(c); ok && strings.TrimSpace(req.CollectionId) != "" && api.workspace != nil {
		col, colErr := api.workspace.GetCollection(c.Request.Context(), req.CollectionId, user.UserID, user.Sub)
		if colErr != nil {
			if errors.Is(colErr, workspace.ErrCollectionNotFound) {
				c.JSON(http.StatusNotFound, gin.H{"error": "collection not found"})
				return
			}
			api.logger.Error().Err(colErr).Str("collectionId", req.CollectionId).Msg("Failed to load collection for redirect trust")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "collection trust could not be loaded"})
			return
		}
		if col != nil && col.ImportedFrom != nil {
			req.CheckRedirect = localworkspace.RedirectChecker(col.ImportedFrom.TrustedHosts)
		}
	}

	// Execute request
	result, err := reqRunner.Run(&req)
	if err != nil {
		// If errorResponseType is provided, try to encode the error as a structured error response
		if req.ErrorResponseType != "" {
			errorFields := localapi.GenerateErrorResponseFields(req.ErrorResponseType, err.Error())
			errorBytes, encodeErr := reqRunner.EncodeBody(req.ErrorResponseType, errorFields)
			if encodeErr == nil {
				// Successfully encoded error response - decode it and return as RunRes
				errorB64 := base64.StdEncoding.EncodeToString(errorBytes)
				decoded, _ := reqRunner.DecodeBody(req.ErrorResponseType, errorBytes)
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

// runDemoClientStream generates an in-process mock for demo client-streaming RPCs (e.g. BatchCreateUsers).
func (api *API) runDemoClientStream(c *gin.Context) {
	var req struct {
		FullMethod   string              `json:"fullMethod" binding:"required"`
		Messages     [][]types.BodyField `json:"messages" binding:"required"`
		CollectionId string              `json:"collectionId"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	reqRunner, err := api.runnerForRequest(c, req.CollectionId)
	if err != nil {
		if errors.Is(err, ErrCollectionNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "collection not found"})
			return
		}
		if errors.Is(err, ErrInvalidCollectionID) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid collection id"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	mock, err := demo.GenerateMockClientStreamResponse(reqRunner, req.FullMethod, req.Messages)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to generate demo client-stream mock response")
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, mock)
}

// runDemoServerStream generates in-process mock chunks for demo server-streaming RPCs (e.g. StreamUsers).
func (api *API) runDemoServerStream(c *gin.Context) {
	var req runner.RunReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if !demo.IsDemoURL(req.URL) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "url is not a demo endpoint"})
		return
	}

	reqRunner, err := api.runnerForRequest(c, req.CollectionId)
	if err != nil {
		if errors.Is(err, ErrCollectionNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "collection not found"})
			return
		}
		if errors.Is(err, ErrInvalidCollectionID) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid collection id"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	chunks, err := demo.GenerateMockServerStream(reqRunner, &req)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to generate demo server-stream mock")
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"chunks": chunks})
}

// runDemoBidiChunk generates one in-process mock chunk for demo bidi-streaming RPCs (e.g. WatchUser).
func (api *API) runDemoBidiChunk(c *gin.Context) {
	var req struct {
		FullMethod   string            `json:"fullMethod" binding:"required"`
		Body         []types.BodyField `json:"body"`
		Sequence     int               `json:"sequence"`
		CollectionId string            `json:"collectionId"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	reqRunner, err := api.runnerForRequest(c, req.CollectionId)
	if err != nil {
		if errors.Is(err, ErrCollectionNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "collection not found"})
			return
		}
		if errors.Is(err, ErrInvalidCollectionID) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid collection id"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	chunk, err := demo.GenerateMockBidiStreamChunk(reqRunner, req.FullMethod, req.Body, req.Sequence)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to generate demo bidi-stream mock chunk")
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"chunkBase64": chunk})
}
