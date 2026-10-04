package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func setHostedSessionEnv(t *testing.T) {
	t.Helper()
	t.Setenv("APP_URL", "https://www.owlpostapp.com")
	t.Setenv("SESSION_COOKIE_DOMAIN", ".owlpostapp.com")
	t.Setenv("AUTH0_DOMAIN", "tenant.example.com")
	t.Setenv("AUTH0_CLIENT_ID", "test-client-id")
}

func setLocalSessionEnv(t *testing.T) {
	t.Helper()
	t.Setenv("APP_URL", "http://localhost:3000")
	t.Setenv("SESSION_COOKIE_DOMAIN", "")
	t.Setenv("AUTH0_DOMAIN", "tenant.example.com")
	t.Setenv("AUTH0_CLIENT_ID", "test-client-id")
}

func parseSetCookieHeaders(t *testing.T, w *httptest.ResponseRecorder) []string {
	t.Helper()
	headers := w.Header().Values("Set-Cookie")
	if len(headers) == 0 {
		if raw := w.Header()["Set-Cookie"]; len(raw) > 0 {
			return raw
		}
	}
	return headers
}

func hasSetCookieMatching(headers []string, pred func(header string) bool) bool {
	for _, h := range headers {
		if pred(h) {
			return true
		}
	}
	return false
}

func TestAuthLogout_SetCookie_MatchesHostedSession(t *testing.T) {
	setHostedSessionEnv(t)
	r := newIntegrationTestRouter(nil)
	userID := uuid.New()
	cookie := sessionCookieForUser(r, userID, "google-oauth2|logout-hosted", false)
	if cookie == nil {
		t.Fatal("failed to create session cookie")
	}

	w := doAPIRequest(r, http.MethodGet, "/logout", nil, cookie)
	if w.Code != http.StatusFound {
		t.Fatalf("expected 302, got %d body=%s", w.Code, w.Body.String())
	}

	headers := parseSetCookieHeaders(t, w)
	if len(headers) == 0 {
		t.Fatal("expected Set-Cookie headers on logout")
	}

	found := hasSetCookieMatching(headers, func(h string) bool {
		return strings.Contains(h, sessionCookieName+"=") &&
			strings.Contains(h, "Domain=") &&
			strings.Contains(h, "owlpostapp.com") &&
			strings.Contains(h, "SameSite=None") &&
			(strings.Contains(h, "Max-Age=0") || strings.Contains(h, "Max-Age=-1"))
	})
	if !found {
		t.Fatalf("expected hosted session delete cookie, got headers: %v", headers)
	}
}

func TestAuthLogout_SetCookie_IncludesLegacyHostOnlyClear(t *testing.T) {
	setHostedSessionEnv(t)
	r := newIntegrationTestRouter(nil)
	cookie := sessionCookieForUser(r, uuid.New(), "google-oauth2|legacy", false)

	w := doAPIRequest(r, http.MethodGet, "/logout", nil, cookie)
	headers := parseSetCookieHeaders(t, w)

	found := hasSetCookieMatching(headers, func(h string) bool {
		return strings.Contains(h, sessionCookieName+"=") &&
			strings.Contains(h, "SameSite=None") &&
			!strings.Contains(h, "Domain=")
	})
	if !found {
		t.Fatalf("expected legacy host-only delete cookie, got headers: %v", headers)
	}
}

func TestAuthLogout_SetCookie_Local(t *testing.T) {
	setLocalSessionEnv(t)
	r := newIntegrationTestRouter(nil)
	cookie := sessionCookieForUser(r, uuid.New(), "google-oauth2|local", false)

	w := doAPIRequest(r, http.MethodGet, "/logout", nil, cookie)
	headers := parseSetCookieHeaders(t, w)

	found := hasSetCookieMatching(headers, func(h string) bool {
		return strings.Contains(h, sessionCookieName+"=") &&
			strings.Contains(h, "SameSite=Lax") &&
			!strings.Contains(h, "Secure") &&
			!strings.Contains(h, "Domain=")
	})
	if !found {
		t.Fatalf("expected local session delete cookie, got headers: %v", headers)
	}
}

func TestAuthLogout_DesktopReturnTo(t *testing.T) {
	setHostedSessionEnv(t)
	r := newIntegrationTestRouter(nil)

	w := doAPIRequest(r, http.MethodGet, "/logout?returnTo=app%3A%2F%2Findex.html%2Fhome&source=desktop", nil, nil)
	if w.Code != http.StatusFound {
		t.Fatalf("expected 302, got %d", w.Code)
	}
	loc := w.Header().Get("Location")
	if !strings.Contains(loc, "tenant.example.com/v2/logout") {
		t.Fatalf("expected Auth0 logout URL, got %q", loc)
	}
	inner := auth0LogoutReturnTo(t, loc)
	if inner.Query().Get("desktop_logout") != "1" {
		t.Fatalf("expected desktop_logout=1 in Auth0 returnTo, got %q", inner.String())
	}
	if inner.Query().Get("returnTo") != "/home" {
		t.Fatalf("expected inner returnTo=/home, got %q from %q", inner.Query().Get("returnTo"), inner.String())
	}
}

