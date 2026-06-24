package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/gin-contrib/sessions"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
)

// Session keys and defaults used across handlers.
const (
	sessKeyOAuthState = "oauth_state" // CSRF state param saved before redirecting to IdP
	sessKeyNonce      = "nonce"       // nonce saved before redirecting to IdP
	sessKeyReturnTo   = "returnTo"    // optional post-login redirect target
	sessKeyUserJSON   = "uj"          // compact JSON user object stored in session
	sessKeyUserID     = "user_id"     // internal UUID of the user (string form)
	sessKeyStaleOwnerIDs = "stale_owner_ids" // prior session user_ids pending ownership reclaim

	defaultAppURL = "http://localhost:3000"
)

func isDesktopOAuthDeepLink(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	return strings.HasPrefix(trimmed, "datahopper://") || strings.HasPrefix(trimmed, "datahopper-dev://")
}

// setupAuth registers all authentication-related routes.
// Session middleware must be attached globally (see session.go).
// router may be *gin.Engine or a group (e.g. auth rate limit group).
func (api *API) setupAuth(router gin.IRouter) {
	router.GET("/login", api.authLogin)
	router.POST("/login", api.authLogin) // Desktop app sends POST due to Electron/Chromium behavior
	router.GET("/callback", api.authCallback)
	router.POST("/callback", api.authCallback) // Auth0 form_post response mode
	router.GET("/logout", api.authLogout)
	router.GET("/me", api.authMe)
	router.POST("/me/change-password", api.authChangePassword)
	router.DELETE("/me", api.authDeleteAccount)
}

// computeCallbackURL determines the redirect_uri used with the IdP callback.
// Order of precedence:
//  1. APP_URL environment variable (e.g., https://api.example.com) + "/callback"
//  2. AUTH0_CALLBACK_URL environment variable (full URL)
//  3. Derived from X-Forwarded-* headers or request URL
//  4. Local fallback: http://localhost:3000/callback
func computeCallbackURL(c *gin.Context) string {
	if appURL := strings.TrimSpace(os.Getenv("APP_URL")); appURL != "" {
		return strings.TrimRight(appURL, "/") + "/callback"
	}
	if auth0CB := strings.TrimSpace(os.Getenv("AUTH0_CALLBACK_URL")); auth0CB != "" {
		return auth0CB
	}

	// Infer scheme and host from proxy headers or request.
	scheme := strings.TrimSpace(c.Request.Header.Get("X-Forwarded-Proto"))
	if scheme == "" {
		if f := c.Request.Header.Get("Forwarded"); f != "" {
			if p := parseForwardedParam(f, "proto"); p != "" {
				scheme = p
			}
		}
	}
	if scheme == "" {
		if c.Request.TLS != nil {
			scheme = "https"
		} else {
			scheme = "http"
		}
	}

	host := firstCSV(strings.TrimSpace(c.Request.Header.Get("X-Forwarded-Host")))
	if host == "" {
		if f := c.Request.Header.Get("Forwarded"); f != "" {
			if h := parseForwardedParam(f, "host"); h != "" {
				host = h
			}
		}
	}
	if host == "" {
		host = c.Request.Host
	}

	// Prefer real hosts over localhost when present.
	if host != "" && !strings.HasPrefix(host, "localhost") {
		return scheme + "://" + host + "/callback"
	}
	return defaultAppURL + "/callback"
}

// computeWebReturnURL determines a safe post-logout landing page for the browser.
// Priority:
// 1) APP_URL (if set)
//   - If APP_URL contains localhost:8080 (backend dev), return http://localhost:3000
//   - Otherwise use APP_URL as-is (assumed to be the web app URL)
//
// 2) defaultAppURL (http://localhost:3000)
func computeWebReturnURL() string {
	appURL := strings.TrimSpace(os.Getenv("APP_URL"))
	if appURL != "" {
		// If APP_URL is localhost:8080 (backend), return frontend localhost
		if strings.Contains(appURL, "localhost:8080") {
			return "http://localhost:3000"
		}
		// Otherwise use APP_URL as-is (assumes it's the web app URL)
		return strings.TrimRight(appURL, "/")
	}
	return strings.TrimRight(defaultAppURL, "/")
}

// firstCSV returns the first comma-separated token (for headers like X-Forwarded-Host).
func firstCSV(s string) string {
	if idx := strings.IndexByte(s, ','); idx >= 0 {
		return strings.TrimSpace(s[:idx])
	}
	return strings.TrimSpace(s)
}

// parseForwardedParam extracts a key=val token (e.g., proto/host) from RFC 7239 Forwarded headers.
// Example: Forwarded: for=1.2.3.4;proto=https;host=example.com
func parseForwardedParam(fwd, key string) string {
	for _, part := range strings.Split(fwd, ",") {
		for _, kv := range strings.Split(part, ";") {
			kv = strings.TrimSpace(kv)
			if kv == "" {
				continue
			}
			if i := strings.IndexByte(kv, '='); i > 0 {
				k := strings.ToLower(strings.TrimSpace(kv[:i]))
				v := strings.Trim(kv[i+1:], ` "`)
				if k == key && v != "" {
					return v
				}
			}
		}
	}
	return ""
}

