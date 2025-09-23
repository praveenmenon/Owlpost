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

// IMPORTANT: Firebase Hosting only forwards a cookie named "__session" to rewrites.
const sessionCookieName = "__session"

func BuildSessionStore() sessions.Store {
	secret := strings.TrimSpace(os.Getenv("SESSION_SECRET"))
	if secret == "" {
		buf := make([]byte, 32)
		_, _ = rand.Read(buf)
		secret = "dev-" + hex.EncodeToString(buf)
	}
	store := cookie.NewStore([]byte(secret))

	appURL := strings.ToLower(strings.TrimSpace(os.Getenv("APP_URL")))
	isLocal := strings.HasPrefix(appURL, "http://localhost") ||
		strings.HasPrefix(appURL, "http://127.") ||
		strings.HasPrefix(appURL, "http://0.0.0.0")

	// Hosted: cross-site OAuth requires SameSite=None + Secure
	secure := !isLocal
	sameSite := http.SameSiteNoneMode
	if isLocal {
		sameSite = http.SameSiteLaxMode
	}

	// Host-only cookie by default; ignore invalid domain values
	domain := strings.TrimSpace(os.Getenv("SESSION_COOKIE_DOMAIN"))
	if strings.Contains(domain, "://") || strings.Contains(domain, "/") || domain == ".web.app" {
		domain = ""
	}

	opts := sessions.Options{
		Path:     "/",
		MaxAge:   int((7 * 24 * time.Hour).Seconds()),
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
	}
	if domain != "" {
		opts.Domain = domain
	}
	store.Options(opts)

	return store
}

func InstallSessions(r *gin.Engine) {
	r.Use(sessions.Sessions(sessionCookieName, BuildSessionStore()))
}
