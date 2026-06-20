package httpapi

import (
	"encoding/base64"
	"errors"
	"net/http"

	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/gin-gonic/gin"
)

type encodeReq struct {
	MessageType       string            `json:"messageType" binding:"required"`
	Fields            []types.BodyField `json:"fields"`
	ErrorResponseType string            `json:"errorResponseType,omitempty"` // Optional: if encoding fails, try to encode error response
	CollectionID      string            `json:"collectionId,omitempty"`
}

type encodeRes struct {
	ContentType string `json:"contentType"`
	BodyBase64  string `json:"bodyBase64"`
	IsError     bool   `json:"isError,omitempty"`     // True if this is an error response
	Decoded     string `json:"decoded,omitempty"`      // Decoded JSON if this is an error response
}

func (api *API) encodeBody(c *gin.Context) {
	var req encodeReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	reqRunner, err := api.runnerForRequest(c, req.CollectionID)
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
	bytes, err := reqRunner.EncodeBody(req.MessageType, req.Fields)
	if err != nil {
		// If errorResponseType is provided, try to encode the error as a structured error response
		if req.ErrorResponseType != "" {
			errorFields := generateErrorResponseFields(req.ErrorResponseType, err.Error())
			errorBytes, encodeErr := reqRunner.EncodeBody(req.ErrorResponseType, errorFields)
			if encodeErr == nil {
				// Successfully encoded error response - decode it for the frontend
				decoded, _ := reqRunner.DecodeBody(req.ErrorResponseType, errorBytes)
				// Return it with 400 status but include decoded error for frontend display
				c.JSON(http.StatusBadRequest, encodeRes{
					ContentType: "application/x-protobuf",
					BodyBase64:  base64.StdEncoding.EncodeToString(errorBytes),
					IsError:     true,
					Decoded:     decoded,
				})
				return
			}
			// If encoding error response also fails, fall through to plain error
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, encodeRes{
		ContentType: "application/x-protobuf",
		BodyBase64:  base64.StdEncoding.EncodeToString(bytes),
	})
}

type decodeReq struct {
	ResponseType      string `json:"responseType"`
	ErrorResponseType string `json:"errorResponseType"`
	Status            int    `json:"status"`
	BodyBase64        string `json:"bodyBase64" binding:"required"`
	CollectionID      string `json:"collectionId,omitempty"`
}

type decodeRes struct {
	Decoded     string `json:"decoded"`
	DecodeError string `json:"decodeError,omitempty"`
}

func (api *API) decodeBody(c *gin.Context) {
	var req decodeReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	body, err := base64.StdEncoding.DecodeString(req.BodyBase64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid base64 body"})
		return
	}

	// Select message type based on status (2xx -> responseType, else errorResponseType if provided)
	msgType := req.ResponseType
	if req.Status < 200 || req.Status >= 300 {
		if req.ErrorResponseType != "" {
			msgType = req.ErrorResponseType
		}
	}

	if msgType == "" {
		// Nothing to decode; return empty decoded string
		c.JSON(http.StatusOK, decodeRes{Decoded: ""})
		return
	}

	reqRunner, err := api.runnerForRequest(c, req.CollectionID)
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
	decoded, err := reqRunner.DecodeBody(msgType, body)
	if err != nil {
		c.JSON(http.StatusOK, decodeRes{Decoded: "", DecodeError: err.Error()})
		return
	}

	c.JSON(http.StatusOK, decodeRes{Decoded: decoded})
}

// generateErrorResponseFields attempts to generate error response fields from an error message.
// It tries common field names like "message", "error", "code", "errors", etc.
func generateErrorResponseFields(errorResponseType, errorMessage string) []types.BodyField {
	// Try common error response field patterns
	// Most error responses have: message, error, code, or errors[] fields
	fields := []types.BodyField{}
	
	// Try single error message field (most common)
	fields = append(fields, types.BodyField{Path: "message", Value: errorMessage})
	fields = append(fields, types.BodyField{Path: "error", Value: errorMessage})
	fields = append(fields, types.BodyField{Path: "error_message", Value: errorMessage})
	fields = append(fields, types.BodyField{Path: "errorMessage", Value: errorMessage})
	
	// Try error code field
	fields = append(fields, types.BodyField{Path: "code", Value: "VALIDATION_ERROR"})
	fields = append(fields, types.BodyField{Path: "error_code", Value: "VALIDATION_ERROR"})
	fields = append(fields, types.BodyField{Path: "errorCode", Value: "VALIDATION_ERROR"})
	
	// Try repeated errors field (for ErrorResponse with repeated Error messages)
	fields = append(fields, types.BodyField{Path: "errors[0].message", Value: errorMessage})
	fields = append(fields, types.BodyField{Path: "errors[0].code", Value: "VALIDATION_ERROR"})
	
	return fields
}
