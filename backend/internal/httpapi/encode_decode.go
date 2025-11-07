package httpapi

import (
    "encoding/base64"
    "net/http"

    "github.com/datahopper/backend/internal/types"
    "github.com/gin-gonic/gin"
)

type encodeReq struct {
    MessageType string            `json:"messageType" binding:"required"`
    Fields      []types.BodyField `json:"fields"`
}

type encodeRes struct {
    ContentType string `json:"contentType"`
    BodyBase64  string `json:"bodyBase64"`
}

func (api *API) encodeBody(c *gin.Context) {
    var req encodeReq
    if err := c.ShouldBindJSON(&req); err != nil {
        c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
        return
    }

    bytes, err := api.runner.EncodeBody(req.MessageType, req.Fields)
    if err != nil {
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

    decoded, err := api.runner.DecodeBody(msgType, body)
    if err != nil {
        c.JSON(http.StatusOK, decodeRes{Decoded: "", DecodeError: err.Error()})
        return
    }

    c.JSON(http.StatusOK, decodeRes{Decoded: decoded})
}



