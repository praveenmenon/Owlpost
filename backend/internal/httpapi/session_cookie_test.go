package httpapi

import (
	"net/http"
	"strings"
	"testing"

	"github.com/gin-contrib/sessions"
)

func TestSessionCookieOptions_Local(t *testing.T) {
	t.Setenv("APP_URL", "http://localhost:3000")
	t.Setenv("SESSION_COOKIE_DOMAIN", "")

	opts := sessionCookieOptions()
	if opts.Secure {
		t.Fatal("expected Secure=false for local APP_URL")
	}
	if opts.SameSite != http.SameSiteLaxMode {
		t.Fatalf("expected SameSite=Lax, got %v", opts.SameSite)
	}
	if opts.Domain != "" {
		t.Fatalf("expected empty Domain, got %q", opts.Domain)
	}
}

func TestSessionCookieOptions_Hosted(t *testing.T) {
	t.Setenv("APP_URL", "https://www.owlpostapp.com")
	t.Setenv("SESSION_COOKIE_DOMAIN", ".owlpostapp.com")

	opts := sessionCookieOptions()
	if !opts.Secure {
		t.Fatal("expected Secure=true for hosted APP_URL")
	}
	if opts.SameSite != http.SameSiteNoneMode {
		t.Fatalf("expected SameSite=None, got %v", opts.SameSite)
	}
	if opts.Domain != ".owlpostapp.com" {
		t.Fatalf("expected Domain=.owlpostapp.com, got %q", opts.Domain)
	}
}

func TestSessionCookieDeleteOptions_MatchCreate(t *testing.T) {
	t.Setenv("APP_URL", "https://www.owlpostapp.com")
	t.Setenv("SESSION_COOKIE_DOMAIN", ".owlpostapp.com")

	create := sessionCookieOptions()
	delete := sessionCookieDeleteOptions()

	if delete.MaxAge != -1 {
		t.Fatalf("expected MaxAge=-1, got %d", delete.MaxAge)
	}
	if delete.Secure != create.Secure {
		t.Fatalf("Secure mismatch: create=%v delete=%v", create.Secure, delete.Secure)
	}
	if delete.SameSite != create.SameSite {
		t.Fatalf("SameSite mismatch: create=%v delete=%v", create.SameSite, delete.SameSite)
	}
	if delete.Domain != create.Domain {
		t.Fatalf("Domain mismatch: create=%q delete=%q", create.Domain, delete.Domain)
	}
	if delete.Path != create.Path {
		t.Fatalf("Path mismatch: create=%q delete=%q", create.Path, delete.Path)
	}
	if delete.HttpOnly != create.HttpOnly {
		t.Fatalf("HttpOnly mismatch: create=%v delete=%v", create.HttpOnly, delete.HttpOnly)
	}
}

func TestFormatSessionCookieDelete_Hosted(t *testing.T) {
	opts := sessions.Options{
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteNoneMode,
		Domain:   ".owlpostapp.com",
	}
	header := formatSessionCookieDelete(sessionCookieName, opts, true)
	if !strings.Contains(header, "Domain=.owlpostapp.com") {
		t.Fatalf("expected Domain in header, got %q", header)
	}
	if !strings.Contains(header, "SameSite=None") {
		t.Fatalf("expected SameSite=None in header, got %q", header)
	}
	if !strings.Contains(header, "Max-Age=0") {
		t.Fatalf("expected Max-Age=0 in header, got %q", header)
	}
}

func TestIsLocalAppURL(t *testing.T) {
	if !isLocalAppURL("http://localhost:3000") {
		t.Fatal("localhost should be local")
	}
	if isLocalAppURL("https://www.owlpostapp.com") {
		t.Fatal("hosted URL should not be local")
	}
}

func TestNormalizedSessionCookieDomain_Invalid(t *testing.T) {
	t.Setenv("SESSION_COOKIE_DOMAIN", ".web.app")
	if got := normalizedSessionCookieDomain(); got != "" {
		t.Fatalf("expected invalid domain ignored, got %q", got)
	}
}