// randomString returns a URL-safe, base64-encoded random string of ~n bytes.
// Used for OAuth state and nonce values.
func randomString(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// parseProviderSubject splits an OIDC "sub" of the form "provider|subject" into its parts.
// If no delimiter is present, returns (sub, sub).
func parseProviderSubject(rawSub string) (provider, subject string) {
	provider, subject = rawSub, rawSub
	if i := strings.Index(rawSub, "|"); i > 0 {
		provider = rawSub[:i]
		subject = rawSub[i+1:]
	}
	return
}

// optString returns a pointer to a trimmed, non-empty string fetched from m[key].
// If the key is missing or empty, returns nil (useful for COALESCE updates).
func optString(m map[string]any, key string) *string {
	if v, ok := m[key].(string); ok && strings.TrimSpace(v) != "" {
		cp := v
		return &cp
	}
	return nil
}

// httpClient returns a short-timeout HTTP client for Auth0 token/userinfo exchanges.
func httpClient() *http.Client {
	return &http.Client{Timeout: 10 * time.Second}
}

// tokenResponse models the minimal fields returned by Auth0's /oauth/token endpoint.
type tokenResponse struct {
	AccessToken string `json:"access_token"`
	IDToken     string `json:"id_token"`
	TokenType   string `json:"token_type"`
	ExpiresIn   int    `json:"expires_in"`
}

// exchangeCodeForTokens calls the IdP token endpoint to exchange an authorization code
// for access/id tokens. It returns the decoded token payload, the HTTP status code,
// and an error if the exchange fails or the response cannot be decoded.
func exchangeCodeForTokens(ctx context.Context, domain, clientID, clientSecret, code, redirectURI string) (tokenResponse, int, error) {
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("client_id", clientID)
	form.Set("client_secret", clientSecret)
	form.Set("code", code)
	form.Set("redirect_uri", redirectURI)

	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, "https://"+domain+"/oauth/token", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := httpClient().Do(req)
	if err != nil {
		return tokenResponse{}, 0, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return tokenResponse{}, resp.StatusCode, fmt.Errorf("token exchange non-2xx: %d", resp.StatusCode)
	}

	var tok tokenResponse
	if err := json.NewDecoder(resp.Body).Decode(&tok); err != nil {
		return tokenResponse{}, resp.StatusCode, err
	}
	return tok, resp.StatusCode, nil
}

// fetchUserInfo calls the IdP /userinfo endpoint using the access token.
// It returns a decoded map of user claims, the HTTP status code, and an error on failure.
func fetchUserInfo(ctx context.Context, domain, accessToken string) (map[string]any, int, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, "https://"+domain+"/userinfo", nil)
	req.Header.Set("Authorization", "Bearer "+accessToken)

	resp, err := httpClient().Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, resp.StatusCode, fmt.Errorf("userinfo non-2xx: %d", resp.StatusCode)
	}
	var m map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&m); err != nil {
		return nil, resp.StatusCode, err
	}
	return m, resp.StatusCode, nil
}

// profile captures optional user fields that we choose to persist/update.
// Nil values mean "do not overwrite the existing value".
type profile struct {
	DisplayName *string
	Email       *string
	AvatarURL   *string
}

// lookupUserIDByIdentity returns the canonical user_id for an Auth0 identity without writes.
func lookupUserIDByIdentity(ctx context.Context, pool *pgxpool.Pool, provider, subject string) (uuid.UUID, error) {
	var userID uuid.UUID
	err := pool.QueryRow(ctx,
		`SELECT user_id FROM user_identities WHERE provider=$1 AND subject=$2`,
		provider, subject).Scan(&userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, nil
	}
	if err != nil {
		return uuid.Nil, err
	}
	return userID, nil
}