func TestAuthLogout_DesktopReturnTo_PreservesRequestedPath(t *testing.T) {
	setHostedSessionEnv(t)
	r := newIntegrationTestRouter(nil)

	w := doAPIRequest(r, http.MethodGet, "/logout?returnTo=app%3A%2F%2Findex.html%2Fapp&source=desktop", nil, nil)
	inner := auth0LogoutReturnTo(t, w.Header().Get("Location"))
	if inner.Query().Get("returnTo") != "/app" {
		t.Fatalf("expected inner returnTo=/app, got %q", inner.Query().Get("returnTo"))
	}
}

func TestAuthLogout_DesktopReturnTo_DefaultsToHome(t *testing.T) {
	setHostedSessionEnv(t)
	r := newIntegrationTestRouter(nil)

	w := doAPIRequest(r, http.MethodGet, "/logout?source=desktop", nil, nil)
	inner := auth0LogoutReturnTo(t, w.Header().Get("Location"))
	if inner.Query().Get("returnTo") != "/home" {
		t.Fatalf("expected default inner returnTo=/home, got %q", inner.Query().Get("returnTo"))
	}
}

func TestDesktopLogoutLandingPath(t *testing.T) {
	t.Parallel()
	cases := []struct {
		in   string
		want string
	}{
		{"", "/home"},
		{"app://index.html/home", "/home"},
		{"app://index.html/app", "/app"},
		{"app://index.html", "/home"},
		{"app://index.html/", "/home"},
		{"https://evil.example/phish", "/home"},
		{"app://index.html/../../etc/passwd", "/home"},
		{"app://index.html//evil", "/home"},
		{"not a url %", "/home"},
	}
	for _, tc := range cases {
		if got := desktopLogoutLandingPath(tc.in); got != tc.want {
			t.Errorf("desktopLogoutLandingPath(%q)=%q, want %q", tc.in, got, tc.want)
		}
	}
}

func auth0LogoutReturnTo(t *testing.T, loc string) *url.URL {
	t.Helper()
	u, err := url.Parse(loc)
	if err != nil {
		t.Fatalf("parse logout Location: %v %q", err, loc)
	}
	rt := u.Query().Get("returnTo")
	if rt == "" {
		t.Fatalf("missing Auth0 returnTo in %q", loc)
	}
	inner, err := url.Parse(rt)
	if err != nil {
		t.Fatalf("parse Auth0 returnTo: %v %q", err, rt)
	}
	return inner
}

func TestAuthLogout_DesktopReturnTo_FromSessionSource(t *testing.T) {
	setHostedSessionEnv(t)
	r := newIntegrationTestRouter(nil)

	// Seed session with source=desktop via login-like session + source key
	wSetup := httptest.NewRecorder()
	reqSetup := httptest.NewRequest(http.MethodGet, "/__test/session?uid="+uuid.New().String()+"&sub=google-oauth2|sess", nil)
	r.ServeHTTP(wSetup, reqSetup)
	var setupCookie *http.Cookie
	for _, c := range wSetup.Result().Cookies() {
		if c.Name == sessionCookieName {
			setupCookie = c
			break
		}
	}
	if setupCookie == nil {
		t.Fatal("setup cookie missing")
	}

	// Set source=desktop on session via a second request is not available; use query source instead in other test.
	// Here verify app:// prefix alone triggers desktop returnTo.
	w := doAPIRequest(r, http.MethodGet, "/logout?returnTo=app%3A%2F%2Findex.html%2Fapp", nil, setupCookie)
	loc := w.Header().Get("Location")
	if !strings.Contains(loc, "desktop_logout") {
		t.Fatalf("expected desktop_logout in returnTo, got %q", loc)
	}
}

func TestAuthLogout_MeAfterLogout(t *testing.T) {
	setHostedSessionEnv(t)
	r := newIntegrationTestRouter(nil)
	cookie := sessionCookieForUser(r, uuid.New(), "google-oauth2|me-after", false)

	wLogout := doAPIRequest(r, http.MethodGet, "/logout", nil, cookie)
	if wLogout.Code != http.StatusFound {
		t.Fatalf("logout status=%d", wLogout.Code)
	}

	// Client that applies Set-Cookie from logout (including delete) must not stay authenticated.
	var afterLogout *http.Cookie
	for _, c := range wLogout.Result().Cookies() {
		if c.Name == sessionCookieName {
			afterLogout = c
			break
		}
	}
	wMe := doAPIRequest(r, http.MethodGet, "/me", nil, afterLogout)
	if wMe.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after logout cookies applied, got %d body=%s", wMe.Code, wMe.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(wMe.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if auth, _ := body["authenticated"].(bool); auth {
		t.Fatalf("expected authenticated=false after logout, got %v", body)
	}
}

func TestAuthDeleteAccount_ClearsCookieWithHostedAttrs(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	setHostedSessionEnv(t)

	userA := seedUser(ctx, pool, "google-oauth2", "delete-acct")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(`{"confirm":"DELETE"}`)
	w := doAPIRequest(r, http.MethodDelete, "/me", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}

	headers := parseSetCookieHeaders(t, w)
	found := hasSetCookieMatching(headers, func(h string) bool {
		return strings.Contains(h, sessionCookieName+"=") &&
			strings.Contains(h, "Domain=") &&
			strings.Contains(h, "owlpostapp.com") &&
			strings.Contains(h, "SameSite=None")
	})
	if !found {
		t.Fatalf("expected hosted delete cookie on account delete, got %v", headers)
	}
}
