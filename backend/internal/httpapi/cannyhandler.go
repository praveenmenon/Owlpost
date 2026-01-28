package httpapi

import (
	"net/http"
	"os"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

// cannySSOToken generates a JWT token for Canny SSO authentication
func (api *API) cannySSOToken(c *gin.Context) {
	// Check if user is authenticated via session_profile
	sp, ok := c.Get("session_profile")
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}

	userProfile, ok := sp.(map[string]any)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid session"})
		return
	}

	// Extract user information
	email, _ := userProfile["email"].(string)
	if email == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Email is required"})
		return
	}

	// Get user ID from sub (Auth0 subject) or user_id
	userID := ""
	if sub, ok := userProfile["sub"].(string); ok && sub != "" {
		userID = sub
	} else if uid, ok := userProfile["user_id"].(string); ok && uid != "" {
		userID = uid
	} else {
		// Fallback to email if no ID available
		userID = email
	}

	// Get optional fields
	name, _ := userProfile["name"].(string)
	if name == "" {
		// Fallback to email if name not available
		name = email
	}
	avatarURL, _ := userProfile["picture"].(string)
	if avatarURL == "" {
		avatarURL, _ = userProfile["avatar_url"].(string)
	}

	// Get Canny SSO secret from config
	var ssoSecret string
	if api.config != nil {
		ssoSecret = api.config.CannySSOSecret
	}
	if ssoSecret == "" {
		// Fallback to environment variable if config not available
		ssoSecret = os.Getenv("CANNY_SSO_SECRET")
	}
	if ssoSecret == "" {
		api.logger.Error().Msg("CANNY_SSO_SECRET not configured")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "SSO configuration error"})
		return
	}

	// Create JWT token (matching Canny's example structure)
	claims := jwt.MapClaims{
		"email": email,
		"id":    userID,
		"name":  name,
	}

	// avatarURL is optional but preferred
	if avatarURL != "" {
		claims["avatarURL"] = avatarURL
	}
	
	// Optional: Add expiry (Canny respects it if provided)
	// Uncomment if you want token expiry:
	// claims["exp"] = time.Now().Add(1 * time.Hour).Unix()

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	tokenString, err := token.SignedString([]byte(ssoSecret))
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to sign Canny SSO token")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to generate token"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"token": tokenString})
}
