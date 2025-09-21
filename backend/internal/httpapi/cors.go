package httpapi

import (
	"net/http"
	"os"
	"strings"

	"github.com/gin-gonic/gin"
)

// CORS middleware (env-driven allowlist)
func corsMiddleware(api *API) gin.HandlerFunc {
	// Build an allowlist from env + common localhost ports
	allowed := map[string]struct{}{}

	// From secret-backed env var: "https://dh-web-dev.web.app,https://dh-web-dev.firebaseapp.com,http://localhost:5173"
	for _, raw := range strings.Split(os.Getenv("CORS_ALLOWED_ORIGINS"), ",") {
		o := strings.TrimSpace(raw)
		if o != "" {
			allowed[o] = struct{}{}
		}
	}

	// Always allow local dev
	for _, o := range []string{
		"http://localhost:5173",
		"http://localhost:3000",
		"http://localhost:8080",
		"http://127.0.0.1:5173",
		"http://127.0.0.1:3000",
		"http://127.0.0.1:8080",
	} {
		allowed[o] = struct{}{}
	}

	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" {
			if _, ok := allowed[origin]; ok {
				h := c.Writer.Header()
				h.Set("Access-Control-Allow-Origin", origin) // reflect exact origin (not "*")
				h.Add("Vary", "Origin")
				h.Set("Access-Control-Allow-Credentials", "true")
				h.Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
				h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")

				if c.Request.Method == http.MethodOptions {
					c.AbortWithStatus(http.StatusNoContent)
					return
				}
			}
		}
		c.Next()
	}
}
