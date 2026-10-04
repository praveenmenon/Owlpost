// backend/internal/httpapi/sessions.go
package httpapi

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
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

func isLocalAppURL(appURL string) bool {
	appURL = strings.ToLower(strings.TrimSpace(appURL))
	return strings.HasPrefix(appURL, "http://localhost") ||
		strings.HasPrefix(appURL, "http://127.") ||
		strings.HasPrefix(appURL, "http://0.0.0.0")
}

func normalizedSessionCookieDomain() string {
	domain := strings.TrimSpace(os.Getenv("SESSION_COOKIE_DOMAIN"))
	if strings.Contains(domain, "://") || strings.Contains(domain, "/") || domain == ".web.app" {
		return ""
	}
	return domain
}

// sessionCookieOptions returns create-time cookie options from environment.
func sessionCookieOptions() sessions.Options {
	appURL := strings.ToLower(strings.TrimSpace(os.Getenv("APP_URL")))
	isLocal := isLocalAppURL(appURL)

	secure := !isLocal
	sameSite := http.SameSiteNoneMode
	if isLocal {
		sameSite = http.SameSiteLaxMode
	}

	opts := sessions.Options{
		Path:     "/",
		MaxAge:   int((7 * 24 * time.Hour).Seconds()),
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
	}
	if domain := normalizedSessionCookieDomain(); domain != "" {
		opts.Domain = domain
	}
	return opts
}

// sessionCookieDeleteOptions mirrors create-time attributes with MaxAge=-1.
func sessionCookieDeleteOptions() sessions.Options {
	opts := sessionCookieOptions()
	opts.MaxAge = -1
	return opts
}

func sameSiteString(mode http.SameSite) string {
	switch mode {
	case http.SameSiteDefaultMode:
		return "Lax"
	case http.SameSiteLaxMode:
		return "Lax"
	case http.SameSiteStrictMode:
		return "Strict"
	case http.SameSiteNoneMode:
		return "None"
	default:
		return "Lax"
	}
}

// formatSessionCookieDelete builds a Set-Cookie header that expires the named cookie.
func formatSessionCookieDelete(name string, opts sessions.Options, includeDomain bool) string {
	path := opts.Path
	if path == "" {
		path = "/"
	}
	attrs := []string{
		"Path=" + path,
		"Expires=Thu, 01 Jan 1970 00:00:01 GMT",
		"Max-Age=0",
	}
	if opts.HttpOnly {
		attrs = append(attrs, "HttpOnly")
	}
	if opts.Secure {
		attrs = append(attrs, "Secure")
	}
	attrs = append(attrs, "SameSite="+sameSiteString(opts.SameSite))
	if includeDomain && strings.TrimSpace(opts.Domain) != "" {
		attrs = append(attrs, "Domain="+strings.TrimSpace(opts.Domain))
	}
	return fmt.Sprintf("%s=; %s", name, strings.Join(attrs, "; "))
}

// clearSessionCookies destroys the session and emits Set-Cookie headers that match
// both current and legacy cookie shapes (host-only vs domain-scoped).
func clearSessionCookies(c *gin.Context) {
	sess := sessions.Default(c)
	sess.Clear()
	sess.Options(sessionCookieDeleteOptions())
	_ = sess.Save()

	primary := sessionCookieDeleteOptions()

	// Legacy host-only cookie (no Domain) for sessions created before SESSION_COOKIE_DOMAIN.
	if strings.TrimSpace(primary.Domain) != "" {
		legacy := primary
		legacy.Domain = ""
		c.Writer.Header().Add(
			"Set-Cookie",
			formatSessionCookieDelete(sessionCookieName, legacy, false),
		)
	}

	// Local dev may also have host-only Lax cookies without Secure.
	if isLocalAppURL(os.Getenv("APP_URL")) {
		legacy := sessions.Options{
			Path:     "/",
			MaxAge:   -1,
			HttpOnly: true,
			Secure:   false,
			SameSite: http.SameSiteLaxMode,
		}
		c.Writer.Header().Add(
			"Set-Cookie",
			formatSessionCookieDelete(sessionCookieName, legacy, false),
		)
	}
}

func BuildSessionStore() sessions.Store {
	secret := strings.TrimSpace(os.Getenv("SESSION_SECRET"))
	if secret == "" {
		buf := make([]byte, 32)
		_, _ = rand.Read(buf)
		secret = "dev-" + hex.EncodeToString(buf)
	}
	store := cookie.NewStore([]byte(secret))
	store.Options(sessionCookieOptions())
	return store
}

func InstallSessions(r *gin.Engine) {
	r.Use(sessions.Sessions(sessionCookieName, BuildSessionStore()))
}
