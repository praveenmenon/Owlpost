package httpapi

import (
	"net/http"
	"os"
	"strings"

	"github.com/gin-contrib/sessions"
	"github.com/gin-contrib/sessions/cookie"
	"github.com/gin-gonic/gin"
)

// SetupSessions applies the session store and the profile middleware globally.
func (api *API) SetupSessions(r *gin.Engine) {
	store := buildSessionStore()
	r.Use(sessions.Sessions("dh_session", store))
	r.Use(api.sessionProfileMiddleware())
}

func buildSessionStore() sessions.Store {
	secret := os.Getenv("SESSION_SECRET")
	store := cookie.NewStore([]byte(secret))

	// Default for local
	secure := false
	sameSite := http.SameSiteLaxMode

	appURL := os.Getenv("APP_URL") // e.g. https://dh-web-dev.web.app
	if strings.HasPrefix(appURL, "https://") {
		// Cloud Run / Firebase Hosting → cross-site OAuth flow
		secure = true
		sameSite = http.SameSiteNoneMode
	}

	store.Options(sessions.Options{
		Path:     "/",
		MaxAge:   86400 * 7, // 7 days
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
		// Domain: leave empty so the cookie is host-only for the API domain
	})
	return store
}
