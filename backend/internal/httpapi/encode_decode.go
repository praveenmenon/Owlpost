package httpapi

import (
	"errors"
	"net/http"

	"github.com/praveenmenon/Owlpost/backend/internal/localapi"
	"github.com/gin-gonic/gin"
)

type encodeReq = localapi.EncodeRequest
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
	res, err := localapi.EncodeBody(reqRunner, req)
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

type decodeReq = localapi.DecodeRequest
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
	res, err := localapi.DecodeBody(reqRunner, req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, res)
}