// ensureUserWithIdentity resolves (provider, subject) to a user_id.
// If the identity does not exist, it creates both the users row and the user_identities row.
// The operation runs in a serializable transaction with SELECT ... FOR UPDATE
// to prevent duplicate creation under concurrent logins.
// It also bumps user_identities.updated_at and conditionally updates user fields.
func ensureUserWithIdentity(
	ctx context.Context,
	pool *pgxpool.Pool,
	logger *zerolog.Logger,
	provider, subject string,
	p profile,
) (uuid.UUID, error) {

	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
	if err != nil {
		return uuid.Nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var userID uuid.UUID
	err = tx.QueryRow(ctx,
		`SELECT user_id
		   FROM user_identities
		  WHERE provider=$1 AND subject=$2
		  FOR UPDATE`,
		provider, subject,
	).Scan(&userID)

	switch {
	case errors.Is(err, pgx.ErrNoRows):
		// Identity not found: create the user, then upsert the identity.
		userID = uuid.New()

		if _, e := tx.Exec(ctx,
			`INSERT INTO users (id, display_name, primary_email, avatar_url)
			 VALUES ($1, $2, $3, $4)`,
			userID, p.DisplayName, p.Email, p.AvatarURL,
		); e != nil {
			logger.Error().Err(e).
				Str("provider", provider).Str("subject", subject).
				Str("userID", userID.String()).
				Msg("insert users failed")
			return uuid.Nil, e
		}

		// Upsert protects against a rare race if two callbacks try to insert the identity.
		if _, e := tx.Exec(ctx,
			`INSERT INTO user_identities (id, user_id, provider, subject, is_primary)
			 VALUES ($1, $2, $3, $4, true)
			 ON CONFLICT (provider, subject)
			 DO UPDATE SET updated_at = NOW()`,
			uuid.New(), userID, provider, subject,
		); e != nil {
			logger.Error().Err(e).
				Str("provider", provider).Str("subject", subject).
				Str("userID", userID.String()).
				Msg("insert user_identities failed")
			return uuid.Nil, e
		}

	case err != nil:
		// Query error (connection, syntax, etc.).
		return uuid.Nil, err

	default:
		// Identity exists: update its updated_at best effort.
		if _, e := tx.Exec(ctx,
			`UPDATE user_identities
			    SET updated_at = NOW()
			  WHERE provider=$1 AND subject=$2`,
			provider, subject,
		); e != nil {
			logger.Warn().Err(e).
				Str("provider", provider).Str("subject", subject).
				Str("userID", userID.String()).
				Msg("update identity timestamp failed")
		}
	}

	// Update user profile fields only when provided (nil => keep existing value).
	if _, e := tx.Exec(ctx,
		`UPDATE users
		    SET display_name = COALESCE($2, display_name),
		        primary_email = COALESCE($3, primary_email),
		        avatar_url    = COALESCE($4, avatar_url),
		        updated_at    = NOW()
		  WHERE id = $1`,
		userID, p.DisplayName, p.Email, p.AvatarURL,
	); e != nil {
		// Not fatal for login continuity; we log and proceed.
		logger.Warn().Err(e).
			Str("userID", userID.String()).
			Msg("update users failed")
	}

	if err := tx.Commit(ctx); err != nil {
		return uuid.Nil, err
	}
	return userID, nil
}

// authLogin starts the OIDC flow by generating a state/nonce, saving them in the session,
// and redirecting the browser to the IdP /authorize endpoint with the desired scopes.
// Optional "returnTo" query param is stored to redirect the user after successful login.
func (api *API) authLogin(c *gin.Context) {
	domain := strings.TrimSpace(os.Getenv("AUTH0_DOMAIN"))
	clientID := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_ID"))
	audience := strings.TrimSpace(os.Getenv("AUTH0_AUDIENCE"))
	cb := computeCallbackURL(c)

	if domain == "" || clientID == "" || cb == "" {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "auth0 not configured"})
		return
	}

	state, err := randomString(32)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "state generation failed"})
		return
	}
	nonce, err := randomString(32)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "nonce generation failed"})
		return
	}

	sess := sessions.Default(c)
	sess.Set(sessKeyOAuthState, state)
	sess.Set(sessKeyNonce, nonce)

	// Read returnTo from query params (GET) or form body (POST from desktop app)
	returnToRaw := strings.TrimSpace(c.Query("returnTo"))
	if returnToRaw == "" {
		returnToRaw = strings.TrimSpace(c.Request.FormValue("returnTo"))
	}

	// Store source parameter (desktop vs web)
	source := strings.TrimSpace(c.Query("source"))
	if source != "" {
		sess.Set("source", source)
	}

	// For desktop flows with deep-link support, modify returnTo
	if source == "desktop" {
		// Desktop flows should always use deep-link callback
		if returnToRaw != "" && isDesktopOAuthDeepLink(returnToRaw) {
			// If returnTo is already a deep-link, keep it
			sess.Set(sessKeyReturnTo, returnToRaw)
		} else {
			// Default to deep-link callback for desktop (even if returnToRaw is empty)
			// This ensures desktop OAuth flows always activate the app via protocol handler
			sess.Set(sessKeyReturnTo, "datahopper://callback")
		}
	} else if returnToRaw != "" {
		// Web flows: only set returnTo if provided
		sess.Set(sessKeyReturnTo, returnToRaw)
	}

	if err := sess.Save(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "session save failed"})
		return
	}

	// If this login was initiated from the desktop app, force the redirect_uri
	// to the API origin so that the same-origin session cookie is available
	// at /callback (avoids state mismatch when redirecting to the web host).
	if source == "desktop" {
		// If localhost, force stable dev callback to match Auth0 dev setting
		// Otherwise derive from headers (Cloud Run / production)
		if strings.Contains(c.Request.Host, "localhost") || strings.Contains(c.GetHeader("X-Forwarded-Host"), "localhost") {
			cb = "http://localhost:8080/callback"
		} else {
			scheme := strings.TrimSpace(c.GetHeader("X-Forwarded-Proto"))
			if scheme == "" {
				if c.Request.TLS != nil {
					scheme = "https"
				} else {
					scheme = "http"
				}
			}
			host := firstCSV(strings.TrimSpace(c.GetHeader("X-Forwarded-Host")))
			if host == "" {
				host = c.Request.Host
			}
			if host != "" {
				cb = scheme + "://" + host + "/callback"
			}
		}
	}

	api.logger.Info().
		Str("host", c.Request.Host).
		Str("xfwd-host", c.GetHeader("X-Forwarded-Host")).
		Str("xfwd-proto", c.GetHeader("X-Forwarded-Proto")).
		Str("callback_url", cb).
		Str("state", state).
		Str("nonce", nonce).
		Msg("building Auth0 authorize redirect")

	// Construct authorization URL.
	q := url.Values{}
	q.Set("response_type", "code")
	q.Set("client_id", clientID)
	q.Set("redirect_uri", cb)
	q.Set("scope", "openid profile email")
	q.Set("state", state)
	q.Set("nonce", nonce)
	if audience != "" {
		q.Set("audience", audience)
	}

	// Allow UI hinting (e.g., force signup screen).
	// Auth0 supports screen_hint=signup to prefer the signup tab.
	screenHint := strings.TrimSpace(c.Query("screen_hint"))
	if screenHint == "signup" {
		q.Set("screen_hint", "signup")
	}

	// For desktop flows, force an account selector to avoid silent re-login via IdP SSO.
	// Allow an explicit prompt override via /login?prompt= for targeted debugging.
	// Use prompt=login to force password entry instead of passkey when available.
	promptParam := strings.TrimSpace(c.Query("prompt"))
	// IMPORTANT: If the caller asked for signup, we must still prevent silent SSO.
	// Without prompt=login, Auth0 may immediately redirect back if a session exists,
	// which looks like "Sign Up instantly logs me in".
	if screenHint == "signup" {
		if promptParam == "" {
			promptParam = "login"
		}
		q.Set("prompt", promptParam)
	} else if source == "desktop" || promptParam != "" {
		if promptParam == "" {
			// Use "login" instead of "select_account" to force password entry
			// This helps when passkey prompts aren't working in Electron
			promptParam = "login"
		}
		q.Set("prompt", promptParam)
	}

	c.Redirect(http.StatusFound, fmt.Sprintf("https://%s/authorize?%s", domain, q.Encode()))
}

