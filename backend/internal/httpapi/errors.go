package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// Error handler middleware
func errorHandler(api *API) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()

		// Handle errors
		if len(c.Errors) > 0 {
			err := c.Errors.Last()
			api.logger.Error().Err(err.Err).Msg("Request error")

			c.JSON(http.StatusInternalServerError, gin.H{
				"error": "Internal server error",
			})
		}
	}
}
