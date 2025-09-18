package httpapi

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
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
)

// setupAuth registers auth routes. Session middleware should be applied globally in session.go.
func (api *API) setupAuth(router *gin.Engine) {
	router.GET("/login", api.authLogin)
	router.GET("/callback", api.authCallback)
	router.GET("/logout", api.authLogout)
	router.GET("/me", api.authMe)

	// TEMP: enable deep session introspection only when DEBUG_AUTH=1
	// if strings.TrimSpace(os.Getenv("DEBUG_AUTH")) == "1" {
	router.GET("/debug/session", api.debugSession)
	// }
}

// debugSession is a TEMP endpoint to inspect cookie + session keys.
// Enable only with DEBUG_AUTH=1.
func (api *API) debugSession(c *gin.Context) {
	sess := sessions.Default(c)
	payload := gin.H{
		"host":   c.Request.Host,
		"proto":  c.Request.Header.Get("X-Forwarded-Proto"),
		"cookie": c.Request.Header.Get("Cookie"),
		// Only the keys we care about:
		"session": gin.H{
			"oauth_state": sess.Get("oauth_state"),
			"nonce":       sess.Get("nonce"),
			"returnTo":    sess.Get("returnTo"),
			"user_id":     sess.Get("user_id"),
			"uj_present":  func() bool { return sess.Get("uj") != nil }(),
		},
	}
	api.logger.Info().Interface("debug_session", payload).Msg("DEBUG /debug/session")
	c.JSON(http.StatusOK, payload)
}

// computeCallbackURL uses APP_URL as Callback URL (e.g., local dev).
func computeCallbackURL(c *gin.Context) string {
	// Debug logging
	appURL := strings.TrimSpace(os.Getenv("APP_URL"))
	auth0URL := strings.TrimSpace(os.Getenv("AUTH0_CALLBACK_URL"))

	fmt.Printf("DEBUG computeCallbackURL: APP_URL='%s', AUTH0_CALLBACK_URL='%s'\n", appURL, auth0URL)

	// Prefer explicit APP_URL if set (for Firebase Hosting)
	if appURL != "" {
		fmt.Printf("DEBUG: Using APP_URL for callback: %s\n", appURL)
		return strings.TrimRight(appURL, "/") + "/callback"
	}

	// Fallback to AUTH0_CALLBACK_URL if set
	if auth0URL != "" {
		fmt.Printf("DEBUG: Using AUTH0_CALLBACK_URL for callback: %s\n", auth0URL)
		return auth0URL
	}

	// Auto-detect from headers as last resort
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

	// If we have a real host (not empty), return same-origin callback.
	if host != "" && !strings.HasPrefix(host, "localhost") {
		fmt.Printf("DEBUG: Auto-detected callback from headers: %s://%s/callback\n", scheme, host)
		return scheme + "://" + host + "/callback"
	}

	fmt.Printf("DEBUG: Using localhost fallback\n")
	return "http://localhost:3000/callback"
}

// firstCSV returns the first value before a comma (for headers like X-Forwarded-Host)
func firstCSV(s string) string {
	if idx := strings.IndexByte(s, ','); idx >= 0 {
		return strings.TrimSpace(s[:idx])
	}
	return strings.TrimSpace(s)
}

// parseForwardedParam extracts a param (e.g., host/proto) from an RFC 7239 Forwarded header.
func parseForwardedParam(fwd, key string) string {
	// Forwarded: for=1.2.3.4;proto=https;host=example.com, for=...
	for _, part := range strings.Split(fwd, ",") {
		for _, kv := range strings.Split(part, ";") {
			kv = strings.TrimSpace(kv)
			if kv == "" {
				continue
			}
			if i := strings.IndexByte(kv, '='); i > 0 {
				k := strings.ToLower(strings.TrimSpace(kv[:i]))
				v := strings.TrimSpace(kv[i+1:])
				v = strings.Trim(v, `"`) // remove optional quotes
				if k == key && v != "" {
					return v
				}
			}
		}
	}
	return ""
}

func randomString(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	// URL-safe
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func (api *API) authLogin(c *gin.Context) {
	domain := strings.TrimSpace(os.Getenv("AUTH0_DOMAIN"))
	clientID := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_ID"))
	audience := strings.TrimSpace(os.Getenv("AUTH0_AUDIENCE"))
	cb := computeCallbackURL(c)
	api.logger.Info().
		Str("host", c.Request.Host).
		Str("xfwd-host", c.GetHeader("X-Forwarded-Host")).
		Str("xfwd-proto", c.GetHeader("X-Forwarded-Proto")).
		Str("callback_url", cb).
		Msg("building Auth0 authorize redirect")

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
	sess.Set("oauth_state", state) // use a dedicated key to avoid collisions
	sess.Set("nonce", nonce)
	if rt := strings.TrimSpace(c.Query("returnTo")); rt != "" {
		sess.Set("returnTo", rt)
	}
	if err := sess.Save(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "session save failed"})
		return
	}

	api.logger.Info().
		Str("host", c.Request.Host).
		Str("proto", c.Request.Header.Get("X-Forwarded-Proto")).
		Str("cb", cb).
		Str("state", state).
		Str("nonce", nonce).
		Str("returnTo", func() string {
			if rt := sess.Get("returnTo"); rt != nil {
				return rt.(string)
			}
			return ""
		}()).
		Msg("AUTH login: issued state + saved to session")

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

	redirectURL := fmt.Sprintf("https://%s/authorize?%s", domain, q.Encode())
	c.Redirect(http.StatusFound, redirectURL)
}

