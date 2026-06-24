package httpapi

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/praveenmenon/Owlpost/backend/internal/localapi"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

type encodeReq struct {
	MessageType       string            `json:"messageType" binding:"required"`
	Fields            []types.BodyField `json:"fields"`
	ErrorResponseType string            `json:"errorResponseType,omitempty"`
	CollectionID      string            `json:"collectionId,omitempty"`
}

func (r encodeReq) toLocal() localapi.EncodeRequest {
	return localapi.EncodeRequest{
		MessageType:       r.MessageType,
		Fields:            r.Fields,
		ErrorResponseType: r.ErrorResponseType,
		CollectionID:      r.CollectionID,
	}
}

type encodeRes = localapi.EncodeResponse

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
	res, err := localapi.EncodeBody(reqRunner, req.toLocal())
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if res.IsError {
		c.JSON(http.StatusBadRequest, res)
		return
	}
	c.JSON(http.StatusOK, res)
}

type decodeReq struct {
	ResponseType      string `json:"responseType"`
	ErrorResponseType string `json:"errorResponseType"`
	Status            int    `json:"status"`
	BodyBase64        string `json:"bodyBase64" binding:"required"`
	CollectionID      string `json:"collectionId,omitempty"`
}

func (r decodeReq) toLocal() localapi.DecodeRequest {
	return localapi.DecodeRequest{
		ResponseType:      r.ResponseType,
		ErrorResponseType: r.ErrorResponseType,
		Status:            r.Status,
		BodyBase64:        r.BodyBase64,
		CollectionID:      r.CollectionID,
	}
}

type decodeRes = localapi.DecodeResponse

func (api *API) decodeBody(c *gin.Context) {
	var req decodeReq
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
	res, err := localapi.DecodeBody(reqRunner, req.toLocal())
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, res)
}