// authCallback completes the OIDC flow. It verifies the state from the session,
// exchanges the code for tokens, fetches userinfo, ensures a local user/identity exists,
// stores a compact user JSON and user_id in the session, and finally redirects back to the SPA.
// On DB errors, it logs but continues to keep login UX resilient.
func (api *API) authCallback(c *gin.Context) {
	// If Auth0 redirected with an error (e.g. IdP misconfigured), log full details
	// but return a generic message to avoid leaking tenant/connection info to the client.
	auth0Err := strings.TrimSpace(c.Request.FormValue("error"))
	auth0ErrDesc := strings.TrimSpace(c.Request.FormValue("error_description"))
	if auth0Err != "" || auth0ErrDesc != "" {
		api.logger.Warn().Str("error", auth0Err).Str("error_description", auth0ErrDesc).Msg("IdP returned error on callback")
		c.JSON(http.StatusBadGateway, gin.H{"error": "authentication_failed", "error_description": "The identity provider returned an error. Please try again or contact support."})
		return
	}

	domain := strings.TrimSpace(os.Getenv("AUTH0_DOMAIN"))
	clientID := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_ID"))
	clientSecret := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_SECRET"))

	// Retrieve source from session to determine callback URL computation
	sess := sessions.Default(c)
	source := ""
	if s := sess.Get("source"); s != nil {
		if typed, ok := s.(string); ok {
			source = typed
		}
	}

	cb := computeCallbackURL(c)

	// If this callback was for a desktop login, reconstruct the same callback URL
	// that was used during the authorization request (mirrors authLogin logic)
	if source == "desktop" {
		if strings.Contains(c.Request.Host, "localhost") || strings.Contains(c.GetHeader("X-Forwarded-Host"), "localhost") {
			cb = "http://localhost:8080/callback"
		} else {
			scheme := strings.TrimSpace(c.GetHeader("X-Forwarded-Proto"))
			if scheme == "" {
				if c.Request.TLS != nil {
					scheme = "https"
				} else {
					scheme = "http"
				}
			}
			host := firstCSV(strings.TrimSpace(c.GetHeader("X-Forwarded-Host")))
			if host == "" {
				host = c.Request.Host
			}
			if host != "" {
				cb = scheme + "://" + host + "/callback"
			}
		}
	}

	// Post-login redirect (defaults to local dev).
	appURL := strings.TrimSpace(os.Getenv("APP_URL"))
	if appURL == "" {
		appURL = defaultAppURL
	}

	// Auth0 may send code/state via query (GET) or form body (POST form_post response mode)
	code := c.Request.FormValue("code")
	gotState := c.Request.FormValue("state")

	displayName := sessionDisplayName(sess)

	// If no code/state, check if user is already authenticated via session
	// This handles the case where desktop deep-link hits /callback without params
	if code == "" || gotState == "" {
		// Check if user already has a valid session
		if userJSON := sess.Get(sessKeyUserJSON); userJSON != nil {
			api.logger.Info().Msg("/callback called without code/state but user already authenticated, redirecting to app")

			// User is already authenticated, redirect to app
			returnTo, _ := sess.Get(sessKeyReturnTo).(string)
			if returnTo == "" {
				returnTo = appURL
			}

			desktopFlow := source == "desktop" || isDesktopOAuthDeepLink(returnTo) || strings.HasPrefix(returnTo, "app://")
			if desktopFlow {
				deepLink, hasSession := buildDesktopDeepLink(c, returnTo)

				api.logger.Info().
					Str("returnTo", deepLink).
					Bool("hasSession", hasSession).
					Msg("Serving desktop success page (already authenticated)")

				// Clean up source and returnTo from session
				sess.Delete("source")
				sess.Delete(sessKeyReturnTo)
				sess.Save()

				api.renderDesktopSuccessPage(c, desktopSuccessViewData{
					AppName:    "Owlpost",
					UserName:   displayName,
					DeepLink:   deepLink,
					HasSession: hasSession,
				})
				return
			}

			// Web flow
			// Clean up returnTo from session
			sess.Delete(sessKeyReturnTo)
			sess.Save()

			if strings.HasPrefix(returnTo, "http") {
				c.Redirect(http.StatusFound, returnTo)
				return
			}
			c.Redirect(http.StatusFound, appURL)
			return
		}

		// No code/state and no existing session - this is an error
		api.logger.Warn().
			Bool("hadCookie", c.Request.Header.Get("Cookie") != "").
			Str("code", code).
			Str("state", gotState).
			Msg("invalid callback - no code/state and no existing session")
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid callback"})
		return
	}

	// CSRF: validate state round-trip.
	wantState, _ := sess.Get(sessKeyOAuthState).(string)
	if wantState == "" || wantState != gotState {
		api.logger.Warn().
			Str("expected", wantState).
			Str("got", gotState).
			Bool("hadCookie", c.Request.Header.Get("Cookie") != "").
			Msg("state mismatch on /callback")
		c.JSON(http.StatusBadRequest, gin.H{"error": "state mismatch"})
		return
	}

	// Exchange code -> tokens.
	ctx := c.Request.Context()
	tok, status, err := exchangeCodeForTokens(ctx, domain, clientID, clientSecret, code, cb)
	if err != nil {
		api.logger.Error().Err(err).Int("status", status).Msg("token exchange failed")
		c.JSON(http.StatusBadGateway, gin.H{"error": "token exchange failed"})
		return
	}

	// Fetch userinfo for basic profile fields.
	user, status, err := fetchUserInfo(ctx, domain, tok.AccessToken)
	if err != nil {
		api.logger.Error().Err(err).Int("status", status).Msg("userinfo fetch failed")
		c.JSON(http.StatusBadGateway, gin.H{"error": "userinfo failed"})
		return
	}

	// Best-effort local user resolution/creation (do not break login on DB hiccups).
	var userID uuid.UUID
	var ownerSub string
	if api.pool != nil { // only perform DB-backed user resolution when a pool is configured
		rawSub, _ := user["sub"].(string)
		ownerSub = strings.TrimSpace(rawSub)
		prov, subj := parseProviderSubject(rawSub)

		var priorSessionUserID uuid.UUID
		if raw := sess.Get(sessKeyUserID); raw != nil {
			if s, ok := raw.(string); ok {
				if parsed, err := uuid.Parse(strings.TrimSpace(s)); err == nil {
					priorSessionUserID = parsed
				}
			}
		}

		uid, err := ensureUserWithIdentity(ctx, api.pool, &api.logger, prov, subj, profile{
			DisplayName: optString(user, "name"),
			Email:       optString(user, "email"),
			AvatarURL:   optString(user, "picture"),
		})
		if err != nil {
			api.logger.Error().Err(err).
				Str("provider", prov).Str("subject", subj).
				Msg("ensureUserWithIdentity failed (continuing login)")
		} else {
			userID = uid
			if priorSessionUserID != uuid.Nil && priorSessionUserID != userID && ownerSub != "" {
				if _, err := api.reconcileStaleSessionUserID(ctx, priorSessionUserID, userID, ownerSub); err != nil {
					api.logger.Warn().Err(err).
						Str("staleUserID", priorSessionUserID.String()).
						Str("canonicalUserID", userID.String()).
						Msg("auth callback: stale session user_id reconciliation failed")
				}
			}
			if ownerSub != "" {
				if _, err := api.reclaimCollectionsByOwnerSub(ctx, userID, ownerSub); err != nil {
					api.logger.Warn().Err(err).Str("sub", ownerSub).Msg("auth callback: owner_sub reclaim failed")
				}
			}
			if priorSessionUserID != uuid.Nil && priorSessionUserID != userID {
				staleJSON, _ := json.Marshal([]string{priorSessionUserID.String()})
				sess.Set(sessKeyStaleOwnerIDs, string(staleJSON))
			}
		}
	}

	// Persist compact user session, clear one-time keys, then redirect.
	now := time.Now()
	compact := map[string]any{
		"sub": func() string {
			if s, ok := user["sub"].(string); ok {
				return s
			}
			return ""
		}(),
		"name":      optString(user, "name"),
		"email":     optString(user, "email"),
		"picture":   optString(user, "picture"),
		"exp":       now.Add(time.Duration(tok.ExpiresIn) * time.Second).Unix(),
		"lastLogin": now.Unix(),
	}

	if buf, err := json.Marshal(compact); err == nil {
		sess.Set(sessKeyUserJSON, string(buf))
		if userID != uuid.Nil {
			sess.Set(sessKeyUserID, userID.String())
		}
		sess.Delete(sessKeyOAuthState)
		sess.Delete(sessKeyNonce)
		if err := sess.Save(); err != nil {
			api.logger.Error().Err(err).Msg("session save failed in /callback")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "session save failed"})
			return
		}
	}

	// Get returnTo from session
	returnTo, _ := sess.Get(sessKeyReturnTo).(string)
	isDesktopFlow := source == "desktop" || isDesktopOAuthDeepLink(returnTo) || strings.HasPrefix(returnTo, "app://")
	// source is already retrieved earlier in this function for callback URL computation

	if returnTo == "" {
		returnTo = appURL
	}

	// If returnTo is a deep-link, redirect to it directly
	// This will activate the desktop app via the registered datahopper:// protocol handler
	if isDesktopOAuthDeepLink(returnTo) {
		deepLink, hasSession := buildDesktopDeepLink(c, returnTo)

		if v, ok := user["name"].(string); ok && strings.TrimSpace(v) != "" {
			displayName = v
		} else if v, ok := user["email"].(string); ok && strings.TrimSpace(v) != "" {
			displayName = v
		}

		api.logger.Info().
			Str("returnTo", deepLink).
			Str("source", source).
			Bool("hasSession", hasSession).
			Msg("Handling desktop deep-link callback")

		// Clean up source from session
		sess.Delete("source")
		sess.Delete(sessKeyReturnTo)
		sess.Save()

		if isDesktopFlow {
			api.renderDesktopSuccessPage(c, desktopSuccessViewData{
				AppName:    "Owlpost",
				UserName:   displayName,
				DeepLink:   deepLink,
				HasSession: hasSession,
			})
		} else {
			c.Redirect(http.StatusFound, deepLink)
		}
		return
	}

	// If request came from desktop, redirect to app:// URL
	if isDesktopFlow {
		deepLink, hasSession := buildDesktopDeepLink(c, returnTo)

		api.logger.Info().
			Str("returnTo", deepLink).
			Str("source", source).
			Bool("hasSession", hasSession).
			Msg("Rendering desktop success page after auth")

		// Clean up source from session
		sess.Delete("source")
		sess.Delete(sessKeyReturnTo)
		sess.Save()

		api.renderDesktopSuccessPage(c, desktopSuccessViewData{
			AppName:    "Owlpost",
			UserName:   displayName,
			DeepLink:   deepLink,
			HasSession: hasSession,
		})
		return
	}

	// Honor returnTo if it looks like a full URL; otherwise send to app root.
	if strings.HasPrefix(returnTo, "http") {
		c.Redirect(http.StatusFound, returnTo)
		return
	}
	c.Redirect(http.StatusFound, appURL)
}