func (api *API) authCallback(c *gin.Context) {
	domain := strings.TrimSpace(os.Getenv("AUTH0_DOMAIN"))
	clientID := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_ID"))
	clientSecret := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_SECRET"))
	cb := computeCallbackURL(c)

	appURL := strings.TrimSpace(os.Getenv("APP_URL"))
	if appURL == "" {
		// fallback for local DX
		appURL = "http://localhost:3000"
	}

	code := c.Query("code")
	gotState := c.Query("state")
	if code == "" || gotState == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid callback"})
		return
	}

	sess := sessions.Default(c)
	wantState, _ := sess.Get("oauth_state").(string)
	api.logger.Info().
		Str("host", c.Request.Host).
		Str("proto", c.Request.Header.Get("X-Forwarded-Proto")).
		Str("got_state", gotState).
		Str("want_state", wantState).
		Str("cookie", c.Request.Header.Get("Cookie")).
		Interface("oauth_state", sess.Get("oauth_state")).
		Msg("AUTH callback: comparing state")

	if wantState == "" || wantState != gotState {
		api.logger.Warn().
			Str("expected", wantState).
			Str("got", gotState).
			Bool("hadCookie", c.Request.Header.Get("Cookie") != "").
			Msg("state mismatch on /callback")
		c.JSON(http.StatusBadRequest, gin.H{"error": "state mismatch"})
		return
	}

	// check state
	api.logger.Info().
		Str("host", c.Request.Host).
		Str("xfwd-host", c.GetHeader("X-Forwarded-Host")).
		Str("got_state", gotState).
		Str("want_state", wantState).
		Msg("Auth0 callback state check")

	// Exchange code for tokens
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("client_id", clientID)
	form.Set("client_secret", clientSecret)
	form.Set("code", code)
	form.Set("redirect_uri", cb)

	tokenEndpoint := fmt.Sprintf("https://%s/oauth/token", domain)
	req, _ := http.NewRequest(http.MethodPost, tokenEndpoint, strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "token exchange failed"})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		c.JSON(http.StatusBadGateway, gin.H{"error": "token exchange error"})
		return
	}

	var tok struct {
		AccessToken string `json:"access_token"`
		IDToken     string `json:"id_token"`
		TokenType   string `json:"token_type"`
		ExpiresIn   int    `json:"expires_in"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&tok); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "bad token response"})
		return
	}

	// Fetch userinfo
	uiReq, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("https://%s/userinfo", domain), nil)
	uiReq.Header.Set("Authorization", "Bearer "+tok.AccessToken)
	uiResp, err := http.DefaultClient.Do(uiReq)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "userinfo failed"})
		return
	}
	defer uiResp.Body.Close()

	var user map[string]any
	_ = json.NewDecoder(uiResp.Body).Decode(&user)

	// Resolve or create internal user & identity
	pool := apiRunnerPool
	var userID uuid.UUID
	if pool != nil {
		ctx := c.Request.Context()

		rawSub, _ := user["sub"].(string)
		prov, subj := rawSub, rawSub
		if i := strings.Index(rawSub, "|"); i > 0 {
			prov = rawSub[:i]
			subj = rawSub[i+1:]
		}

		var nameVal *string
		if v, ok := user["name"].(string); ok && strings.TrimSpace(v) != "" {
			nv := v
			nameVal = &nv
		}
		var emailVal *string
		if v, ok := user["email"].(string); ok && strings.TrimSpace(v) != "" {
			ev := v
			emailVal = &ev
		}
		var avatarVal *string
		if v, ok := user["picture"].(string); ok && strings.TrimSpace(v) != "" {
			av := v
			avatarVal = &av
		}

		row := pool.QueryRow(ctx, `SELECT user_id FROM user_identities WHERE provider=$1 AND subject=$2`, prov, subj)
		if err := row.Scan(&userID); err != nil {
			if err == pgx.ErrNoRows {
				userID = uuid.New()
				_, _ = pool.Exec(ctx, `INSERT INTO users(id, display_name, primary_email, avatar_url, status) VALUES($1,$2,$3,$4,'active')`,
					userID, nameVal, emailVal, avatarVal)
				_, _ = pool.Exec(ctx, `INSERT INTO user_identities(id, user_id, provider, subject, email, last_login_at) VALUES($1,$2,$3,$4,$5,NOW())`,
					uuid.New(), userID, prov, subj, emailVal)
			}
			// other errors: ignore for login continuity
		} else {
			_, _ = pool.Exec(ctx, `UPDATE user_identities SET email=$3, last_login_at=NOW(), updated_at=NOW() WHERE provider=$1 AND subject=$2`,
				prov, subj, emailVal)
			_, _ = pool.Exec(ctx, `UPDATE users SET display_name=COALESCE($2, display_name), primary_email=COALESCE($3, primary_email), avatar_url=COALESCE($4, avatar_url), status='active', updated_at=NOW() WHERE id=$1`,
				userID, nameVal, emailVal, avatarVal)
		}
	}

	// Persist compact session payload as JSON + user_id
	compact := map[string]any{
		"sub": func() string {
			if s, ok := user["sub"].(string); ok {
				return s
			}
			return ""
		}(),
		"name": func() *string {
			if s, ok := user["name"].(string); ok {
				return &s
			}
			return nil
		}(),
		"email": func() *string {
			if s, ok := user["email"].(string); ok {
				return &s
			}
			return nil
		}(),
		"exp":       time.Now().Add(time.Duration(tok.ExpiresIn) * time.Second).Unix(),
		"lastLogin": time.Now().Unix(),
	}

	if buf, err := json.Marshal(compact); err == nil {
		sess.Set("uj", string(buf))
		if userID != uuid.Nil {
			sess.Set("user_id", userID.String())
		}
		// clear one-time state
		sess.Delete("oauth_state")
		sess.Delete("nonce")
		if err := sess.Save(); err != nil {
			api.logger.Error().Err(err).Msg("session save failed in /callback")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "session save failed"})
			return
		}
	}

	// Redirect back to the SPA
	if rt, ok := sess.Get("returnTo").(string); ok && strings.HasPrefix(rt, "http") {
		c.Redirect(http.StatusFound, rt)
		return
	}
	c.Redirect(http.StatusFound, appURL)
}

func (api *API) authLogout(c *gin.Context) {
	domain := strings.TrimSpace(os.Getenv("AUTH0_DOMAIN"))
	clientID := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_ID"))
	returnTo := strings.TrimSpace(c.Query("returnTo"))
	if returnTo == "" {
		returnTo = strings.TrimSpace(os.Getenv("APP_URL"))
		if returnTo == "" {
			returnTo = "http://localhost:3000"
		}
	}

	// Clear and EXPIRE the session cookie
	sess := sessions.Default(c)
	sess.Clear()

	// expire cookie on the API host (Cloud Run default domain = host-only cookie)
	sess.Options(sessions.Options{
		Path:     "/",
		MaxAge:   -1,   // delete cookie
		Secure:   true, // run.app is https-only
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode, // or SameSiteNoneMode if you truly need cross-site
	})
	_ = sess.Save()

	// Also end the IdP session
	logoutURL := fmt.Sprintf(
		"https://%s/v2/logout?client_id=%s&returnTo=%s",
		domain, url.QueryEscape(clientID), url.QueryEscape(returnTo),
	)
	c.Redirect(http.StatusFound, logoutURL)
}

func (api *API) authMe(c *gin.Context) {
	sess := sessions.Default(c)

	// Debug logging
	api.logger.Info().
		Str("cookie", c.Request.Header.Get("Cookie")).
		Interface("uj", sess.Get("uj")).
		Interface("user", sess.Get("user")).
		Interface("user_id", sess.Get("user_id")).
		Msg("DEBUG /me session check")

	// Preferred JSON-packed form
	if v := sess.Get("uj"); v != nil {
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
				c.JSON(http.StatusOK, gin.H{"authenticated": true, "user": u})
				return
			}
		}
	}

	// Legacy maps
	if u, ok := sess.Get("u").(map[interface{}]interface{}); ok && u != nil {
		mu := map[string]any{}
		for k, v := range u {
			if ks, ok := k.(string); ok {
				mu[ks] = v
			}
		}
		c.JSON(http.StatusOK, gin.H{"authenticated": true, "user": mu})
		return
	}
	if user, ok := sess.Get("user").(map[string]any); ok && user != nil {
		c.JSON(http.StatusOK, gin.H{"authenticated": true, "user": user})
		return
	}

	c.JSON(http.StatusUnauthorized, gin.H{"authenticated": false})
}

// If you moved this to session.go, you can delete it here.
// Keeping it here is harmless if session.go doesn't call it.
func (api *API) sessionProfileMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		sess := sessions.Default(c)
		if v := sess.Get("uj"); v != nil {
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
					if uid, ok := sess.Get("user_id").(string); ok && uid != "" {
						u["user_id"] = uid
					}
					c.Set("session_profile", u)
				}
			}
		} else if u, ok := sess.Get("u").(map[interface{}]interface{}); ok {
			mu := map[string]any{}
			for k, v := range u {
				if ks, ok := k.(string); ok {
					mu[ks] = v
				}
			}
			if uid, ok := sess.Get("user_id").(string); ok && uid != "" {
				mu["user_id"] = uid
			}
			c.Set("session_profile", mu)
		} else if um, ok := sess.Get("user").(map[string]any); ok {
			if uid, ok := sess.Get("user_id").(string); ok && uid != "" {
				um["user_id"] = uid
			}
			c.Set("session_profile", um)
		}
		c.Next()
	}
}
