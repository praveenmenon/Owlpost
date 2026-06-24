package httpapi

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestEncodeReq_BindingRequiresMessageType(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/api/encode", bytes.NewReader([]byte(`{}`)))
	c.Request.Header.Set("Content-Type", "application/json")

	var req encodeReq
	if err := c.ShouldBindJSON(&req); err == nil {
		t.Fatal("expected bind error for missing messageType")
	}
}

func TestDecodeReq_BindingRequiresBodyBase64(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/api/decode", bytes.NewReader([]byte(`{"status":200}`)))
	c.Request.Header.Set("Content-Type", "application/json")

	var req decodeReq
	if err := c.ShouldBindJSON(&req); err == nil {
		t.Fatal("expected bind error for missing bodyBase64")
	}
}