// authLogout destroys the local session cookie and redirects to the IdP's logout endpoint,
// optionally returning back to the application (returnTo query or APP_URL).
// The cookie is explicitly expired with secure defaults appropriate for Cloud Run.
func (api *API) authLogout(c *gin.Context) {
	domain := strings.TrimSpace(os.Getenv("AUTH0_DOMAIN"))
	clientID := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_ID"))

	sess := sessions.Default(c)

	// Check if this is a desktop logout by looking at the source in session
	source := ""
	if s := sess.Get("source"); s != nil {
		source = s.(string)
	}

	returnTo := strings.TrimSpace(c.Query("returnTo"))

	// For desktop logout, we need to go through Auth0 to clear SSO session,
	// but Auth0 doesn't accept app:// as returnTo. We'll use the web URL
	// and add a marker so the frontend can detect and redirect to app://
	if source == "desktop" || strings.HasPrefix(returnTo, "app://") {
		api.logger.Info().
			Str("source", source).
			Str("returnTo", returnTo).
			Msg("Desktop logout: will redirect through Auth0 with web returnTo")

		// Use web URL + query param to signal desktop logout
		webReturnURL := computeWebReturnURL()
		returnTo = webReturnURL + "?desktop_logout=1&returnTo=%2Fapp"
	} else if returnTo == "" || !(strings.HasPrefix(returnTo, "http://") || strings.HasPrefix(returnTo, "https://")) {
		// Web logout: use safe web origin
		returnTo = computeWebReturnURL()
	}

	sess.Clear()
	sess.Options(sessions.Options{
		Path:     "/",
		MaxAge:   -1,   // delete cookie immediately
		Secure:   true, // run.app is HTTPS-only
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode, // adjust to NoneMode if you need cross-site
	})
	_ = sess.Save()

	logoutURL := fmt.Sprintf("https://%s/v2/logout?client_id=%s&returnTo=%s",
		domain, url.QueryEscape(clientID), url.QueryEscape(returnTo))
	c.Redirect(http.StatusFound, logoutURL)
}

