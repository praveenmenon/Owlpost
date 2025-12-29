package httpapi

import (
	"encoding/json"

	"github.com/gin-contrib/sessions"
	"github.com/gin-gonic/gin"
)

// If you moved this to session.go, you can delete it here.
// Keeping it here is harmless if session.go doesn't call it.
func sessionProfileMiddleware(api *API) gin.HandlerFunc {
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
