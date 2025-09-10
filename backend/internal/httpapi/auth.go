package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/gin-contrib/sessions"
	"github.com/gin-contrib/sessions/cookie"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// setupAuth configures session store and auth routes for Auth0 Universal Login
func (api *API) setupAuth(router *gin.Engine) {
	// Session store
	secret := strings.TrimSpace(os.Getenv("SESSION_SECRET"))
	if secret == "" {
		// In dev, generate a temp secret if not provided
		secret = "dev-insecure-session-secret-please-set-env-CHANGE-ME"
	}
	store := cookie.NewStore([]byte(secret))
	// Dynamic cookie policy: local dev uses Lax over http; prod uses None+Secure
	appURL := strings.ToLower(strings.TrimSpace(os.Getenv("APP_URL")))
	isLocalHTTP := strings.HasPrefix(appURL, "http://localhost") || strings.HasPrefix(appURL, "http://127.0.0.1")
	sameSite := http.SameSiteNoneMode
	secure := true
	if isLocalHTTP {
		sameSite = http.SameSiteLaxMode
		secure = false
	}
	store.Options(sessions.Options{
		Path:     "/",
		HttpOnly: true,
		SameSite: sameSite,
		Secure:   secure,
	})
	router.Use(sessions.Sessions("dh_session", store))
	// Make session profile available to downstream handlers
	router.Use(api.sessionProfileMiddleware())

	// Auth routes
	router.GET("/login", api.authLogin)
	router.GET("/callback", api.authCallback)
	router.GET("/logout", api.authLogout)
	router.GET("/me", api.authMe)
}

func computeCallbackURL(c *gin.Context) string {
	if v := os.Getenv("AUTH0_CALLBACK_URL"); strings.TrimSpace(v) != "" {
		return v
	}
	// Derive from the incoming request so host always matches where the cookie was set
	scheme := c.Request.Header.Get("X-Forwarded-Proto")
	if scheme == "" {
		scheme = "https" // Cloud Run is HTTPS
	}
	host := c.Request.Host
	return scheme + "://" + host + "/callback"
}

func (api *API) authLogin(c *gin.Context) {
	// Build Auth0 authorize URL
	domain := strings.TrimSpace(os.Getenv("AUTH0_DOMAIN"))
	clientID := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_ID"))
	cb := computeCallbackURL(c)
	audience := strings.TrimSpace(os.Getenv("AUTH0_AUDIENCE"))
	if domain == "" || clientID == "" || cb == "" {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "auth0 not configured"})
		return
	}

	state := fmt.Sprintf("st_%d", time.Now().UnixNano())
	nonce := fmt.Sprintf("nn_%d", time.Now().UnixNano())
	sess := sessions.Default(c)
	sess.Set("state", state)
	sess.Set("nonce", nonce)
	// optional returnTo
	returnTo := c.Query("returnTo")
	if rt := strings.TrimSpace(returnTo); rt != "" {
		sess.Set("returnTo", rt)
	}
	_ = sess.Save()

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
	redir := fmt.Sprintf("https://%s/authorize?%s", domain, q.Encode())
	c.Redirect(http.StatusFound, redir)
}

func (api *API) authCallback(c *gin.Context) {
	// Exchange code for tokens
	domain := strings.TrimSpace(os.Getenv("AUTH0_DOMAIN"))
	clientID := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_ID"))
	clientSecret := strings.TrimSpace(os.Getenv("AUTH0_CLIENT_SECRET"))
	cb := computeCallbackURL(c)
	appURL := strings.TrimSpace(os.Getenv("APP_URL"))
	if appURL == "" {
		appURL = "http://localhost:3000"
	}

	code := c.Query("code")
	retState := c.Query("state")
	if code == "" || retState == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid callback"})
		return
	}
	sess := sessions.Default(c)
	savedState, _ := sess.Get("state").(string)
	if savedState == "" || savedState != retState {
		c.JSON(http.StatusBadRequest, gin.H{"error": "state mismatch"})
		return
	}

	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("client_id", clientID)
	form.Set("client_secret", clientSecret)
	form.Set("code", code)
	form.Set("redirect_uri", cb)

	endpoint := fmt.Sprintf("https://%s/oauth/token", domain)
	req, _ := http.NewRequest(http.MethodPost, endpoint, strings.NewReader(form.Encode()))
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

	// Resolve or create internal user and identity
	var pool = apiRunnerPool
	var userID uuid.UUID
	if pool != nil {
		ctx := c
		rawSub, _ := user["sub"].(string)
		prov := rawSub
		subj := rawSub
		if i := strings.Index(rawSub, "|"); i > 0 {
			prov = rawSub[:i]
			subj = rawSub[i+1:]
		}
		// Pull profile fields from userinfo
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

		// try find identity
		row := pool.QueryRow(ctx, `SELECT user_id FROM user_identities WHERE provider=$1 AND subject=$2`, prov, subj)
		if err := row.Scan(&userID); err != nil {
			if err == pgx.ErrNoRows {
				userID = uuid.New()
				// Create user with captured fields
				_, _ = pool.Exec(ctx, `INSERT INTO users(id, display_name, primary_email, avatar_url, status) VALUES($1,$2,$3,$4,'active')`, userID, nameVal, emailVal, avatarVal)
				// Create identity
				_, _ = pool.Exec(ctx, `INSERT INTO user_identities(id, user_id, provider, subject, email, last_login_at) VALUES($1,$2,$3,$4,$5,NOW())`, uuid.New(), userID, prov, subj, emailVal)
			} else {
				// treat other errors as transient
			}
		} else {
			// Identity exists: update identity and user profile fields (non-destructive)
			_, _ = pool.Exec(ctx, `UPDATE user_identities SET email=$3, last_login_at=NOW(), updated_at=NOW() WHERE provider=$1 AND subject=$2`, prov, subj, emailVal)
			_, _ = pool.Exec(ctx, `UPDATE users SET display_name=COALESCE($2, display_name), primary_email=COALESCE($3, primary_email), avatar_url=COALESCE($4, avatar_url), status='active', updated_at=NOW() WHERE id=$1`, userID, nameVal, emailVal, avatarVal)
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
		_ = sess.Save()
	}

	// Redirect back to app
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
	// Clear session
	sess := sessions.Default(c)
	sess.Clear()
	_ = sess.Save()
	// Redirect through Auth0 logout to clear IdP session as well
	logoutURL := fmt.Sprintf("https://%s/v2/logout?client_id=%s&returnTo=%s", domain, url.QueryEscape(clientID), url.QueryEscape(returnTo))
	c.Redirect(http.StatusFound, logoutURL)
}

func (api *API) authMe(c *gin.Context) {
	sess := sessions.Default(c)
	// Prefer JSON form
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
	// Legacy map formats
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

// sessionProfileMiddleware puts a simple profile map into context for downstream handlers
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
					// attach user_id if present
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