// buildDesktopDeepLink returns a deep-link URL that includes the latest __session cookie
// so that the Electron app can import it immediately after Auth0 redirects back to the browser.
// It reports whether the cookie could be attached.
//
// IMPORTANT: We must read the session cookie from the Set-Cookie response header that was just
// set by sess.Save(), NOT from c.Cookie() which reads from the request (stale cookie from browser).
func buildDesktopDeepLink(c *gin.Context, candidate string) (string, bool) {
	target := strings.TrimSpace(candidate)
	if target == "" || !isDesktopOAuthDeepLink(target) {
		target = "datahopper://callback"
	}

	u, err := url.Parse(target)
	if err != nil {
		u, _ = url.Parse("datahopper://callback")
	}

	// Read the session cookie from the response Set-Cookie header (just set by sess.Save())
	// NOT from c.Cookie() which reads the stale request cookie from the browser
	var sessionCookie string
	setCookieHeaders := c.Writer.Header()["Set-Cookie"]
	for _, header := range setCookieHeaders {
		// Parse "name=value; attributes..." format
		if strings.HasPrefix(header, sessionCookieName+"=") {
			parts := strings.SplitN(header, ";", 2)
			if len(parts) > 0 {
				nameValue := strings.SplitN(parts[0], "=", 2)
				if len(nameValue) == 2 {
					sessionCookie = nameValue[1]
					break
				}
			}
		}
	}

	// Fallback to request cookie if Set-Cookie header not found (shouldn't happen normally)
	if sessionCookie == "" {
		var err error
		sessionCookie, err = c.Cookie(sessionCookieName)
		if err != nil || strings.TrimSpace(sessionCookie) == "" {
			return u.String(), false
		}
	}

	q := u.Query()
	q.Set("session", sessionCookie)
	u.RawQuery = q.Encode()
	return u.String(), true
}

