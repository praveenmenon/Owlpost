// backend/internal/httpapi/sessions.go
package httpapi

import (
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-contrib/sessions"
	"github.com/gin-contrib/sessions/cookie"
	"github.com/gin-gonic/gin"
)

const sessionCookieName = "dh-session"

// BuildSessionStore constructs the cookie store with env-aware options.
// Uses SameSite=Lax for OAuth top-level redirects to work properly.
func BuildSessionStore() sessions.Store {
	secret := strings.TrimSpace(os.Getenv("SESSION_SECRET"))
	if secret == "" {
		// Safe dev fallback to avoid empty secret in local runs
		buf := make([]byte, 32)
		_, _ = rand.Read(buf)
		secret = "dev-" + hex.EncodeToString(buf)
	}

	store := cookie.NewStore([]byte(secret))

	appURL := strings.ToLower(strings.TrimSpace(os.Getenv("APP_URL")))
	secure := strings.HasPrefix(appURL, "https://")

	// Always use Lax for OAuth redirects - works for both local and hosted
	sameSite := http.SameSiteLaxMode

	// Get domain from environment variable, empty for localhost
	domain := strings.TrimSpace(os.Getenv("SESSION_COOKIE_DOMAIN"))

	store.Options(sessions.Options{
		Path:     "/",
		MaxAge:   int((7 * 24 * time.Hour).Seconds()),
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
		Domain:   domain, // Use env var, empty for localhost
	})

	return store
}

// InstallSessions must be called BEFORE any routes that use sessions (including /login and /callback).
func InstallSessions(r *gin.Engine) {
	r.Use(sessions.Sessions(sessionCookieName, BuildSessionStore()))
}
