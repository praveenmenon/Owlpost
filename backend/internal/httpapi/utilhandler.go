package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/datahopper/backend/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Global database pool for the httpapi package
var apiRunnerPool *pgxpool.Pool

// testMultipart is a simple test endpoint for debugging multipart form handling
func (api *API) testMultipart(c *gin.Context) {
	// Try to get multipart form
	form, err := c.MultipartForm()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Multipart form error: " + err.Error()})
		return
	}

	// Log what we received
	api.logger.Info().Interface("form", form).Msg("Received multipart form")

	c.JSON(http.StatusOK, gin.H{
		"message": "Multipart form received successfully",
		"files":   len(form.File),
		"values":  len(form.Value),
	})
}

// getUserID extracts UUID from session_profile.user_id if available
func (api *API) getUserID(c *gin.Context) (uuid.UUID, bool) {
	if sp, ok := c.Get("session_profile"); ok {
		if m, ok := sp.(map[string]any); ok {
			if s, ok := m["user_id"].(string); ok {
				if id, err := uuid.Parse(strings.TrimSpace(s)); err == nil {
					return id, true
				}
			}
		}
	}
	return uuid.Nil, false
}

// toHeaderKV converts map headers to HeaderKV slice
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

// parseHeadersJSON parses JSON headers into HeaderKV slice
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

// ApiRunnerPoolSet sets the global database pool for the httpapi package
func ApiRunnerPoolSet(pool *pgxpool.Pool) {
	apiRunnerPool = pool
}