func sessionDisplayName(sess sessions.Session) string {
	if raw := sess.Get(sessKeyUserJSON); raw != nil {
		var payload []byte
		switch v := raw.(type) {
		case string:
			payload = []byte(v)
		case []byte:
			payload = v
		}
		if len(payload) > 0 {
			var data map[string]any
			if err := json.Unmarshal(payload, &data); err == nil {
				if name, ok := data["name"].(string); ok && strings.TrimSpace(name) != "" {
					return strings.TrimSpace(name)
				}
				if email, ok := data["email"].(string); ok && strings.TrimSpace(email) != "" {
					return strings.TrimSpace(email)
				}
			}
		}
	}

	if legacy, ok := sess.Get("user").(map[string]any); ok {
		if name, ok := legacy["name"].(string); ok && strings.TrimSpace(name) != "" {
			return strings.TrimSpace(name)
		}
		if email, ok := legacy["email"].(string); ok && strings.TrimSpace(email) != "" {
			return strings.TrimSpace(email)
		}
	}

	return ""
}

// authMe returns the authenticated user's compact profile from the session if present.
// It supports the preferred JSON-packed "uj" format and retains backward-compatible
// fallbacks to older map-shaped session storage.
// Also returns authProvider and canChangePassword for profile/security UI.
func (api *API) authMe(c *gin.Context) {
	sess := sessions.Default(c)

	// Helper to build response with auth provider info
	buildResponse := func(u map[string]any) gin.H {
		sub, _ := u["sub"].(string)
		authProvider, subject := parseProviderSubject(sub)

		// Database connection users can change password; social/enterprise cannot
		// Auth0 database connections have "auth0" prefix or no pipe delimiter
		canChangePassword := authProvider == "auth0" || !strings.Contains(sub, "|")

		// Map provider to friendly name
		providerDisplayName := authProvider
		switch authProvider {
		case "auth0":
			providerDisplayName = "Email"
		case "google-oauth2":
			providerDisplayName = "Google"
		case "github":
			providerDisplayName = "GitHub"
		case "windowslive":
			providerDisplayName = "Microsoft"
		case "waad":
			providerDisplayName = "Azure AD"
		}

		// Query database for last login time from user_identities
		var lastLogin *time.Time
		if api.pool != nil && authProvider != "" && subject != "" {
			ctx := c.Request.Context()
			var updatedAt time.Time
			if err := api.pool.QueryRow(ctx,
				`SELECT updated_at FROM user_identities WHERE provider=$1 AND subject=$2 AND deleted_at IS NULL`,
				authProvider, subject,
			).Scan(&updatedAt); err == nil {
				lastLogin = &updatedAt
			}
		}

		// Add last login to user object if available
		userCopy := make(map[string]any)
		for k, v := range u {
			userCopy[k] = v
		}
		if lastLogin != nil {
			userCopy["updated_at"] = lastLogin.Format(time.RFC3339)
		}

		return gin.H{
			"authenticated":       true,
			"user":                userCopy,
			"authProvider":        authProvider,
			"authProviderDisplay": providerDisplayName,
			"canChangePassword":   canChangePassword,
		}
	}

	// Preferred compact JSON shape.
	if v := sess.Get(sessKeyUserJSON); v != nil {
		var raw []byte
		switch t := v.(type) {
		case string:
			raw = []byte(t)
		case []byte:
			raw = t
		}
		if len(raw) > 0 {
			var u map[string]any
			if err := json.Unmarshal(raw, &u); err == nil {
				c.JSON(http.StatusOK, buildResponse(u))
				return
			}
		}
	}

	// Legacy fallbacks for older sessions.
	if u, ok := sess.Get("u").(map[interface{}]interface{}); ok && u != nil {
		mu := map[string]any{}
		for k, v := range u {
			if ks, ok := k.(string); ok {
				mu[ks] = v
			}
		}
		c.JSON(http.StatusOK, buildResponse(mu))
		return
	}
	if user, ok := sess.Get("user").(map[string]any); ok && user != nil {
		c.JSON(http.StatusOK, buildResponse(user))
		return
	}

	c.JSON(http.StatusUnauthorized, gin.H{"authenticated": false})
}

type deleteAccountRequest struct {
	Confirm string `json:"confirm"`
}

