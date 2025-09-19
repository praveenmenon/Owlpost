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
// For hosted HTTPS (Firebase → Cloud Run), we must use SameSite=None + Secure
// so the cookie is sent back on the cross-site OAuth callback.
// When running locally over http://localhost, fall back to Lax so Chrome accepts it.
func BuildSessionStore() sessions.Store {
	// 1) Secret
	secret := strings.TrimSpace(os.Getenv("SESSION_SECRET"))
	if secret == "" {
		// Safe dev fallback to avoid empty secret in local runs
		buf := make([]byte, 32)
		_, _ = rand.Read(buf)
		secret = "dev-" + hex.EncodeToString(buf)
	}

	store := cookie.NewStore([]byte(secret))

	// 2) Decide "secure" and "SameSite"
	appURL := strings.ToLower(strings.TrimSpace(os.Getenv("APP_URL")))
	isLocal := strings.HasPrefix(appURL, "http://localhost") ||
		strings.HasPrefix(appURL, "http://127.0.0.1") ||
		strings.HasPrefix(appURL, "http://0.0.0.0")

	// Chrome requires Secure when SameSite=None (except some dev allowances),
	// so use None+Secure for hosted; Lax for plain-http localhost.
	secure := !isLocal
	sameSite := http.SameSiteNoneMode
	if isLocal {
		sameSite = http.SameSiteLaxMode
	}

	// 3) Optional cookie domain
	// Leave blank to create a host-only cookie (recommended).
	// If provided, must be an effective domain like "dh-web-dev.web.app"
	// (no scheme, no path). Values like ".web.app" are invalid and will be ignored.
	domain := strings.TrimSpace(os.Getenv("SESSION_COOKIE_DOMAIN"))
	if strings.Contains(domain, "://") || strings.Contains(domain, "/") || domain == ".web.app" {
		domain = ""
	}

	// 4) Apply options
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

// InstallSessions must be called BEFORE any routes that use sessions (including /login and /callback).
func InstallSessions(r *gin.Engine) {
	r.Use(sessions.Sessions(sessionCookieName, BuildSessionStore()))
}