// authDeleteAccount permanently deletes the authenticated user's local Owlpost data (Option A).
// The user's Auth0 account is NOT deleted. If they log in again, they will start fresh.
func (api *API) authDeleteAccount(c *gin.Context) {
	if api.pool == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database not configured"})
		return
	}

	var req deleteAccountRequest
	if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.Confirm) != "DELETE" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "confirmation_required"})
		return
	}

	sess := sessions.Default(c)

	// Extract sub from session user JSON
	var ownerSub string
	if v := sess.Get(sessKeyUserJSON); v != nil {
		var raw []byte
		switch t := v.(type) {
		case string:
			raw = []byte(t)
		case []byte:
			raw = t
		}
		if len(raw) > 0 {
			var u map[string]any
			if err := json.Unmarshal(raw, &u); err == nil {
				if s, ok := u["sub"].(string); ok {
					ownerSub = strings.TrimSpace(s)
				}
			}
		}
	}
	if ownerSub == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
		return
	}

	ctx := c.Request.Context()

	// Resolve user_id (prefer session, fallback to user_identities lookup).
	var uid uuid.UUID
	if raw := sess.Get(sessKeyUserID); raw != nil {
		if s, ok := raw.(string); ok && strings.TrimSpace(s) != "" {
			if parsed, err := uuid.Parse(strings.TrimSpace(s)); err == nil {
				uid = parsed
			}
		}
	}
	if uid == uuid.Nil {
		provider, subject := parseProviderSubject(ownerSub)
		_ = api.pool.QueryRow(ctx, `SELECT user_id FROM user_identities WHERE provider=$1 AND subject=$2`, provider, subject).Scan(&uid)
	}

	tx, err := api.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
	if err != nil {
		api.logger.Error().Err(err).Msg("delete account: begin tx failed")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "delete_failed"})
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Clean up optional dependency table (no FK).
	if uid != uuid.Nil {
		_, _ = tx.Exec(ctx, `DELETE FROM collection_proto_deps WHERE collection_id IN (SELECT id FROM collections WHERE owner_id=$1 OR owner_sub=$2)`, uid, ownerSub)
	} else {
		_, _ = tx.Exec(ctx, `DELETE FROM collection_proto_deps WHERE collection_id IN (SELECT id FROM collections WHERE owner_sub=$1)`, ownerSub)
	}

	// Delete main user-owned data
	if uid != uuid.Nil {
		if _, e := tx.Exec(ctx, `DELETE FROM collections WHERE owner_id=$1 OR owner_sub=$2`, uid, ownerSub); e != nil {
			api.logger.Error().Err(e).Msg("delete account: delete collections failed")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "delete_failed"})
			return
		}
		_, _ = tx.Exec(ctx, `DELETE FROM environments WHERE owner_id=$1 OR owner_sub=$2`, uid, ownerSub)
		_, _ = tx.Exec(ctx, `DELETE FROM preferences WHERE owner_id=$1`, uid)
		_, _ = tx.Exec(ctx, `DELETE FROM protobufs WHERE owner_id=$1`, uid)

		// Delete user records last.
		_, _ = tx.Exec(ctx, `DELETE FROM user_identities WHERE user_id=$1`, uid)
		_, _ = tx.Exec(ctx, `DELETE FROM users WHERE id=$1`, uid)
	} else {
		// Best-effort for legacy rows that only have owner_sub.
		if _, e := tx.Exec(ctx, `DELETE FROM collections WHERE owner_sub=$1`, ownerSub); e != nil {
			api.logger.Error().Err(e).Msg("delete account: delete collections (owner_sub) failed")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "delete_failed"})
			return
		}
		_, _ = tx.Exec(ctx, `DELETE FROM environments WHERE owner_sub=$1`, ownerSub)
	}

	if err := tx.Commit(ctx); err != nil {
		api.logger.Error().Err(err).Msg("delete account: commit failed")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "delete_failed"})
		return
	}

	// Clear session cookie immediately.
	sess.Clear()
	sess.Options(sessions.Options{
		Path:     "/",
		MaxAge:   -1,
		Secure:   true,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
	_ = sess.Save()

	api.logger.Info().
		Str("ownerSub", ownerSub).
		Str("userID", uid.String()).
		Msg("account deleted (local data only)")

	c.JSON(http.StatusOK, gin.H{"success": true})
}

// authChangePassword triggers a password reset email via Auth0's /dbconnections/change_password endpoint.
// This only works for users authenticated via Auth0's database connection (Username-Password-Authentication).
// Social/enterprise connection users cannot change passwords through this endpoint.
func (api *API) authChangePassword(c *gin.Context) {
	domain := strings.TrimSpace(os.Getenv("AUTH0_DOMAIN"))
	clientID := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_ID"))

	if domain == "" || clientID == "" {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "auth0 not configured"})
		return
	}

	sess := sessions.Default(c)

	// Extract user email from session
	var email, sub string
	if v := sess.Get(sessKeyUserJSON); v != nil {
		var raw []byte
		switch t := v.(type) {
		case string:
			raw = []byte(t)
		case []byte:
			raw = t
		}
		if len(raw) > 0 {
			var u map[string]any
			if err := json.Unmarshal(raw, &u); err == nil {
				if e, ok := u["email"].(string); ok {
					email = strings.TrimSpace(e)
				}
				if s, ok := u["sub"].(string); ok {
					sub = s
				}
			}
		}
	}

	if email == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not authenticated or email not available"})
		return
	}

	// Check if user can change password (database connection only)
	provider, _ := parseProviderSubject(sub)
	canChangePassword := provider == "auth0" || !strings.Contains(sub, "|")
	if !canChangePassword {
		providerName := provider
		switch provider {
		case "google-oauth2":
			providerName = "Google"
		case "github":
			providerName = "GitHub"
		case "windowslive":
			providerName = "Microsoft"
		case "waad":
			providerName = "Azure AD"
		}
		c.JSON(http.StatusBadRequest, gin.H{
			"error":    "password_managed_externally",
			"message":  fmt.Sprintf("Your password is managed by %s. Please change it there.", providerName),
			"provider": provider,
		})
		return
	}

	// Call Auth0 /dbconnections/change_password endpoint
	// This triggers Auth0 to send a password reset email to the user
	form := url.Values{}
	form.Set("client_id", clientID)
	form.Set("email", email)
	form.Set("connection", "Username-Password-Authentication")

	ctx := c.Request.Context()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://"+domain+"/dbconnections/change_password", strings.NewReader(form.Encode()))
	if err != nil {
		api.logger.Error().Err(err).Msg("failed to create change password request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to initiate password reset"})
		return
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := httpClient().Do(req)
	if err != nil {
		api.logger.Error().Err(err).Msg("failed to call Auth0 change password endpoint")
		c.JSON(http.StatusBadGateway, gin.H{"error": "failed to contact identity provider"})
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		api.logger.Error().Int("status", resp.StatusCode).Msg("Auth0 change password returned non-2xx")
		c.JSON(http.StatusBadGateway, gin.H{"error": "password reset request failed"})
		return
	}

	api.logger.Info().Msg("password reset email triggered successfully")
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "Password reset email sent. Please check your inbox.",
	})
}
